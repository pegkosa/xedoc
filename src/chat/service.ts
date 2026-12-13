import type { ChatLifecycle } from './lifecycle';
import type { Turn } from '../protocol/v2/Turn';
import { shortenTitle,firstMessageText } from './titles';
import { EventEmitter } from 'node:events';
import { effectiveSettings, newChatSettings } from './settings';
import { inferMode, modeSettings, restoredMode, describeMode, type Mode } from './modes';
import type { SkillMetadata } from '../protocol/v2/SkillMetadata';
import type { HookMetadata } from '../protocol/v2/HookMetadata';
import { friendlyError } from '../backend/errors';
import { AppServerClient, RpcError, type Responses } from '../backend/rpc';
import type { ServerNotification } from '../protocol/ServerNotification';
import type { ServerRequest } from '../protocol/ServerRequest';
import type { Thread } from '../protocol/v2/Thread';
import type { Model } from '../protocol/v2/Model';
import type { RequestId } from '../protocol/RequestId';
import type { CommandExecutionRequestApprovalResponse } from '../protocol/v2/CommandExecutionRequestApprovalResponse';
import type { FileChangeRequestApprovalResponse } from '../protocol/v2/FileChangeRequestApprovalResponse';
import { applyNotification, applyTurn, sandboxMode, sandboxPolicy, type ChatState, type ChatSettings } from './state';
import { elicitationCard, questionAnswers, questionCard, validateElicitation } from './elicitation';
import type { McpServerElicitationRequestResponse } from '../protocol/v2/McpServerElicitationRequestResponse';
import type { PermissionsRequestApprovalResponse } from '../protocol/v2/PermissionsRequestApprovalResponse';
import type { UserInput } from '../protocol/v2/UserInput';
import { turnInputs } from './contextInputs';
import {isXedocThread,isUsedChat} from './visibility';
/** 0.8.0: Codex tools that a general chat (no project) does not get. Checked with codex 0.173.0. */
export const GENERAL_CHAT_DISABLED_FEATURES = ['shell_tool', 'code_mode', 'code_mode_only', 'js_repl', 'view_image', 'computer_use', 'browser_use', 'apps', 'plugins', 'deferred_executor', 'request_permissions_tool', 'shell_snapshot', 'multi_agent', 'multi_agent_v2'] as const;
export const GENERAL_CHAT_INSTRUCTIONS = 'This is a quick chat without a project folder. Answer from what you know and from the conversation. You cannot read, run or change local files here; if a task needs a project, say that the user can start a chat in that folder.';

export const XEDOC_IDENTITY = 'You are Xedoc, an AI assistant inside VS Code. You run on OpenAI models through the Codex CLI. When the user asks who you are, say that you are Xedoc.';

export class ChatService extends EventEmitter {
  /** Developer instructions for new chats (0.7.1: who Xedoc is, plus where memory and skills live; see chat/memory.ts). */
  instructions = XEDOC_IDENTITY;
  readonly chats = new Map<string, ChatState>();
  readonly threads = new Map<string, Thread>();
  private loading = new Map<string, Promise<ChatState>>();
  private buffered = new Map<string, ServerNotification[]>();
  private approvalRequests = new Map<RequestId, ServerRequest>();
  private finishedTurns = new Set<string>();
  private disposed = false;
  private draining = new Set<string>();
  private titleEligible=new Set<string>();
  private latestUsageTurn=new Map<string,string>();
  private finishing = new Set<string>();
  private lifecycleTasks = new Set<Promise<unknown>>();
  private sendingTurns = new Set<string>();
  private queuedInFlight = new Map<string, { text: string; inputs: UserInput[] }>();
  private loadedThreads = new Set<string>();
  private syncedSettings = new Map<string,string>();
  // A local preset remains atomic until its next turn finishes. Older settings
  // snapshots can arrive while the model catalog or checkpoint is awaited.
  private pendingModes = new Map<string,Mode>();
  private listVersion = 0;
  private modelCatalog?: Promise<Model[]>;
  private cachedModels: Model[] = [];
  private discarding=new Set<string>();

  constructor(readonly client: AppServerClient, private readonly defaults: () => ChatSettings, private readonly lifecycle?: ChatLifecycle) {
    super();
    client.on('notification', (event: ServerNotification) => this.notification(event));
    client.on('serverRequest', (request: ServerRequest) => this.approval(request));
    client.on('crash', (error: Error) => {
      this.lifecycle?.abort(); this.finishing.clear();
      this.loadedThreads.clear(); this.syncedSettings.clear();
      for (const chat of this.chats.values()) {
        chat.queuePaused = true;
        chat.error = error.message; chat.backendUnavailable=true; chat.disconnected = true; chat.running = false; chat.starting = false; chat.turnId = undefined; chat.approvals = []; chat.elicitations = [];
        for (const row of chat.rows) if (row.status === 'running') row.status = 'failed';
      }
      this.approvalRequests.clear();
      this.emit('queueChanged'); this.emit('changed'); this.emit('crash', error);
    });
  }

  async list(cwd?: string[]): Promise<void> {
    const version = ++this.listVersion;
    const listed = new Map<string, Thread>();
    let cursor: string | null = null;
    do {
      const result: Responses['thread/list'] = await this.client.request('thread/list', { cursor, limit: 100, sortKey: 'updated_at', sortDirection: 'desc', modelProviders: [], cwd });
      for (const thread of result.data) if(isXedocThread(thread))listed.set(thread.id, thread);
      cursor = result.nextCursor;
    } while (cursor);
    if (version !== this.listVersion) return;
    for (const [id, thread] of this.threads) if (this.chats.has(id) && !listed.has(id) && (!cwd || cwd.includes(thread.cwd))) listed.set(id, thread);
    this.threads.clear(); for (const [id, thread] of listed) this.threads.set(id, thread);
    this.emit('changed');
  }

  /** 0.8.0: the private empty folder of general chats (no project). Set by the extension. */
  generalFolder?: string;
  isGeneral(cwd: string | undefined): boolean { return !!cwd && !!this.generalFolder && cwd === this.generalFolder; }
  /** A general chat has no terminal, code or computer tools: it cannot read or change local files. Sent at start and every resume. */
  private toolConfig(cwd: string | undefined): Record<string, boolean> {
    // 0.8.0: Codex may ask questions with choices in every chat, not only in Plan mode (tested with codex 0.173.0).
    return { 'features.default_mode_request_user_input': true, ...(this.isGeneral(cwd) ? Object.fromEntries(GENERAL_CHAT_DISABLED_FEATURES.map(name => [`features.${name}`, false])) : {}) };
  }
  async newChat(cwd: string, mode?: Mode): Promise<ChatState> {
    if (this.isGeneral(cwd)) mode = 'read-only';
    const settings = effectiveSettings(newChatSettings(this.defaults(), mode), await this.models());
    const proposed:ChatState={id:'new',title:'New chat',cwd,settings,rows:[],running:false,starting:false,disconnected:false,approvals:[],sandboxPolicy:sandboxPolicy(settings.sandbox,cwd)};
    await this.lifecycle?.authorize?.(proposed,'new');
    const result = await this.client.request('thread/start', { cwd, threadSource:'xedoc', developerInstructions: this.isGeneral(cwd) ? `${this.instructions ?? ''}\n\n${GENERAL_CHAT_INSTRUCTIONS}`.trim() : this.instructions, model: settings.model, config: { ...this.toolConfig(cwd), model_reasoning_effort: settings.effort, sandbox_mode: settings.sandbox, approval_policy: settings.approvalPolicy, approvals_reviewer: settings.reviewer, ...(proposed.sandboxPolicy.type==='workspaceWrite'?{sandbox_workspace_write:{writable_roots:proposed.sandboxPolicy.writableRoots,network_access:proposed.sandboxPolicy.networkAccess,exclude_tmpdir_env_var:proposed.sandboxPolicy.excludeTmpdirEnvVar,exclude_slash_tmp:proposed.sandboxPolicy.excludeSlashTmp}}:{}) }, sandbox: settings.sandbox, approvalPolicy: settings.approvalPolicy, approvalsReviewer: settings.reviewer });
    if (inferMode(sandboxMode(result.sandbox), result.approvalPolicy, result.approvalsReviewer) !== inferMode(settings.sandbox, settings.approvalPolicy, settings.reviewer)) throw new Error(`Codex did not apply the complete ${describeMode(settings).label} preset. Check the Codex permission settings and try again.`);
    this.threads.set(result.thread.id, result.thread);
    const state = this.createState(result.thread, { ...settings, model: result.model, effort: result.reasoningEffort ?? settings.effort, sandbox: sandboxMode(result.sandbox), approvalPolicy: result.approvalPolicy, reviewer: result.approvalsReviewer }, result.sandbox);
    await this.lifecycle?.authorize?.(state,'resume');
    state.newThread=true;this.titleEligible.add(state.id);
    const selectedMode=inferMode(settings.sandbox,settings.approvalPolicy,settings.reviewer);if(selectedMode)this.pendingModes.set(state.id,selectedMode);
    this.chats.set(state.id, state);
    this.loadedThreads.add(state.id); this.syncedSettings.set(state.id,JSON.stringify(state.settings));
    this.emit('changed');
    return state;
  }

  /** Closing an unused tab discards its backend record as well as its local draft. */
  async discardUnused(id:string):Promise<boolean>{
    const state=this.chats.get(id),thread=this.threads.get(id);
    if(this.disposed||this.discarding.has(id)||!state||!thread||!isXedocThread(thread)||isUsedChat(thread,state)||state.running||state.starting||state.disconnected||state.queued?.length||this.sendingTurns.has(id))return false;
    this.discarding.add(id);this.chats.delete(id);this.threads.delete(id);this.loadedThreads.delete(id);this.syncedSettings.delete(id);this.titleEligible.delete(id);this.pendingModes.delete(id);this.emit('changed');
    try{
      await this.client.request('thread/delete',{threadId:id});
      return true;
    }catch(error){
      // An empty local thread need not have a materialized rollout to delete.
      if(/not found|no rollout|not materialized/i.test(String(error)))return true;
      throw error;
    }finally{this.discarding.delete(id);}
  }

  async open(id: string): Promise<ChatState> {
    const loading = this.loading.get(id); if (loading) return loading;
    const existing = this.chats.get(id); if (existing && (existing.disconnected || this.loadedThreads.has(id))) return existing;
    const task = this.hydrate(id).finally(() => this.loading.delete(id));
    this.loading.set(id, task);
    return task;
  }

  /** 0.5.5: lets Codex unload a chat that has no open tab. Codex keeps every loaded chat's MCP servers running; after
   * thread/unsubscribe it unloads the chat ~30-60 s later, stops them and sends thread/closed (verified with codex 0.173.0).
   * Only idle chats are released; the next open() resumes (and subscribes) again. */
  /** 0.7.1: skills Codex offers in this folder (personal, project and built-in), for the / menu. */
  async skills(cwd: string): Promise<SkillMetadata[]> {
    const result = await this.client.request('skills/list', { cwds: [cwd], forceReload: true });
    return result.data.flatMap(entry => entry.skills).filter(skill => skill.enabled);
  }
  /** 0.7.1: hooks for this folder. Codex runs a hook only after the user trusted its current content. */
  async hooks(cwd: string): Promise<{ hooks: HookMetadata[]; errors: { path: string; message: string }[] }> {
    let result: Responses['hooks/list'];
    try { result = await this.client.request('hooks/list', { cwds: [cwd] }); }
    catch (error) { if (error instanceof RpcError && (error.code === -32601 || /method not found|unknown variant/i.test(error.message))) throw new Error('This Codex version cannot list hooks. Update the Codex CLI to use /hooks.'); throw error; }
    return { hooks: result.data.flatMap(entry => entry.hooks).filter(hook => hook.enabled), errors: result.data.flatMap(entry => entry.errors ?? []) };
  }
  /** Trust hooks the way Codex does: hooks.state.<key>.trusted_hash = the reviewed content hash (one config write). */
  async trustHooks(hooks: Pick<HookMetadata, 'key' | 'currentHash'>[]): Promise<void> {
    if (!hooks.length) return;
    await this.client.request('config/batchWrite', { edits: [{ keyPath: 'hooks.state', value: Object.fromEntries(hooks.map(hook => [hook.key, { trusted_hash: hook.currentHash }])), mergeStrategy: 'upsert' }], reloadUserConfig: true });
  }
  async release(id: string): Promise<boolean> {
    const state = this.chats.get(id);
    if (!state || !this.loadedThreads.has(id) || state.running || state.starting || state.queued?.length || state.approvals.length || state.elicitations?.length || this.sendingTurns.has(id) || this.queuedInFlight.has(id) || this.finishing.has(id) || this.loading.has(id)) return false;
    this.loadedThreads.delete(id);
    try { await this.client.request('thread/unsubscribe', { threadId: id }); return true; } catch { return false; }
  }

  private async hydrate(id: string): Promise<ChatState> {
    this.latestUsageTurn.delete(id);
    this.buffered.set(id, []);
    try {
      const result = await this.client.request('thread/resume', { threadId: id, excludeTurns: true, config: this.toolConfig(this.threads.get(id)?.cwd) });
      const settings = effectiveSettings({ model: result.model, effort: result.reasoningEffort ?? (this.defaults().effort || 'medium'), ...restoredMode({ sandbox: sandboxMode(result.sandbox), approvalPolicy: result.approvalPolicy, reviewer: result.approvalsReviewer }) }, await this.models());
      const state = this.createState(result.thread, settings, result.sandbox);
      const pending=this.pendingModes.get(id);if(pending){Object.assign(state.settings,modeSettings(pending));state.sandboxPolicy=sandboxPolicy(state.settings.sandbox,state.cwd);}
      const previous=this.chats.get(id); if(previous) {state.queued=previous.queued;state.queuedInputs=previous.queuedInputs;state.queuePaused=previous.queuePaused;state.changedFiles=previous.changedFiles;}
      const snapshotBoundaries = new Map<string, number>();
      const itemBoundaries = new Map<string, number>();
      let cursor: string | null = null;
      do {
        let boundary = 0;
        const page: Responses['thread/turns/list'] = await this.client.request('thread/turns/list', { threadId: id, cursor, limit: 50, sortDirection: 'asc', itemsView: 'full' }, () => { boundary = this.buffered.get(id)?.length ?? 0; });
        for (const turn of page.data) {
          snapshotBoundaries.set(turn.id, boundary);
          if (turn.itemsView !== 'full') {
            turn.items = [];
            let itemCursor: string | null = null;
            do {
              let itemBoundary = 0;
              const items: Responses['thread/items/list'] = await this.client.request('thread/items/list', { threadId: id, turnId: turn.id, cursor: itemCursor, sortDirection: 'asc', limit: 100 }, () => { itemBoundary = this.buffered.get(id)?.length ?? 0; });
              for (const entry of items.data) itemBoundaries.set(`${turn.id}/${entry.item.id}`, itemBoundary);
              turn.items.push(...items.data.map(entry => entry.item)); itemCursor = items.nextCursor;
            } while (itemCursor);
          }
          applyTurn(state, turn);
        }
        cursor = page.nextCursor;
      } while (cursor);
      state.firstMessage=state.rows.find(row=>row.kind==='user')?.text||state.firstMessage;if(!result.thread.name)state.title=shortenTitle(state.firstMessage||result.thread.preview);
      if(result.collaborationMode?.mode==='plan')state.plan={previousMode:'read-only'};
      try {await this.lifecycle?.authorize?.(state,'resume');}catch(error){state.policyError=friendlyError(error).message;}
      this.threads.set(id, result.thread);
      this.chats.set(id, state);
      this.loadedThreads.add(id); this.syncedSettings.set(id,JSON.stringify(state.settings));
      // Snapshots include earlier events. Replay only events received after the
      // corresponding turn snapshot response, including frames in the same chunk.
      for (const [index, event] of (this.buffered.get(id) ?? []).entries()) {
        if ('turnId' in event.params && typeof event.params.turnId === 'string') {
          const itemId = 'itemId' in event.params && typeof event.params.itemId === 'string' ? event.params.itemId : (event.method === 'item/started' || event.method === 'item/completed') ? event.params.item.id : undefined;
          const boundary = (itemId ? itemBoundaries.get(`${event.params.turnId}/${itemId}`) : undefined) ?? snapshotBoundaries.get(event.params.turnId) ?? 0;
          if (index < boundary) continue;
        }
        applyNotification(state, event);
      }
      for (const request of this.approvalRequests.values()) if ('threadId' in request.params && request.params.threadId === id) this.addApprovalCard(state, request);
      this.emit('changed');
      return state;
    } finally { this.buffered.delete(id); }
  }

  async send(id: string, text: string, inputs: UserInput[] = [], options: { queue?: boolean } = {}): Promise<void> {
    const state = await this.open(id);
    if (state.disconnected) throw new Error('Restart the backend before sending.');
    if (!text.trim() && !inputs.length) return;
    // 0.5.5 steer: during a running answer the message goes into that answer at once; Codex reads it
    // after its current step (verified with codex 0.173.0). If Codex refuses (answer just
    // ended, review/compact run, other turn), the message is queued as before. The queue keeps its order.
    // Alt+Enter (0.6.0 "B"): queue as a new message instead of adding it to the running answer.
    if (!options.queue && state.running && state.turnId && !state.starting && !this.sendingTurns.has(id) && !this.queuedInFlight.has(id) && !this.finishing.has(id) && !state.queued?.length) {
      await this.lifecycle?.authorize?.(state,'turn');
      // Shown at once as "waiting for the next step" until Codex takes it (its userMessage item arrives).
      (state.steering ??= []).push(text); (state.steeringInputs ??= []).push(inputs.map(input => ({ ...input }))); this.emit('changed');
      try { await this.client.request('turn/steer', { threadId: id, expectedTurnId: state.turnId, input: turnInputs(text, inputs) }); return; }
      catch { const index = state.steering.lastIndexOf(text); if (index >= 0) { state.steering.splice(index, 1); state.steeringInputs?.splice(index, 1); } /* not steerable now: queue it */ }
    }
    if (state.running || state.starting || this.sendingTurns.has(id) || this.queuedInFlight.has(id) || this.finishing.has(id) || state.queued?.length) {
      if ((state.queued?.length ?? 0) >= 20) throw new Error('The queue holds 20 messages. Wait or clear it before adding more.');
      // An explicit fresh message sent while an interrupted turn's checkpoint
      // is finishing must run when cleanup completes, rather than stay paused.
      if(!state.running&&!state.starting&&!state.queued?.length&&!this.queuedInFlight.has(id))state.queuePaused=false;
      (state.queuedInputs ??= Array.from({length:state.queued?.length??0},()=>[])).push(inputs.map(input=>({...input})));
      (state.queued ??= []).push(text); this.emit('queueChanged'); this.emit('changed'); this.drain(id); return;
    }
    state.queuePaused = false;
    await this.executeTurn(state, text, inputs);
  }

  /** Metadata-only resumes omit warm usage replay in 0.173.0. Request its snapshot before charging a historical turn. */
  private async establishBaseline(state:ChatState):Promise<void>{
    if(!this.lifecycle||state.newThread||state.tokenUsage)return;const s=state.settings;
    try{
      await this.client.request('thread/resume',{threadId:state.id,excludeTurns:false,model:s.model,sandbox:s.sandbox,approvalPolicy:s.approvalPolicy,approvalsReviewer:s.reviewer,config:{...this.toolConfig(state.cwd),model_reasoning_effort:s.effort,sandbox_mode:s.sandbox,approval_policy:s.approvalPolicy,approvals_reviewer:s.reviewer}});
      // Ordered request/response barrier: the resume usage notification is sent after its response.
      await this.client.request('thread/turns/list',{threadId:state.id,limit:1,sortDirection:'desc',itemsView:'summary'});
    }catch(error){if(!/no rollout|not materialized/i.test(String(error)))throw error;}
  }

  private async executeTurn(state: ChatState, text: string, inputs: UserInput[] = []): Promise<void> {
    const id = state.id; this.sendingTurns.add(id);let dispatched=false;
    state.starting = true; state.running = true; state.error = undefined; state.backendUnavailable=false; this.emit('changed');
    try {
      state.settings = effectiveSettings(state.settings, await this.models());
      await this.lifecycle?.authorize?.(state,'turn');
      await this.establishBaseline(state);
      await this.lifecycle?.before(state);
      this.emit('settingsUsed', state);
      dispatched=true;
      const dispatchedSettings={...state.settings};
      const result = await this.client.request('turn/start', {
        threadId: id, input: turnInputs(text,inputs),
        model: state.settings.model, effort: state.settings.effort,
        collaborationMode:{mode:state.plan?'plan':'default',settings:{model:state.settings.model,reasoning_effort:state.settings.effort,developer_instructions:null}},
        sandboxPolicy: state.sandboxPolicy, approvalPolicy: state.settings.approvalPolicy, approvalsReviewer: state.settings.reviewer,
      });
      this.emit('settingsApplied',id,dispatchedSettings);
      state.newThread=false;
      await this.lifecycle?.started(state,result.turn.id);
      this.syncedSettings.set(id,JSON.stringify(dispatchedSettings));
      if (!this.finishedTurns.has(result.turn.id)) {
        const items = result.turn.items.filter(item => !state.rows.some(row => row.id === `${result.turn.id}/${item.id}`));
        applyTurn(state, { ...result.turn, items });
      }
    } catch (error) {
      state.queuePaused = true;
      if(!dispatched)this.lifecycle?.abort(id);else if(!state.turnId&&!this.finishing.has(id))state.disconnected=true;
      state.error = friendlyError(error).message;
      // A timeout is ambiguous: the backend may already be running the turn.
      if (!state.turnId) state.running = false;
      throw error;
    } finally { this.sendingTurns.delete(id); state.starting = false; this.emit('changed'); this.drain(id); }
  }

  /** Review/compact have no per-turn mode fields, so synchronize edits before starting. */
  async operation(id: string, kind: 'review' | 'compact'): Promise<void> {
    const state=await this.open(id);
    if(state.disconnected) throw new Error('Restart Codex before using this chat.');
    if(state.running || state.starting) throw new Error('Wait for the running turn before using this command.');
    if(this.syncedSettings.get(id)!==JSON.stringify(state.settings)) {
      const s=state.settings;
      try {
        const result=await this.client.request('thread/resume',{threadId:id,excludeTurns:true,model:s.model,sandbox:s.sandbox,approvalPolicy:s.approvalPolicy,approvalsReviewer:s.reviewer,config:{...this.toolConfig(state.cwd),model_reasoning_effort:s.effort,sandbox_mode:s.sandbox,approval_policy:s.approvalPolicy,approvals_reviewer:s.reviewer}});
        Object.assign(state.settings,restoredMode({sandbox:sandboxMode(result.sandbox),approvalPolicy:result.approvalPolicy,reviewer:result.approvalsReviewer})); state.sandboxPolicy=result.sandbox;
        this.syncedSettings.set(id,JSON.stringify(state.settings));
      } catch(error) {
        if(/no rollout|not materialized/i.test(String(error))) throw new Error('Send the first message before running this command with changed model or mode settings.');
        throw new Error(friendlyError(error).message);
      }
    }
    state.running=true;state.starting=true;state.error=undefined;this.emit('changed');
    try {
      await this.lifecycle?.authorize?.(state,'turn');await this.establishBaseline(state);await this.lifecycle?.before(state);
      if(kind==='compact') await this.client.request('thread/compact/start',{threadId:id});
      else {
        const result=await this.client.request('review/start',{threadId:id,target:{type:'uncommittedChanges'},delivery:'inline'});
        await this.lifecycle?.started(state,result.turn.id);
        if(!this.finishedTurns.has(result.turn.id)) applyTurn(state,result.turn);
      }
    } catch(error) {if(!state.turnId)this.lifecycle?.abort(id);state.running=false;state.error=friendlyError(error).message;throw new Error(state.error);}
    finally {state.starting=false;this.emit('changed');}
  }

  /** 0.8.0: background terminals (experimental in codex 0.173.0): polled every 3 s while the chat runs or still has some. */
  private terminalTimers = new Map<string, ReturnType<typeof setTimeout>>(); private terminalsUnsupported = false;
  watchTerminals(id: string): void {
    if (this.terminalsUnsupported || this.terminalTimers.has(id) || this.disposed) return;
    const poll = async (): Promise<void> => {
      this.terminalTimers.delete(id);
      const state = this.chats.get(id); if (!state || this.disposed) return;
      try {
        const result = await this.client.request('thread/backgroundTerminals/list', { threadId: id, limit: 50 });
        const terminals = result.data.map(item => ({ processId: item.processId, itemId: item.itemId, command: item.command }));
        if (JSON.stringify(terminals) !== JSON.stringify(state.terminals ?? [])) { state.terminals = terminals; this.emit('changed'); }
      } catch (error) {
        // Only a Codex without this call turns the list off; any other error keeps the last list and tries again.
        if (/method not found|unknown (method|variant)|-32601/i.test(error instanceof Error ? error.message : String(error))) { this.terminalsUnsupported = true; if (state.terminals?.length) { state.terminals = []; this.emit('changed'); } return; }
      }
      if (state.running || state.starting || state.terminals?.length) this.terminalTimers.set(id, setTimeout(() => { void poll(); }, 3000));
    };
    this.terminalTimers.set(id, setTimeout(() => { void poll(); }, 1000));
  }
  /** Stops one background command; the answer and the other tasks go on. */
  async stopTerminal(id: string, processId: string): Promise<void> {
    const state = this.chats.get(id); if (!state?.terminals?.some(item => item.processId === processId)) throw new Error('This task has already ended.');
    await this.client.request('thread/backgroundTerminals/terminate', { threadId: id, processId });
    state.terminals = state.terminals.filter(item => item.processId !== processId); this.emit('changed');
  }
  async stop(id: string): Promise<void> {
    const state = this.chats.get(id);
    if (state) { state.queuePaused = true; this.emit('queueChanged'); this.emit('changed'); }
    if (!state?.turnId) throw new Error('Waiting for the backend to assign a turn ID. Try Stop again when the turn starts.');
    await this.client.request('turn/interrupt', { threadId: id, turnId: state.turnId });
  }

  resumeQueue(id: string): void {
    const state = this.chats.get(id); if (!state || state.disconnected) throw new Error('Reconnect before resuming queued messages.');
    state.queuePaused = false; this.emit('queueChanged'); this.emit('changed'); this.drain(id);
  }
  unsentQueue(id: string): string[] {
    const pending = this.queuedInFlight.get(id); return [...(pending ? [pending.text] : []), ...(this.chats.get(id)?.queued ?? [])];
  }
  unsentQueueInputs(id: string): UserInput[][] { const pending=this.queuedInFlight.get(id); return [...(pending?[pending.inputs]:[]),...(this.chats.get(id)?.queuedInputs??[])]; }
  clearQueue(id: string): void {
    const state = this.chats.get(id); if (!state) return; state.queued = []; state.queuedInputs=[]; state.queuePaused = false; this.emit('queueChanged'); this.emit('changed');
  }
  private drain(id: string): void {
    const state = this.chats.get(id);
    if (!state || this.disposed || this.draining.has(id) || this.sendingTurns.has(id) || this.queuedInFlight.has(id) || state.running || state.starting || state.disconnected || state.queuePaused || !state.queued?.length) return;
    this.draining.add(id);
    queueMicrotask(() => {
      this.draining.delete(id);
      if (this.disposed || state.running || state.starting || state.disconnected || state.queuePaused || this.finishing.has(id)) return;
      const text = state.queued?.shift(); if (text === undefined) return; const inputs=state.queuedInputs?.shift()??[]; this.queuedInFlight.set(id, {text,inputs}); this.emit('queueChanged');
      void this.executeTurn(state, text, inputs).then(() => {
        this.queuedInFlight.delete(id); this.emit('queueChanged'); this.drain(id);
      }, () => {
        this.queuedInFlight.delete(id); (state.queued ??= []).unshift(text); (state.queuedInputs??=[]).unshift(inputs); state.queuePaused = true; this.emit('queueChanged'); this.emit('changed');
      });
    });
  }

  get availableModels():readonly Model[]{return this.cachedModels;}

  models(): Promise<Model[]> {
    if (!this.modelCatalog) this.modelCatalog = this.loadModels().then(models => { this.cachedModels = models; return models; }).catch((error: unknown) => { this.modelCatalog = undefined; throw error; });
    return this.modelCatalog;
  }
  private async loadModels(): Promise<Model[]> {
    const models: Model[] = []; let cursor: string | null = null;
    do {
      const page: Responses['model/list'] = await this.client.request('model/list', { cursor, limit: 100 });
      models.push(...page.data); cursor = page.nextCursor;
    } while (cursor);
    return models;
  }
  async selectModelEffort(id: string, model: string, effort?: string): Promise<void> {
    const state = await this.open(id); const models = await this.models();
    const chosen = models.find(option => option.model === model);
    if (!chosen) throw new Error('This model is no longer available.');
    if (effort !== undefined && !chosen.supportedReasoningEfforts.some(option => option.reasoningEffort === effort)) throw new Error('This effort is not supported by the selected model.');
    this.updateSettings(id, { model, effort: effort ?? state.settings.effort, effortFromModelDefault: effort === undefined ? state.settings.effortFromModelDefault : false });
  }

  setMode(id: string, mode: Mode): void {
    const state = this.chats.get(id); if (!state) return;
    if (state.running || state.starting) throw new Error('Wait for the turn to finish before changing mode.');
    delete state.plan;this.pendingModes.set(id,mode);
    state.settings = { ...state.settings, ...modeSettings(mode) };
    state.sandboxPolicy = sandboxPolicy(state.settings.sandbox, state.cwd);
    this.emit('changed');
  }
  setPlan(id:string):void {
    const state=this.chats.get(id);if(!state)return;if(state.running||state.starting)throw new Error('Wait for the turn to finish before changing mode.');
    const previousMode=state.plan?.previousMode??inferMode(state.settings.sandbox,state.settings.approvalPolicy,state.settings.reviewer)??'read-only';
    this.setMode(id,'read-only');state.plan={previousMode};this.emit('changed');
  }
  async doPlan(id:string):Promise<void>{
    const state=await this.open(id);if(!state.plan)throw new Error('This chat is not in Plan mode.');
    const plan=[...state.rows].reverse().find(row=>row.plan||row.kind==='assistant');if(!plan)throw new Error('No completed plan is available.');
    const previous=state.plan.previousMode;this.setMode(id,previous);await this.send(id,'Implement the following plan:\n\n'+plan.text);
  }
  async history(id:string):Promise<Turn[]>{
    await this.open(id);const turns:Turn[]=[];let cursor:string|null=null;
    do{const page:Responses['thread/turns/list']=await this.client.request('thread/turns/list',{threadId:id,cursor,sortDirection:'asc',limit:50,itemsView:'full'});
      for(const turn of page.data){if(turn.itemsView!=='full'){turn.items=[];let itemCursor:string|null=null;do{const items:Responses['thread/items/list']=await this.client.request('thread/items/list',{threadId:id,turnId:turn.id,cursor:itemCursor,sortDirection:'asc',limit:100});turn.items.push(...items.data.map(entry=>entry.item));itemCursor=items.nextCursor;}while(itemCursor);}turns.push(turn);}cursor=page.nextCursor;
    }while(cursor);return turns;
  }
  async waitIdle(id:string):Promise<void>{
    const deadline=Date.now()+20000;while(this.chats.get(id)?.running||this.chats.get(id)?.starting||this.finishing.has(id)){if(Date.now()>deadline)throw new Error('Codex is still stopping. Try again after the turn finishes.');await new Promise(done=>setTimeout(done,25));}
  }
  async revert(id:string,beforeTurnId:string):Promise<ChatState>{
    await this.open(id);await this.waitIdle(id);await this.client.request('thread/revert',{threadId:id,beforeTurnId});this.loadedThreads.delete(id);return this.hydrate(id);
  }
  async forkAt(id:string,lastTurnId:string):Promise<ChatState>{
    const original=await this.open(id);await this.waitIdle(id);await this.lifecycle?.authorize?.(original,'turn');
    const result=await this.client.request('thread/fork',{threadId:id,lastTurnId,excludeTurns:true});this.threads.set(result.thread.id,result.thread);return this.open(result.thread.id);
  }
  updateSettings(id: string, settings: Partial<Pick<ChatSettings, 'model' | 'effort' | 'effortFromModelDefault'>>): void {
    if (['sandbox','approvalPolicy','reviewer'].some(field => field in settings)) throw new Error('Choose a complete mode preset to change permissions.');
    const state = this.chats.get(id); if (!state) return;
    if (state.running) throw new Error('Wait for the turn to finish before changing settings.');
    const next = { ...state.settings, ...settings };
    state.settings = this.cachedModels.length ? effectiveSettings(next, this.cachedModels) : next;
    this.emit('changed');
  }

  decide(id: string, requestId: RequestId, decision: 'accept' | 'acceptForSession' | 'decline'): void {
    const state = this.chats.get(id);
    const card = state?.approvals.find(card => card.id === requestId);
    const request = this.approvalRequests.get(requestId);
    if (!state || !card || !request) throw new Error('This approval is no longer pending.');
    if (decision === 'acceptForSession' && !card.canSession) throw new Error('Only a one-time decision is supported for this approval.');
    if (request.method === 'item/permissions/requestApproval') {
      const permissions = request.params.permissions;
      const response: PermissionsRequestApprovalResponse = { permissions: decision === 'decline' ? {} : { ...(permissions.network ? { network: permissions.network } : {}), ...(permissions.fileSystem ? { fileSystem: permissions.fileSystem } : {}) }, scope: decision === 'acceptForSession' ? 'session' : 'turn' };
      this.client.respond(requestId, response);
    } else {
      if (request.method !== 'item/commandExecution/requestApproval' && request.method !== 'item/fileChange/requestApproval') throw new Error('Unsupported approval.');
      const response: CommandExecutionRequestApprovalResponse | FileChangeRequestApprovalResponse = { decision };
      this.client.respond(requestId, response);
    }
    this.approvalRequests.delete(requestId);
    state.approvals = state.approvals.filter(card => card.id !== requestId);
    this.emit('changed');
  }

  answerElicitation(threadId: string, id: RequestId, action: 'accept' | 'decline' | 'cancel', raw?: unknown): void {
    const request = this.approvalRequests.get(id);
    if (request?.method === 'item/tool/requestUserInput' && request.params.threadId === threadId) {
      this.client.respond(id, questionAnswers(questionCard(id, request.params), raw, action !== 'accept'));
    } else {
      if (!request || request.method !== 'mcpServer/elicitation/request' || request.params.threadId !== threadId) throw new Error('This MCP request is no longer pending.');
      const card = elicitationCard(id, request.params);
      const content = action === 'accept' ? validateElicitation(card, raw) : null;
      const response: McpServerElicitationRequestResponse = { action, content, _meta: null };
      this.client.respond(id, response);
    }
    this.approvalRequests.delete(id);
    const state = this.chats.get(threadId); if (state) state.elicitations = state.elicitations?.filter(card => card.id !== id);
    this.emit('changed');
  }
  elicitationUrl(threadId: string, id: RequestId): string {
    const request = this.approvalRequests.get(id);
    if (!request || request.method !== 'mcpServer/elicitation/request' || request.params.threadId !== threadId || request.params.mode !== 'url' || !/^https?:\/\//i.test(request.params.url)) throw new Error('This MCP URL request is unavailable.');
    return request.params.url;
  }

  async settle():Promise<void>{await Promise.allSettled([...this.lifecycleTasks]);}
  dispose(): void { for (const timer of this.terminalTimers.values()) clearTimeout(timer); this.terminalTimers.clear(); this.disposed = true; this.lifecycle?.abort(); this.client.dispose(); this.removeAllListeners(); }

  private notification(event: ServerNotification): void {
    if (this.disposed) return;
    if (!event.params || typeof event.params !== 'object') return;
    if(event.method==='turn/started'&&!this.buffered.has(event.params.threadId))this.latestUsageTurn.set(event.params.threadId,event.params.turn.id);
    if(event.method==='thread/tokenUsage/updated'&&!this.buffered.has(event.params.threadId)){const latest=this.latestUsageTurn.get(event.params.threadId);if(latest&&latest!==event.params.turnId)return;}
    if (event.method === 'thread/started'&&isXedocThread(event.params.thread)) this.threads.set(event.params.thread.id, event.params.thread);
    if (event.method === 'thread/status/changed') {
      const thread = this.threads.get(event.params.threadId); if (thread) thread.status = event.params.status;
      if(event.params.status.type==='notLoaded') this.loadedThreads.delete(event.params.threadId);
    }
    if(event.method==='thread/closed') this.loadedThreads.delete(event.params.threadId);
    if (event.method === 'thread/name/updated') {
      const thread = this.threads.get(event.params.threadId); if (thread) thread.name = event.params.threadName ?? null;
      const state = this.chats.get(event.params.threadId); if (state) state.title = event.params.threadName || shortenTitle(state.firstMessage||thread?.preview||'');
    }
    const firstCompletion = event.method === 'turn/completed' && !this.finishedTurns.has(event.params.turn.id);
    if (event.method === 'turn/completed') {
      this.finishedTurns.add(event.params.turn.id);
      for (const [id, request] of this.approvalRequests) {
        if ('turnId' in request.params && request.params.turnId === event.params.turn.id) { this.approvalRequests.delete(id); this.client.forgetRequest(id); }
      }
    }
    if (event.method === 'serverRequest/resolved') { this.approvalRequests.delete(event.params.requestId); this.client.forgetRequest(event.params.requestId); }
    if ('threadId' in event.params && typeof event.params.threadId === 'string') {
      const id = event.params.threadId;
      const buffered = this.buffered.get(id);
      if (buffered) buffered.push(event);
      else {
        const state = this.chats.get(id); if (state) {
          const pending=this.pendingModes.get(id),policy=state.sandboxPolicy;
          applyNotification(state, event);
          if(pending&&event.method==='thread/settings/updated'){Object.assign(state.settings,modeSettings(pending));state.sandboxPolicy=policy;}
          if(event.method==='turn/completed')this.pendingModes.delete(id);
          if (event.method === 'item/started' && event.params.item.type === 'userMessage' && state.steering?.length) {
            // Codex took a steered message: it now shows in the chat, no longer "waiting".
            const taken = firstMessageText(event.params.item.content).trim(); const index = state.steering.findIndex((text, at) => firstMessageText(turnInputs(text, state.steeringInputs?.[at] ?? [])).trim() === taken);
            if (index >= 0) { state.steering.splice(index, 1); state.steeringInputs?.splice(index, 1); }
          }
          if (event.method === 'turn/completed' && state.steering?.length) {
            // The answer ended before Codex took them: send them next, never lose them.
            state.queued = [...state.steering, ...(state.queued ?? [])]; state.queuedInputs = [...(state.steeringInputs ?? state.steering.map(() => [])), ...(state.queuedInputs ?? Array.from({ length: state.queued.length - state.steering.length }, () => []))];
            state.steering = []; state.steeringInputs = []; this.emit('queueChanged'); queueMicrotask(() => this.drain(id));
          }
          if (event.method === 'item/started' && event.params.item.type === 'userMessage') {
            if(!state.firstMessage){state.firstMessage=firstMessageText(event.params.item.content);if(!this.threads.get(id)?.name)state.title=shortenTitle(state.firstMessage);if(this.titleEligible.delete(id))this.emit('firstMessage',id,state.firstMessage);}
          }
        }
      }
      const thread = this.threads.get(id); if (thread && (event.method === 'turn/started' || event.method === 'turn/completed')) thread.updatedAt = Date.now() / 1000;
    }
    const liveState='threadId' in event.params?this.chats.get(String(event.params.threadId)):undefined;
    if(liveState&&event.method==='turn/started')this.lifecycleTask(this.lifecycle?.started(liveState,event.params.turn.id),liveState);
    if(liveState&&(event.method==='turn/started'||(event.method==='item/started'&&event.params.item.type==='commandExecution')))this.watchTerminals(liveState.id);
    if(liveState&&event.method==='thread/tokenUsage/updated')this.lifecycleTask(this.lifecycle?.usage(liveState,event.params),liveState);
    if (event.method === 'thread/tokenUsage/updated') this.emit('usage', event.params, this.finishedTurns.has(event.params.turnId) || !!this.chats.get(event.params.threadId)?.running);
    if(event.method==='thread/compacted') this.drain(event.params.threadId);
    if (event.method === 'error') this.emit('turnError', event.params.threadId, event.params.error);
    if (firstCompletion && event.method === 'turn/completed') {
      const state = this.chats.get(event.params.threadId);
      if (state && event.params.turn.status !== 'completed') { state.queuePaused = true; this.emit('queueChanged'); }
      if(state&&this.lifecycle){
        this.finishing.add(state.id);const turn=event.params.turn;
        const task=this.lifecycle.finish(state,turn).then(()=>{this.emit('turnFinished',state.id,turn);},error=>{state.queuePaused=true;state.error=friendlyError(error).message;this.emit('notice',state.error);}).finally(()=>{this.finishing.delete(state.id);this.emit('changed');this.emit('queueChanged');this.drain(state.id);});this.lifecycleTask(task,state);
      }else{this.emit('turnFinished', event.params.threadId, event.params.turn);if(event.params.turn.status==='completed')this.drain(event.params.threadId);}
    }
    this.emit('changed');
  }

  private lifecycleTask(task:Promise<unknown>|undefined,state:ChatState):void {if(!task)return;this.lifecycleTasks.add(task);void task.catch(error=>{state.error=friendlyError(error).message;state.queuePaused=true;this.emit('notice',state.error);}).finally(()=>this.lifecycleTasks.delete(task));}

  private approval(request: ServerRequest): void {
    if (request.method === 'mcpServer/elicitation/request' || request.method === 'item/tool/requestUserInput') {
      this.approvalRequests.set(request.id, request);
      const state = this.chats.get(request.params.threadId); if (state) this.addApprovalCard(state, request);
      this.emit('elicitation', request.method === 'item/tool/requestUserInput' ? questionCard(request.id, request.params) : elicitationCard(request.id, request.params)); this.emit('changed'); return;
    }
    if (request.method !== 'item/commandExecution/requestApproval' && request.method !== 'item/fileChange/requestApproval' && request.method !== 'item/permissions/requestApproval') {
      this.client.rejectRequest(request.id, `Xedoc cannot handle ${request.method}.`);
      this.emit('notice', `The backend requested ${request.method}, which this client cannot display. The request was declined.`);
      return;
    }
    this.approvalRequests.set(request.id, request);
    const state = this.chats.get(request.params.threadId);
    if (state) this.addApprovalCard(state, request);
    this.emit('approvalNeeded', request.params.threadId); this.emit('changed');
  }

  private addApprovalCard(state: ChatState, request: ServerRequest): void {
    if (request.method === 'mcpServer/elicitation/request' || request.method === 'item/tool/requestUserInput') {
      const cards = state.elicitations ??= [];
      if (!cards.some(card => card.id === request.id)) cards.push(request.method === 'item/tool/requestUserInput' ? questionCard(request.id, request.params) : elicitationCard(request.id, request.params)); return;
    }
    if (request.method === 'item/permissions/requestApproval') {
      if (!state.approvals.some(card => card.id === request.id)) state.approvals.push({ id: request.id, turnId: request.params.turnId, itemId: request.params.itemId, title: 'Allow additional permissions?', detail: [request.params.reason, `Working folder: ${request.params.cwd}`, JSON.stringify(request.params.permissions, null, 2)].filter(Boolean).join('\n\n'), canSession: true }); return;
    }
    if (request.method !== 'item/commandExecution/requestApproval' && request.method !== 'item/fileChange/requestApproval') return;
    if (state.approvals.some(card => card.id === request.id)) return;
    const p = request.params;
    const command = request.method === 'item/commandExecution/requestApproval' ? request.params.command : undefined;
    const row = state.rows.find(row => row.id === `${p.turnId}/${p.itemId}`);
    const details = [p.reason, command, row?.text];
    if (request.method === 'item/commandExecution/requestApproval') {
      if (request.params.cwd) details.push(`Working folder: ${request.params.cwd}`);
      if (request.params.networkApprovalContext) details.push(`Network access: ${JSON.stringify(request.params.networkApprovalContext)}`);
    } else if (request.params.grantRoot) details.push(`Requested write access: ${request.params.grantRoot}`);
    state.approvals.push({ id: request.id, turnId: p.turnId, itemId: p.itemId, title: request.method === 'item/commandExecution/requestApproval' ? `Allow command${command ? `: ${command}` : ''}?` : 'Allow file changes?', detail: details.filter(Boolean).join('\n\n'), canSession: !(request.method === 'item/commandExecution/requestApproval' && request.params.kind === 'humanCommand') });
  }

  private createState(thread: Thread, settings: ChatSettings, policy: ChatState['sandboxPolicy']): ChatState {
    return { id: thread.id, title: thread.name || shortenTitle(thread.preview),firstMessage:thread.preview||undefined, cwd: thread.cwd, rows: [], settings, sandboxPolicy: policy, running: false, starting: false, approvals: [], disconnected: false, ...(this.isGeneral(thread.cwd) ? { quick: true } : {}) };
  }
}
