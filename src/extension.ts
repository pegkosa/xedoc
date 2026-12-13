import {canMcpSignIn} from './backend/mcpState';
import {PREFERENCE_DEFAULTS,readPreferences,preferenceUpdates} from './settings/preferences';
import {accountContent,type UsageSummary} from './ui/accountContent';
import { AutoTitles } from './chat/autoTitles';
import { titleCatalog,titleClientArgs,TITLE_DISABLED_FEATURES } from './chat/titleClient';
import { privateDirectory,atomicJson } from './engine/checkpointFiles';
import type { Model } from './protocol/v2/Model';
import type { Responses } from './backend/rpc';
import { shortenTitle,firstMessageText,TITLES_USAGE_ID } from './chat/titles';
import { HostPolicy } from './engine/hostPolicy';
import { assertPolicyAllows,isModelAllowed,isModeAllowed,resolvePolicy } from './engine/policy';
import { createSecretMasker } from './engine/secrets';
import { maskDisplay } from './engine/display';
import { UsageStore,type UsageZone,type UsageWarningLimit } from './engine/usage';
import { ChatRuntime } from './chat/runtime';
import { exportChatCommand } from './engine/export';
import { applyUndo, changesFrom, planUndo, StaleUndoError, type UndoPlan } from './engine/undoChanges';
import { usagePageContent } from './ui/m3Pages';
import * as vscode from 'vscode';
import { isAbsolute, resolve, relative, basename, sep } from 'node:path';
import { mkdtemp,mkdir,rm,stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { AppServerClient } from './backend/rpc';
import { resolveCodex, codexVersion } from './backend/discovery';
import { CODEX_RELEASES_URL, isTestedCodexVersion, TESTED_CODEX_VERSIONS, UNTESTED_CODEX_WARNING } from './backend/cli';
import { AccountService, type ProgramInfo } from './backend/account';
import { CODEX_DEFAULT_SUB_AGENTS, RESTART_CODEX_NOW, maxSubAgents, subAgentArgs, offerSubAgentRestart, restartForSubAgents, type MaxSubAgents, type SubAgentRestartActions } from './backend/subAgents';
import { BackendError, friendlyError } from './backend/errors';
import { accountHtml } from './ui/account';
import { ChatService } from './chat/service';
import { newChatSettings } from './chat/settings';
import { readMaskedLoginStatus } from './backend/loginStatus';
import type { PopupKind } from './ui/chatPopups';
import type { ChatSettings, ChatState } from './chat/state';
import { SidebarView, type ChatNode } from './ui/sidebar';
import { sidebarMove, type SidebarModel, type SidebarChat } from './ui/sidebarContent';
import { nativePage } from './ui/page';
import { mcpContent, mcpAddForm } from './ui/mcpPage';
import { mcpServerFromForm, type McpAddInput } from './backend/mcpAdd';
import { groupNameError, validateGroupName } from './chat/pins';
import { sidebarActions, sidebarFailure } from './ui/sidebarErrors';
import { ChatCatalog } from './chat/catalog';
import { McpService } from './backend/mcp';
import type { McpNode } from './ui/mcpPage';
import type { ElicitationCard } from './chat/elicitation';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { ensureHooksFile, ensureMemoryFile, memoryFile, memoryNotesFile, remember, xedocInstructions, type MemoryScope } from './chat/memory';
import { HOOK_EVENTS } from './chat/state';
import { homedir } from 'node:os';
import { xedocHome, editableConfig, prepareHome, PRIVACY_OVERRIDES, importCandidates, importMcp, appendMcpServers, configuredMcpNames } from './backend/home';
import { claudeMcpServers } from './backend/claudeImport';
import { chatHtml } from './ui/html';
import { localHref, safeLink } from './ui/links';
import { cleanDeletedChatData } from './backend/dbCleanup';
import { fileReference, fileSearchGlob, pathAlternatives, splitLocation, type FileLocation } from './ui/fileRefs';
import { MODES, modePreset, modeSettings, inferMode, type Mode } from './chat/modes';

import type { TurnError } from './protocol/v2/TurnError';
import type { Turn } from './protocol/v2/Turn';
import { RowSync } from './chat/rowSync';
import { exportState, exportStateSync, importState, NEW_EXTENSION_ID, type MigrationContext } from './migration';
import { mentionGlob, MENTION_DELAY_MS, MENTION_EXCLUDE, MENTION_RESULTS } from './chat/mentionSearch';
import { PatchDiffs } from './ui/diffs';
import { Sounds } from './ui/sounds';
import { clearPreferences, type ChatUiPreferences, type StepsView } from './chat/presentation';
import { AttachmentStore, attachmentLimit, attachmentInputs, type Attachment } from './chat/attachments';
import type { UserInput } from './protocol/v2/UserInput';
import { CHAT_COMMANDS, chatCommand, commandDisabled } from './chat/commands';
import { INIT_PROMPT } from './chat/initPrompt';
import { contextInfo } from './chat/composer';
import { describeMode } from './chat/modes';
import { VOICE_COMMANDS, voiceKey, saveVoiceKey, transcribe } from './chat/voice';

/** Visible result of "Reload settings": time, count and added/removed servers (a repeated reload shows a new time). */
function mcpReloadedText(result:{count:number;added:string[];removed:string[]}|undefined):string{
  const time=new Date().toLocaleTimeString('en-GB',{hour12:false});const count=result?.count??0;
  return `✓ MCP settings reloaded at ${time} · ${count} ${count===1?'server':'servers'}${result?.added.length?` · added: ${result.added.join(', ')}`:''}${result?.removed.length?` · removed: ${result.removed.join(', ')}`:''}`;
}
/** A skill is identified by its scope and name: a personal and a project skill may have the same name. */
function skillId(skill: { scope: string; name: string }): string { return `${skill.scope}:${skill.name}`; }
/** P6: the shortest time between two automatic MCP refreshes (window focus, chat tab switch). */
const MCP_AUTO_REFRESH_MS=120_000;
// The same error message is not shown as a second popup within this time (the side bar keeps showing it).
const POPUP_REPEAT_MS=30_000;
// Late errors of the old Codex process are ignored this long after a restart.
const STALE_BACKEND_MS=5_000;
// A file that is not in the chat's folder is searched only when the user asks: at most this many results and this long.
const FILE_SEARCH_RESULTS=200;
const FILE_SEARCH_TIMEOUT_MS=60_000;
const FILE_SEARCH_ACTION='Search the folder';
class Xedoc implements vscode.Disposable {
  private service?: ChatService;
  private connecting?: Promise<ChatService>;
  private restarting?: Promise<void>;
  /** When the last Codex restart finished: late errors of the old Codex process are not shown after it. */
  private restartedAt = 0;
  private backendGeneration=0;
  private account?: AccountService;
  private program?: ProgramInfo;
  private usagePanel?: vscode.WebviewPanel;
  private usageRendered='';
  private accountPanel?: vscode.WebviewPanel;
  private accountBusy = false;
  private accountError?: string;
  private accountErrorPath = false;
  private codexHome?: string;
  private chatPreferences: Record<string, ChatUiPreferences> = {};
  private catalog?: ChatCatalog;
  private pins: string[] = [];
  private query = '';
  private searchTimer?: NodeJS.Timeout;
  private mcp?: McpService;
  private mcpPanel?: vscode.WebviewPanel;
  private mcpRendered = '';
  private readonly usage: UsageStore;
  private runtime?:ChatRuntime;
  private titles?:AutoTitles;
  private settingsRendered=false;
  private pagePanel?:vscode.WebviewPanel;
  private pageKind?:'account'|'usage'|'mcp';
  private pageEpoch=0;
  private mcpReadyEpoch=-1;
  private pendingMcpFocus?:string;
  private settingsWrites:Promise<unknown>=Promise.resolve();
  private policy = new HostPolicy(()=>vscode.workspace.getConfiguration('xedoc'),()=>vscode.workspace.workspaceFolders?.map(folder=>folder.uri.fsPath)??[]);
  private masker=createSecretMasker();
  private usageZone:UsageZone='utc';
  private usageThread?:string;
  private warnedUsage=new Set<string>();
  private pendingEdits=new Map<string,{kind:'edit'|'rewind'|'fork';turnId:string;text:string;inputs:UserInput[];cwd?:string;plan?:UndoPlan;release?:()=>void}>();
  private queuedDrafts: Record<string, string[]>;
  private queuedInputDrafts: Record<string, UserInput[][]>;
  private attachmentDrafts: Record<string, Attachment[]>;
  private lastEditor?: vscode.TextEditor;
  private readonly diffs = new PatchDiffs(text=>this.masker.mask(text));
  private readonly sounds: Sounds;
  private soundFiles:Partial<Record<string,string>>={};
  private disposed = false;
  private readonly closedWebviews=new WeakSet<object>();
  private readonly panelWebviews=new WeakMap<vscode.WebviewPanel,vscode.Webview>();
  private panels = new Map<string, vscode.WebviewPanel>();
  /** 0.7.7: the microphone button - shown when Xedoc Voice answers; one chat records at a time; the last recording is kept for Try again. */
  private voiceAvailable = false;
  private voiceChat: string | undefined;
  private lastVoice: { id: string; wav: string } | undefined;
  /** While a chat records: the loudness 10 times per second for its live waveform. */
  private voiceLevelTimer: ReturnType<typeof setInterval> | undefined;
  private restoringPanels = new Map<string, vscode.WebviewPanel>();
  private updateTimer?: NodeJS.Timeout;
  private disposables: vscode.Disposable[] = [];
  private readonly tree: SidebarView;
  private readonly mcpView: SidebarView;
  private launchedMaxSubAgents?: MaxSubAgents;
  /** 0.7.1: Codex automatic memory (features.memories) as Codex was started; a change needs a restart. */
  private launchedAutoMemory?: boolean;
  private autoMemory(): boolean { return vscode.workspace.getConfiguration('xedoc').get<boolean>('autoMemory', false) === true; }
  /** Automatic memory makes its own background model requests; when IT limits the models, Xedoc keeps it off. */
  private autoMemoryBlocked(): boolean { return this.policy?.resolved.policy.allowedModels != null; }
  private autoMemoryActive(): boolean { return this.autoMemory() && !this.autoMemoryBlocked(); }
  private hooksNoticeShown = new Set<string>();
  /** Chats the user opened, with the time: they take the focus when ready, unless the user worked in the side bar since then. */
  private focusOnReady = new Map<string, number>();
  private lastPopup?: { message: string; at: number };
  private sidebarInteractionAt = 0;
  private readonly output = vscode.window.createOutputChannel('Xedoc');

  constructor(private readonly context: vscode.ExtensionContext) {
    this.tree = new SidebarView(context.extensionUri, () => this.sidebarModel(), value => this.sidebarMessage(value).catch(error => this.report(error)));
    this.mcpView = new SidebarView(context.extensionUri, () => this.sidebarModel(), value => this.sidebarMessage(value,'mcp').catch(error => this.report(error)), 'mcp');
    this.usage = new UsageStore(context.globalState);
    this.refreshMasker();
    this.usageZone=context.globalState.get<UsageZone>('usageZone','utc');
    this.queuedDrafts = context.workspaceState.get('queuedDrafts', {});
    this.queuedInputDrafts = context.workspaceState.get('queuedInputDrafts', {});
    this.attachmentDrafts = context.workspaceState.get('attachmentDrafts', {});
    this.lastEditor=vscode.window.activeTextEditor;
    this.disposables.push(vscode.window.onDidChangeActiveTextEditor(editor=>{if(editor)this.lastEditor=editor;}));
    this.soundFiles=context.globalState.get('soundFiles',{});
    this.sounds = new Sounds(context.extensionUri, () => this.webviewOf([...this.panels.values()].find(panel => !!this.webviewOf(panel)&&panel.visible)) ?? this.webviewOf([...this.panels.values()][0]) ?? (this.pageKind!=='mcp'?this.webviewOf(this.pagePanel):undefined),()=>this.soundFiles);
    // 0.8.0: no status bar item; the side bar and the tasks badge show what runs.
    this.disposables.push(this.diffs, this.sounds);
    // 0.7.7: Xedoc Voice installed or removed: show or hide the microphone button without a restart.
    if (typeof vscode.extensions.onDidChange === 'function') this.disposables.push(vscode.extensions.onDidChange(() => void this.refreshVoice()));
    this.disposables.push({ dispose: () => this.stopVoiceLevels() });
    this.chatPreferences = context.globalState.get('chatPreferences', {});
    this.pins = context.globalState.get('pinnedChats', []);
    this.tree.allFolders = context.workspaceState.get('allFolders', false);
    void vscode.commands.executeCommand('setContext', 'xedoc.allFolders', this.tree.allFolders);
    this.disposables.push(this.tree, this.mcpView, this.output);
    this.disposables.push(vscode.window.registerWebviewViewProvider('xedoc.chats', this.tree, { webviewOptions: { retainContextWhenHidden: true } }));
    this.disposables.push(vscode.window.registerWebviewViewProvider('xedoc.mcp', this.mcpView, { webviewOptions: { retainContextWhenHidden: true } }));
    this.disposables.push(vscode.window.registerWebviewPanelSerializer('xedoc.chat', {
      deserializeWebviewPanel: (panel, saved: unknown) => this.restorePanel(panel, saved),
    }));
    const command = (name: string, handler: (...args: unknown[]) => Promise<unknown> | unknown): void => {
      this.disposables.push(vscode.commands.registerCommand(`xedoc.${name}`, async (...args: unknown[]) => {
        try { await handler(...args); } catch (error) { this.report(error, name === 'refresh' ? () => this.refresh() : undefined, false, true); }
      }));
    };
    command('newChat', () => this.newChat());
    command('newQuickChat', () => this.newChat(true));
    command('openChat', value => this.openCommand(typeof value === 'string' ? value : this.selectedIds(value)[0]));
    command('refresh', async action => {
      if (action === 'dismissSidebarError') { this.tree.error = undefined; this.tree.refresh(); return; }
      if (action === 'retrySidebarError') { const retry = this.tree.error?.retry; this.tree.error = undefined; this.tree.refresh(); return retry?.(); }
      this.tree.redrawNext(); await this.refresh();
    });
    command('account', () => this.showAccount());
    command('usage', () => this.showUsage());
    command('sounds', async () => {await this.showAccount();void this.post(this.webviewOf(this.accountPanel),{type:'focusSection',id:'section-sounds'});});
    command('setCodexPath', () => this.setCodexPath());
    command('importMcp', () => this.importMcp());
    command('importMcpClaude', () => this.importMcpClaude());
    // 0.7.7: Ctrl+Alt+M (changeable in Keyboard Shortcuts) starts and stops dictation in the focused chat.
    command('voiceToggle', async () => {
      if (!this.voiceAvailable) { if (await vscode.window.showInformationMessage('Dictation needs the free extension Xedoc Voice.', 'Get Xedoc Voice…') === 'Get Xedoc Voice…') await vscode.commands.executeCommand('extension.open', 'pegkosa.xedoc-voice'); return; }
      const panel = [...this.panels.values()].find(item => !!this.webviewOf(item) && item.active); await this.post(this.webviewOf(panel), { type: 'voiceToggle' });
    });
    command('search', value=>{if(value==='inChat'){const panel=[...this.panels.values()].find(panel=>!!this.webviewOf(panel)&&panel.active);void this.post(this.webviewOf(panel),{type:'findInChat'});}else this.searchChats();});
    command('clearSearch', async () => { this.query = ''; this.tree.searchText = ''; await this.refresh(); });
    for (const action of ['rename', 'pin', 'unpin', 'archive', 'unarchive', 'delete', 'moveToGroup', 'fork'] as const) command(action, (node, selection) => this.chatAction(action, node, selection));
    // Plural menu twins (0.5.5): the side-bar menu says "Delete Chat" for one chat and "Delete Chats" for several.
    for (const [twin, action] of [['archiveChats', 'archive'], ['unarchiveChats', 'unarchive'], ['deleteChats', 'delete'], ['moveChatsToGroup', 'moveToGroup']] as const) command(twin, (node, selection) => this.chatAction(action, node, selection));
    for (const action of ['newGroup', 'renameGroup', 'groupAppearance', 'deleteGroup'] as const) command(action, node => this.groupAction(action, node));
    command('mcpOpenPanel', () => this.showMcp());
    command('mcpRefresh', () => this.refreshMcp());
    command('mcpReload', async () => { void vscode.window.showInformationMessage(await this.reloadMcpVisible()); });
    command('mcpSettings', async () => {
      const home = xedocHome(vscode.workspace.getConfiguration('xedoc').get('home', ''));
      const uri = vscode.Uri.file(await editableConfig(home));
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
    });
    command('mcpSignIn', async node => {
      let value = node as McpNode | undefined;
      if (value?.kind !== 'server') {
        await this.refreshMcp();
        const eligible=[...this.mcp?.servers.values()??[]].filter(canMcpSignIn);if(!eligible.length){void vscode.window.showInformationMessage('No MCP server needs OAuth sign-in.');return;}
        const selected = await vscode.window.showQuickPick(eligible.map(server => ({ label: this.masker.mask(server.name), description: server.details?.authStatus, server })), { title: 'Sign in to MCP server' });
        if (!selected) return; value = { kind: 'server', server: selected.server };
      }
      const url = await this.mcp?.startOAuth(value.server.id); if (url) await vscode.env.openExternal(vscode.Uri.parse(url, true));
    });
    command('mcpToolDetails', async node => {
      const value = node as McpNode | undefined; if (value?.kind !== 'tool') return;
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'json', content: this.masker.mask(JSON.stringify(value.tool, null, 2)) }));
    });
    command('mcpReadResource', async node => {
      const value = node as McpNode | undefined; if (!value || (value.kind !== 'resource' && value.kind !== 'template')) return;
      let uri = value.uri;
      if (value.kind === 'template') {
        const entered = await vscode.window.showInputBox({ title: 'Read MCP resource', value: uri, prompt: 'Enter the resource URI with template parameters replaced.' });
        if (entered === undefined) return; uri = entered;
      }
      const result = await this.mcp?.resource(value.server.id, uri); if (!result) return;
      const content = result.contents.map(item => 'text' in item ? item.text : `[Binary resource: ${item.mimeType ?? 'unknown type'}]`).join('\n\n');
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'plaintext', content: this.masker.mask(content) }));
    });
    command('toggleFolders', async () => {
      this.tree.allFolders = !this.tree.allFolders;
      await context.workspaceState.update('allFolders', this.tree.allFolders);
      await vscode.commands.executeCommand('setContext', 'xedoc.allFolders', this.tree.allFolders);
      await this.refresh();
    });
    command('restart', () => this.restart());
    command('stop', () => this.withActive((service, id) => service.stop(id)));
    command('clearScreen', () => {
      const active = [...this.panels.entries()].find(([, panel]) => !!this.webviewOf(panel)&&panel.active);
      if (active) return this.updateChatPreferences(active[0], 'clearScreen');
    });
    for (const name of ['model', 'effort', 'mode'] as const) command(name, () => this.withActive((_service, id) => this.pick(name, id)));
    this.disposables.push(vscode.window.onDidChangeWindowState(event=>{if(event.focused){this.debounceRefresh();void this.refreshMcp({auto:true}).catch(error=>this.report(error));}}));
    this.disposables.push(vscode.workspace.onDidChangeWorkspaceFolders(() => { void this.refresh().catch(error => this.report(error, () => this.refresh())); }));
    this.disposables.push(vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('xedoc.codexPath') || event.affectsConfiguration('xedoc.home')) void this.restart().catch(error => this.report(error));
      else if(event.affectsConfiguration('xedoc.maxSubAgents')||event.affectsConfiguration('xedoc.policy')){
        void (async()=>{await this.policy.refresh();this.scheduleUpdate();this.postAccount();
          if(event.affectsConfiguration('xedoc.policy'))for(const state of this.service?.chats.values()??[]){try{await this.policy.authorize(state,'resume');const cap=this.policy.resolved.policy.maxSubAgents;if(cap!==null&&(this.launchedMaxSubAgents===CODEX_DEFAULT_SUB_AGENTS||typeof this.launchedMaxSubAgents==='number'&&this.launchedMaxSubAgents>cap))throw new Error('Restart Codex to apply the IT sub-agent maximum.');}catch(error){state.policyError=friendlyError(error).message;if(state.running&&state.turnId)await this.service?.stop(state.id);}}
          if(this.launchedMaxSubAgents!==undefined&&this.selectedMaxSubAgents()!==this.launchedMaxSubAgents)await offerSubAgentRestart({...this.subAgentRestartActions(),offer:async()=>vscode.window.showInformationMessage('The sub-agent limit will apply when Codex restarts.',RESTART_CODEX_NOW)});
        })().catch(error=>this.report(error));
      }
      else if (event.affectsConfiguration('xedoc.autoMemory')) { this.scheduleUpdate(); this.postAccount(); if (this.autoMemory() && this.autoMemoryBlocked()) void vscode.window.showInformationMessage('Automatic memory stays off: your IT policy limits the models Xedoc may use.'); else if (this.launchedAutoMemory !== undefined && this.autoMemoryActive() !== this.launchedAutoMemory) void offerSubAgentRestart({ ...this.subAgentRestartActions(), offer: async () => vscode.window.showInformationMessage(this.autoMemoryActive() ? 'Automatic memory starts when Codex restarts.' : 'Automatic memory stops when Codex restarts.', RESTART_CODEX_NOW) }).catch(error => this.report(error)); }
      else if (event.affectsConfiguration('xedoc')) { this.refreshMasker(); this.scheduleUpdate(); this.postAccount(); }
    }));
    void this.initializeWindow();
  }

  private serverSummaries(): import('./ui/accountContent').ServerSummary[] {
    return [...this.mcp?.servers.values() ?? []].map(server => ({ id: server.id, name: server.name, status: server.status, tools: server.details ? Object.keys(server.details.tools).length : undefined, error: server.error,test:server.test,inUse:server.inUse,reach:server.reach,canSignIn:canMcpSignIn(server) }));
  }
  private sidebarModel(): SidebarModel {
    const chats: SidebarChat[] = [...this.catalog?.threads.values() ?? []].filter(thread=>this.catalog?.isUsed(thread)).map(thread => this.sidebarChat(thread, false));
    chats.push(...[...this.catalog?.archived.values() ?? []].filter(thread=>this.catalog?.isUsed(thread)).map(thread => this.sidebarChat(thread, true)));
    return maskDisplay({ account: { signedIn: this.account?.state.signedIn === true, keyHint: this.account?.state.keyHint, busy: this.accountBusy||this.account?.state.busy }, chats, sections: [...this.catalog?.sections.values() ?? []].map(section => ({ id: section.id, name: section.name, color: section.appearance?.color, icon: section.appearance?.icon })), servers: this.serverSummaries(), folders: (vscode.workspace.workspaceFolders ?? []).map(folder => ({ name: folder.name, path: folder.uri.fsPath })), allFolders: this.tree.allFolders, query: this.query, filter: this.tree.filter, activeOnly: this.tree.activeOnly, activeId: [...this.panels].find(([, panel]) => !!this.webviewOf(panel)&&panel.active)?.[0], searchNotice: this.catalog?.searchNotice, error: this.tree.error ? { message: this.tree.error.message, actions: sidebarActions(this.tree.error) } : undefined },this.masker);
  }
  private sidebarChat(thread: import('./protocol/v2/Thread').Thread, archived: boolean): SidebarChat {
    const chat = this.service?.chats.get(thread.id);
    const waiting = !!chat?.approvals.length || !!chat?.elicitations?.length || (thread.status.type === 'active' && thread.status.activeFlags.includes('waitingOnApproval'));
    const status = waiting ? 'waiting' : chat?.error || thread.status.type === 'systemError' ? 'error' : (chat ? chat.running : thread.status.type === 'active') ? 'running' : 'idle';
    return { id: thread.id, title: thread.name || (chat?.firstMessage||this.titles?.firstMessages.get(thread.id)?shortenTitle(chat?.firstMessage||this.titles?.firstMessages.get(thread.id)||''):chat?.title||shortenTitle(thread.preview)),firstMessage:chat?.firstMessage||this.titles?.firstMessages.get(thread.id)||thread.preview, cwd: thread.cwd, ...(this.service?.isGeneral(thread.cwd) ? { general: true } : {}), updatedAt: thread.updatedAt, status, pinned: this.pins.includes(thread.id), archived, sectionId: thread.section?.id ?? null, matchesSearch: this.catalog?.query === this.query && this.catalog.searchMatches.has(thread.id) };
  }
  private threadNode(id: string): Extract<ChatNode, { kind: 'thread' }> | undefined {
    const thread = this.catalog?.threads.get(id) ?? this.catalog?.archived.get(id);
    return thread ? { kind: 'thread', thread, archived: this.catalog?.archived.has(id) === true } : undefined;
  }
  private resolveSidebarNode(value: unknown): unknown {
    if (!value || typeof value !== 'object') return value;
    const context = value as Record<string, unknown>;
    if (Array.isArray(context.xedocSelectedIds)) this.tree.selection = context.xedocSelectedIds.filter((id): id is string => typeof id === 'string' && !!this.threadNode(id));
    if (typeof context.xedocThreadId === 'string') return this.threadNode(context.xedocThreadId);
    if (typeof context.xedocSectionId === 'string') {
      const section = this.catalog?.sections.get(context.xedocSectionId);
      return section ? { kind: 'section', section, children: [], count: 0 } : undefined;
    }
    return value;
  }
  private async sidebarMessage(value: unknown,source:'chats'|'mcp'='chats'): Promise<void> {
    if(!value||typeof value!=='object')return;
    const message = value as Record<string, unknown>;
    if(message.type==='sidebarInteraction'){this.sidebarInteractionAt=Date.now();return;}
    if(await this.copyMessage(message,{postMessage:value=>(source==='mcp'?this.mcpView:this.tree).postMessage(value)}))return;
    if (message.type === 'ready' || message.type === 'viewVisible') { (source==='mcp'?this.mcpView:this.tree).refresh(); if(source==='mcp')void this.refreshMcp().catch(error=>this.report(error));else this.debounceRefresh(); return; }
    if (message.type === 'selection' && Array.isArray(message.ids)) { this.tree.selection = message.ids.filter((id): id is string => typeof id === 'string' && !!this.threadNode(id)); return; }
    if (message.type === 'folders' && typeof message.all === 'boolean') { if (message.all !== this.tree.allFolders) await vscode.commands.executeCommand('xedoc.toggleFolders'); return; }
    if (message.type === 'filter' && ['all','running','waiting','error'].includes(String(message.filter))) { this.tree.filter = message.filter as SidebarModel['filter']; this.tree.activeOnly = message.activeOnly === true; this.tree.refresh(); return; }
    if (message.type === 'search' && typeof message.query === 'string') { this.query = message.query.slice(0, 500); this.tree.searchText = this.query; await vscode.commands.executeCommand('setContext', 'xedoc.searchActive', !!this.query); this.tree.refresh(); this.debounceRefresh(); return; }
    if(message.type==='mcpTest'){if(typeof message.id==='string')await this.mcp?.testServer(message.id);return;}
    if (message.type === 'mcpPage') { await this.showMcp(typeof message.id === 'string' ? message.id : undefined); return; }
    if (message.type === 'errorAction' && this.tree.error) {
      const action = sidebarActions(this.tree.error).find(action => action.command === message.command && JSON.stringify(action.arguments ?? []) === JSON.stringify(message.arguments));
      if (action) await vscode.commands.executeCommand(action.command, ...action.arguments ?? []); return;
    }
    if (message.type === 'move') {
      const move = sidebarMove(message, this.sidebarModel());
      if (move) { await this.catalog?.move(move.ids, move.sectionId, move.beforeThreadId); await this.refresh(); }
      return;
    }
    if (message.type !== 'command' || typeof message.command !== 'string') return;
    if(message.command==='signIn')return void await this.accountMessage({type:'login'});
    if (message.command === 'mcpPage') { await this.showMcp(); return; }
    const allowed = ['usage','newChat','newQuickChat','account','newGroup','clearSearch','mcpReload','refresh','openChat','pin','unpin','archive','unarchive'];
    if (!allowed.includes(message.command)) return;
    const node = typeof message.id === 'string' ? this.threadNode(message.id) : undefined;
    if (message.id !== undefined && !node) return;
    if (message.command === 'openChat') { if (node) await this.openCommand(node.thread.id); }
    else await vscode.commands.executeCommand(`xedoc.${message.command}`, node);
  }
  private capturePanel(panel:vscode.WebviewPanel):vscode.Webview {
    const known=this.panelWebviews.get(panel);if(known)return known;
    const webview=panel.webview;this.panelWebviews.set(panel,webview);return webview;
  }
  private webviewOf(panel:vscode.WebviewPanel|undefined):vscode.Webview|undefined {
    const webview=panel&&this.panelWebviews.get(panel);
    return webview&&!this.closedWebviews.has(webview)?webview:undefined;
  }
  private forgetPanel(panel:vscode.WebviewPanel,webview:vscode.Webview):void {
    if(this.pagePanel===panel){this.pagePanel=undefined;this.pageKind=undefined;this.pendingMcpFocus=undefined;this.pendingMcpAdd=false;this.mcpReadyEpoch=-1;this.pageEpoch++;}
    if(this.accountPanel===panel){this.accountPanel=undefined;this.settingsRendered=false;}
    if(this.mcpPanel===panel){this.mcpPanel=undefined;this.mcpRendered='';}
    if(this.usagePanel===panel){this.usagePanel=undefined;this.usageRendered='';}
    const removed:string[]=[];
    for(const [id,value]of this.panels)if(value===panel){this.panels.delete(id);removed.push(id);}
    if(this.voiceChat&&removed.includes(this.voiceChat)){this.voiceChat=undefined;this.stopVoiceLevels();void Promise.resolve(vscode.commands.executeCommand(VOICE_COMMANDS.cancel)).catch(()=>undefined);}
    for(const [id,value]of this.restoringPanels)if(value===panel)this.restoringPanels.delete(id);
    this.closedWebviews.add(webview);
    for(const id of removed){this.rowSyncs.delete(id);this.lastStateHeader.delete(id);this.cancelEdit(id,false);void this.discardUnusedChat(id).catch(error=>{if(!this.disposed)this.report(error);});}
    if(removed.length){this.scheduleUpdate();void vscode.commands.executeCommand('setContext','xedoc.chatFocus',false);}
  }
  private async discardUnusedChat(id:string,service=this.service):Promise<void>{
    if(this.disposed||!service||this.panels.has(id)||this.restoringPanels.has(id))return;
    if(await service.discardUnused(id)){
      delete this.chatPreferences[id];await this.context.globalState.update('chatPreferences',this.chatPreferences);this.titles?.forget(id);await this.deleteAttachments(id);
    }else await this.releaseChat(id,service);
  }
  /** 0.5.5: a chat without an open tab is released when it is idle, so Codex can stop its MCP servers (they show Ready again). */
  private async releaseChat(id:string,service=this.service):Promise<void>{
    if(this.disposed||!service||this.panels.has(id)||this.restoringPanels.has(id))return;
    await service.release(id);
  }
  private revealPanel(panel:vscode.WebviewPanel|undefined):boolean {
    const webview=this.webviewOf(panel);if(!panel||!webview)return false;
    try{panel.reveal();return true;}catch{this.forgetPanel(panel,webview);return false;}
  }
  private bindPanel<T>(panel: vscode.WebviewPanel, current: () => boolean, receive: (message: T) => Promise<unknown>, failed = (error: unknown): void => this.report(error)): void {
    const webview=this.capturePanel(panel);
    const listener = webview.onDidReceiveMessage((message: T) => {
      if (!current() || this.closedWebviews.has(webview) || this.disposed) return;
      void receive(message).catch(error => {
        if (current() && !this.closedWebviews.has(webview) && !this.disposed) failed(error);
      });
    });
    panel.onDidDispose(() => {
      try{this.forgetPanel(panel,webview);}finally{listener.dispose();}
    });
  }
  private showPage(kind:'account'|'usage'|'mcp'):void {
    let panel=this.pagePanel;
    if(!this.revealPanel(panel)){
      panel=vscode.window.createWebviewPanel('xedoc.account','Xedoc Settings',vscode.ViewColumn.Active,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[vscode.Uri.joinPath(this.context.extensionUri,'media'),vscode.Uri.joinPath(this.context.extensionUri,'dist')]});
      this.pagePanel=panel;this.capturePanel(panel);
      this.setPanelIcon(panel);
      this.bindPanel(panel,()=>this.pagePanel===panel,value=>this.pageMessage(value));
    }
    if(this.pageKind===kind)return;
    this.pageKind=kind;this.pageEpoch++;this.mcpReadyEpoch=-1;
    this.accountPanel=kind==='account'?panel:undefined;this.usagePanel=kind==='usage'?panel:undefined;this.mcpPanel=kind==='mcp'?panel:undefined;
    this.settingsRendered=false;this.usageRendered='';this.mcpRendered='';
    panel!.title={account:'Xedoc Settings',usage:'Usage',mcp:'MCP servers'}[kind];
    if(kind==='account')this.postAccount();
    if(kind==='usage')this.postUsage(true);
    if(kind==='mcp')this.postMcp(true);
  }
  private async pageMessage(value:unknown):Promise<unknown>{
    if(!value||typeof value!=='object')return;const message=value as Record<string,unknown>,panel=this.pagePanel,webview=this.webviewOf(panel),epoch=this.pageEpoch;
    if(!webview||message.pageEpoch!==String(epoch))return;
    const alive=():boolean=>this.pagePanel===panel&&this.pageEpoch===epoch;
    const target={asWebviewUri:(uri:vscode.Uri)=>webview.asWebviewUri(uri),postMessage:(message:unknown)=>alive()?this.post(webview,message):Promise.resolve(false)};
    try{
      if(message.type==='account')return await this.showAccount();
      if(this.pageKind!=='mcp')return await this.accountMessage(message,target);
      if(await this.copyMessage(message,target))return;
      if(message.action==='ready'){this.mcpReadyEpoch=epoch;this.postMcp(true);this.focusMcpServer();return;}
      if(message.action==='testAll')return await this.mcp?.testAll();
      if(message.action==='test'&&typeof message.server==='string')return await this.mcp?.testServer(message.server);
      if(message.action==='refresh')return await this.refreshMcp();
      if(message.action==='reload'){await target.postMessage({type:'pageNotice',message:await this.reloadMcpVisible(),tone:'ok'});return;}
      if(message.action==='settings')return await vscode.commands.executeCommand('xedoc.mcpSettings');
      if(message.action==='import')return await this.importMcp();
      if(message.action==='importClaude')return await this.importMcpClaude();
      if(message.action==='addServer')return await this.addMcpServer(message.server,target);
      const server=this.mcp?.servers.get(String(message.server??''));if(!server)return;
      if(message.action==='signIn')return await vscode.commands.executeCommand('xedoc.mcpSignIn',{kind:'server',server});
      if(message.action==='tool'){const tool=server.details?.tools[String(message.key??'')];if(tool)return await vscode.commands.executeCommand('xedoc.mcpToolDetails',{kind:'tool',server,tool});}
      if(message.action==='resource'||message.action==='template'){
        const template=message.action==='template',key=String(message.key??'');const exists=template?server.details?.resourceTemplates.some(resource=>resource.uriTemplate===key):server.details?.resources.some(resource=>resource.uri===key);
        if(exists)return await vscode.commands.executeCommand('xedoc.mcpReadResource',{kind:template?'template':'resource',server,name:key,uri:key});
      }
    }catch(error){if(alive())throw error;}
  }
  /** Opens the MCP page, optionally at one server or (0.7.5, from Settings) with the Add server form open. */
  private async showMcp(id?:string,addForm=false):Promise<void>{
    this.pendingMcpFocus=id;this.pendingMcpAdd=addForm;this.showPage('mcp');this.postMcp();await this.refreshMcp();this.focusMcpServer();
  }
  private focusMcpServer():void {
    if(this.pageKind!=='mcp'||this.mcpReadyEpoch!==this.pageEpoch)return;
    if(this.pendingMcpFocus){const id=this.pendingMcpFocus;this.pendingMcpFocus=undefined;void this.post(this.webviewOf(this.mcpPanel),{type:'focusServer',id});}
    if(this.pendingMcpAdd){this.pendingMcpAdd=false;void this.post(this.webviewOf(this.mcpPanel),{type:'openAddForm'});}
  }
  private pendingMcpAdd=false;
  private mcpReloading=false;
  /** Text to put into a new chat's message box when it opens (fork of an added message, 0.6.0). */
  private pendingPrefill=new Map<string,string>();
  /** Per chat tab: which messages it already has (0.6.0 P1). */
  private rowSyncs=new Map<string,RowSync>();private lastStateHeader=new Map<string,string>();
  private resyncChat(id:string,clearMasks=false):void{this.rowSyncs.get(id)?.reset(clearMasks);this.lastStateHeader.delete(id);}
  /** 0.5.5: Reload MCP settings with a visible state on every page: a busy button and a "Reloading…" line until the result. */
  private async reloadMcpVisible():Promise<string>{
    if(this.mcpReloading)return 'MCP settings are already reloading.';
    this.mcpReloading=true;this.postAccount();this.postMcp(true);
    try{await this.backend();return mcpReloadedText(await this.mcp?.reload());}
    finally{this.mcpReloading=false;this.postAccount();this.postMcp(true);}
  }
  private postMcp(force=false): void {
    this.tree.refresh(); this.mcpView.refresh();void vscode.commands.executeCommand('setContext','xedoc.mcpCanSignIn',[...this.mcp?.servers.values()??[]].some(canMcpSignIn));
    const body = mcpContent(maskDisplay([...(this.mcp?.servers.values() ?? [])],this.masker),this.mcpReloading);
    const webview=this.webviewOf(this.mcpPanel);
    if(webview&&(body!==this.mcpRendered||force)){
      if(!this.mcpRendered)webview.html=nativePage(webview,this.context.extensionUri,'MCP servers',`<div id="mcpRoot">${body}</div>${mcpAddForm()}`,'mcp',String(this.pageEpoch));
      else void this.post(webview,{type:'mcpContent',html:body});this.mcpRendered=body;
    }
  }

  private async initializeWindow():Promise<void>{
    try{
      await this.policy.refresh();await this.refresh();void this.refreshMcp().catch(error=>this.report(error));
      for(const folder of vscode.workspace.workspaceFolders??[])void this.runtime?.store(folder.uri.fsPath).catch(error=>this.report(error));
    }catch(error){this.report(error,()=>this.refresh());}

  }

  /** 0.6.0 (P6): reading all MCP servers takes seconds with many servers. Live status comes by notifications, so the
   *  automatic refresh (window focus, chat tab switch) runs at most every 2 minutes, and refreshes never run twice at once. */
  private mcpRefreshing?: Promise<void>;private mcpQueued?: Promise<void>;private mcpRefreshedAt=0;
  private refreshMcp(options:{auto?:boolean}={}): Promise<void> {
    if(options.auto){if(this.mcpRefreshing||Date.now()-this.mcpRefreshedAt<MCP_AUTO_REFRESH_MS)return this.mcpRefreshing??Promise.resolve();}
    // A refresh the user asked for while another runs: one more read after it, so the result is from after the click.
    else if(this.mcpRefreshing)return this.mcpQueued??=this.mcpRefreshing.catch(()=>undefined).then(()=>{this.mcpQueued=undefined;return this.refreshMcp();});
    const run=(async()=>{await this.backend();const mcp=this.mcp,generation=this.backendGeneration;
      try{await mcp?.refresh(!options.auto);this.mcpRefreshedAt=Date.now();if(generation===this.backendGeneration)this.postMcp();}catch(error){if(generation===this.backendGeneration)throw error;}})();
    this.mcpRefreshing=run;const clear=():void=>{if(this.mcpRefreshing===run)this.mcpRefreshing=undefined;};run.then(clear,clear);return run;
  }

  private async nativeElicitation(card: ElicitationCard): Promise<void> {
    if (card.questions) { // 0.8.0: Codex's own questions, one pick list each; Escape skips them all.
      const values: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const question of card.questions) {
        const other = '$(edit) Other answer…';
        const items = [...question.options.map(option => ({ label: this.masker.mask(option.label), detail: this.masker.mask(option.description), value: option.label })), ...(question.other ? [{ label: other, detail: '', value: '' }] : [])];
        const picked = question.options.length ? await vscode.window.showQuickPick(items, { title: this.masker.mask(`Codex asks: ${question.header}`), placeHolder: this.masker.mask(question.question) }) : items[0];
        const value = picked && picked.value ? picked.value : picked ? await vscode.window.showInputBox({ title: this.masker.mask(`Codex asks: ${question.header}`), prompt: this.masker.mask(question.question), password: question.secret }) : undefined;
        if (!value) { this.service?.answerElicitation(card.threadId, card.id, 'cancel'); return; }
        values[question.id] = value;
      }
      this.service?.answerElicitation(card.threadId, card.id, 'accept', values); return;
    }
    const action = await vscode.window.showQuickPick(card.unsupported ? ['Decline', 'Cancel'] : ['Accept', 'Decline', 'Cancel'], { title: this.masker.mask(`MCP request: ${card.server}`), placeHolder: this.masker.mask(card.message) });
    if (action !== 'Accept') { this.service?.answerElicitation(card.threadId, card.id, action === 'Decline' ? 'decline' : 'cancel'); return; }
    if (card.url) {
      await vscode.env.openExternal(vscode.Uri.parse(this.service!.elicitationUrl(card.threadId, card.id), true));
      const finished = await vscode.window.showQuickPick(['Accept', 'Decline', 'Cancel'], { title: 'Return after completing the requested page' });
      this.service?.answerElicitation(card.threadId, card.id, finished === 'Accept' ? 'accept' : finished === 'Decline' ? 'decline' : 'cancel', null); return;
    }
    const values: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const field of card.fields) {
      let value: unknown;
      if (field.type === 'boolean') { const choice = await vscode.window.showQuickPick(['Yes', 'No'], { title: this.masker.mask(field.title) }); value = choice === undefined ? undefined : choice === 'Yes'; }
      else if (field.type === 'enum' || field.type === 'multi') {
        const picked = await vscode.window.showQuickPick((field.options ?? []).map(option => ({ label: this.masker.mask(option.label), value: option.value })), { title: this.masker.mask(field.title), canPickMany: field.type === 'multi' });
        value = Array.isArray(picked) ? picked.map(item => item.value) : picked?.value;
      } else {
        const entered = await vscode.window.showInputBox({ title: this.masker.mask(field.title), prompt: field.description?this.masker.mask(field.description):undefined, password: field.sensitive });
        value = entered === undefined ? undefined : field.type === 'number' || field.type === 'integer' ? Number(entered) : entered;
      }
      if (value === undefined) { this.service?.answerElicitation(card.threadId, card.id, 'cancel'); return; }
      values[field.name] = value;
    }
    this.service?.answerElicitation(card.threadId, card.id, 'accept', values);
  }

  private refreshMasker():void {
    this.masker=createSecretMasker();for(const id of this.rowSyncs.keys())this.resyncChat(id,true);/* new masking rules: re-mask and resend everything */
  }
  private usagePeriods():UsageSummary{const summary=this.usage.summary({zone:this.usageZone});
    return {today:summary.today.totalTokens,week:summary.week.totalTokens,month:summary.month.totalTokens};}
  private usagePage():import('./ui/m3Pages').UsagePage {
    const config=vscode.workspace.getConfiguration('xedoc');const chats=[...this.service?.threads.values()??[]].map(thread=>({id:thread.id,title:thread.name||shortenTitle(thread.preview)}));
    for(const turn of this.usage.snapshot().turns)if(turn.threadId!==TITLES_USAGE_ID&&!chats.some(chat=>chat.id===turn.threadId))chats.push({id:turn.threadId,title:'Saved chat '+turn.threadId.slice(0,8)});
    return maskDisplay({summary:this.usage.summary({zone:this.usageZone,threadId:this.usageThread}),zone:this.usageZone,threadId:this.usageThread,chats:chats.filter(chat=>chat.id!==TITLES_USAGE_ID),titles:this.usageThread?undefined:this.usage.summary({zone:this.usageZone,threadId:TITLES_USAGE_ID,}),pending:this.runtime?.hasPendingUsage,warning:config.get<UsageWarningLimit|null>('usage.warningLimit',null)},this.masker);
  }
  private checkUsageWarning():void {
    const warning=this.usage.warning(vscode.workspace.getConfiguration('xedoc').get<UsageWarningLimit|null>('usage.warningLimit',null),{zone:this.usageZone});if(!warning)return;
    const date=new Date();if(warning.period==='week'){if(this.usageZone==='utc')date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);else date.setDate(date.getDate()-(date.getDay()+6)%7);}const dateKey=this.usageZone==='utc'?date.toISOString().slice(0,10):date.toDateString();const key=JSON.stringify([dateKey,this.usageZone,warning.period,warning.limit]);
    if(!this.warnedUsage.has(key)){this.warnedUsage.add(key);void vscode.window.showInformationMessage(`Xedoc observed ${warning.tokens.toLocaleString('en')} tokens this ${warning.period}. Your optional warning amount was reached.`, 'Open usage').then(action=>{if(action)this.showUsage();});}
  }
  private async setPlan(id:string):Promise<void>{const service=await this.backend();await service.open(id);assertPolicyAllows(await this.policy.refresh(),{type:'mode',mode:'read-only'});service.setPlan(id);const previous=this.context.globalState.get<Record<string,Mode>>('planPreviousModes',{});previous[id]=service.chats.get(id)!.plan!.previousMode;await this.context.globalState.update('planPreviousModes',previous);this.postState(id);}
  private async exportChat(id:string):Promise<void>{
    const policy=await this.policy.refresh();assertPolicyAllows(policy,{type:'export'});const service=await this.backend();const state=await service.open(id);
    const steps=await vscode.window.showQuickPick([{label:'Folded details',value:'details' as const},{label:'Step titles only',value:'list' as const},{label:'Messages only',value:'omit' as const}],{title:'Export chat: include steps'});if(!steps)return;
    const turns=await service.history(id);
    const result=await exportChatCommand({title:state.title,turns},{canExport:()=>this.policy.resolved.exportEnabled,pickDestination:async name=>{const uri=await vscode.window.showSaveDialog({title:'Export chat to Markdown',defaultUri:vscode.Uri.file(join(state.cwd,name)),filters:{Markdown:['md']}});await this.policy.refresh();return uri;},write:async(uri,markdown)=>{await vscode.workspace.fs.writeFile(uri,Buffer.from(markdown,'utf8'));}},{steps:steps.value,secretPatterns:[]});
    if(result==='disabled')throw new Error('Export is locked by your IT policy.');if(result==='saved')void vscode.window.showInformationMessage('Chat exported to Markdown.');
  }
  private cancelEdit(id:string,notify=true):void {this.pendingEdits.get(id)?.release?.();this.pendingEdits.delete(id);if(notify)void this.post(this.webviewOf(this.panels.get(id)),{type:'editClosed'});}
  /** 0.8.0: Edit stops only the chat being edited; other chats (also in the same folder) keep working. */
  private async quietChat(id:string):Promise<void>{
    const service=await this.backend();const own=service.chats.get(id);const chats=own?[own]:[];
    for(const state of chats){state.queuePaused=true;const deadline=Date.now()+20000;while(state.starting&&!state.turnId){if(Date.now()>deadline)throw new Error('A turn is still starting. Wait for it, or finish an open rewind confirmation, then try again.');await new Promise(done=>setTimeout(done,25));}if(state.running&&state.turnId)await service.stop(state.id);}await Promise.all(chats.map(state=>service.waitIdle(state.id)));this.saveQueues();
  }
  /** The user messages of one answer up to (and including) the clicked one (0.6.0 "A": a message added while Codex worked
   * cannot have its own undo point - Codex goes back to the start of the answer - so the first and the added messages
   * are put into the message box together). */
  private messagesUpTo(turn:Turn|undefined,turnId:string,rowId?:string):{text:string;inputs:UserInput[];added:boolean}|undefined{
    const users=(turn?.items??[]).flatMap(item=>item.type==='userMessage'?[item]:[]);if(!users.length)return undefined;
    const at=rowId?users.findIndex(item=>`${turnId}/${item.id}`===rowId):0;const picked=users.slice(0,(at>=0?at:0)+1);
    const textOf=(user:typeof users[number]):string=>user.content.filter(input=>input.type==='text'&&!input.text_elements.some(element=>element.placeholder==='File references')).map(input=>input.type==='text'?input.text:'').join('\n');
    return {text:picked.map(textOf).filter(text=>text.trim()).join('\n\n'),inputs:picked.flatMap(user=>user.content.filter(input=>input.type!=='text')),added:picked.length>1};
  }
  private async prepareEdit(id:string,turnId:string,kind:'edit'|'rewind'|'fork',rowId?:string):Promise<void>{
    this.cancelEdit(id);const service=await this.backend();const state=await service.open(id);await this.quietChat(id);
    const picked=this.messagesUpTo((await service.history(id)).find(turn=>turn.id===turnId),turnId,rowId);if(!picked)throw new Error('This message is no longer available. Reopen the chat.');
    const text=picked.text;
    const pending:{kind:typeof kind;turnId:string;text:string;inputs:UserInput[];cwd?:string;plan?:UndoPlan;release?:()=>void}={kind,turnId,text,inputs:picked.inputs};
    if(kind==='rewind'){
      // "Edit and undo changes": undo the file changes Codex reported in the history from this message on. No folder copy.
      assertPolicyAllows(await this.policy.refresh(),{type:'mode',mode:'write'});
      const folder=resolve(state.cwd);pending.cwd=folder;if(this.runtime)pending.release=await this.runtime.lock(state.cwd);
      try{pending.plan=await planUndo(changesFrom(await service.history(id),turnId),folder);}catch(error){pending.release?.();throw error;}
    }
    this.pendingEdits.set(id,pending);this.postEdit(id);
  }
  /** One-click Fork (0.5.4): a new chat with the conversation up to this message, named "<chat name> (fork)". */
  private async forkHere(id:string,turnId:string,rowId?:string):Promise<void>{
    const service=await this.backend();
    if(rowId){
      // An added message (0.6.0 "A"): new chat from the PREVIOUS answer, the first and added messages ready in its box (not sent).
      const turns=await service.history(id);const index=turns.findIndex(turn=>turn.id===turnId);const picked=this.messagesUpTo(turns[index],turnId,rowId);
      if(picked?.added){const previous=index>0?turns[index-1]!.id:undefined;const source=service.chats.get(id)??await service.open(id);
        const fork=previous?await service.forkAt(id,previous):await service.newChat(source.cwd);await this.nameFork(id,fork.id);const state=service.chats.get(fork.id);if(state)state.title=this.forkName(id);
        this.pendingPrefill.set(fork.id,picked.text);this.showPanel(fork);return;}
    }
    const fork=await service.forkAt(id,turnId);await this.nameFork(id,fork.id);const state=service.chats.get(fork.id);if(state)state.title=this.forkName(id);this.showPanel(fork);
  }
  /** Codex gives a fork no name (0.173.0): Xedoc names it "<chat name> (fork)". */
  private forkName(sourceId:string):string{const thread=this.catalog?.threads.get(sourceId)??this.catalog?.archived.get(sourceId);return `${(this.service?.chats.get(sourceId)?.title||thread?.name||shortenTitle(thread?.preview??'')||'Chat').replace(/ \(fork\)$/,'')} (fork)`;}
  private async nameFork(sourceId:string,forkId:string):Promise<void>{
    const name=this.forkName(sourceId);
    try{if(this.titles)await this.titles.rename(forkId,name,()=>this.catalog!.rename(forkId,name));else await this.catalog?.rename(forkId,name);}
    catch(error){this.report(error);}/* a name problem never blocks the new chat */
  }
  private postEdit(id:string,notice?:string):void{
    const pending=this.pendingEdits.get(id);if(!pending)return;
    void this.post(this.webviewOf(this.panels.get(id)),maskDisplay({type:'editDialog',kind:pending.kind,turnId:pending.turnId,text:pending.text,files:pending.plan?.entries.map(entry=>({...entry}))??[],notice},this.masker));
  }
  private async submitEdit(id:string,text:string,skip:string[]):Promise<void>{
    const pending=this.pendingEdits.get(id);if(!pending)throw new Error('Open Edit again to confirm the message.');if(!text.trim()&&!pending.inputs.length)throw new Error('Enter a message first.');
    const service=await this.backend();const state=await service.open(id);const unchanged=text===this.masker.mask(pending.text);const actual=unchanged?pending.text:text;
    const notSent=():void=>{void this.post(this.webviewOf(this.panels.get(id)),{type:'actionError'});};
    if(pending.kind!=='fork'||!unchanged){if(!this.account?.state.signedIn){await this.accountMessage({type:'login'});notSent();return;}if(state.settings.sandbox==='danger-full-access'&&!await this.confirmFullAccess()){notSent();return;}await this.policy.authorize(state,'turn');}
    if(pending.kind==='rewind'&&pending.plan&&pending.cwd){
      const changes=changesFrom(await service.history(id),pending.turnId);const skipKeys=new Set(skip.map(value=>Number(value.replace(/^@/,''))).filter(Number.isInteger));
      try{await applyUndo(changes,pending.cwd,pending.plan,skipKeys);}
      catch(error){pending.plan=await planUndo(changes,pending.cwd);if(error instanceof StaleUndoError){this.postEdit(id,error.message);return;}this.postEdit(id,'Undo did not finish. Check this new list before trying again. '+friendlyError(error).message);throw error;}
    }else await this.quietChat(id);
    if(pending.kind==='fork'){
      const fork=await service.forkAt(id,pending.turnId);this.cancelEdit(id);this.showPanel(fork);
      if(!unchanged){await service.revert(fork.id,pending.turnId);await service.send(fork.id,actual,pending.inputs);}return;
    }
    try{await service.revert(id,pending.turnId);}catch(error){if(pending.kind==='rewind'){this.cancelEdit(id);throw new Error('The changes were undone, but the conversation could not be reloaded. Reopen the chat before sending again. '+friendlyError(error).message);}throw error;}this.cancelEdit(id);await service.send(id,actual,pending.inputs);
  }

  private selectedMaxSubAgents(): MaxSubAgents { return this.policy?.resolved.maxSubAgents??maxSubAgents(vscode.workspace.getConfiguration('xedoc').get('maxSubAgents', CODEX_DEFAULT_SUB_AGENTS)); }
  private subAgentRestartActions(): SubAgentRestartActions {
    return {
      running: () => [...this.service?.chats.values() ?? []].some(chat => chat.running || chat.starting),
      confirm: async () => await vscode.window.showWarningMessage('A chat is running. Restarting Codex will stop running turns and pause queued messages.', { modal: true }, RESTART_CODEX_NOW) === RESTART_CODEX_NOW,
      restart: async () => { await this.restart(); this.postAccount(); },
    };
  }
  private async accountMessage(message: { type?: string; value?: unknown;requestId?:string;text?:string;key?:string },webview?:Pick<vscode.Webview,'postMessage'|'asWebviewUri'>): Promise<unknown> {
    if(webview&&await this.copyMessage(message,webview))return;
    if(message.type==='setPreference'&&webview&&typeof message.key==='string'&&typeof message.requestId==='string'){
      const job=(this.settingsWrites??Promise.resolve()).catch(()=>undefined).then(()=>this.savePreference(message.key!,message.value));this.settingsWrites=job;
      try{const applied=await job;await this.post(webview,{type:'settingResult',requestId:message.requestId,key:message.key,ok:true,cancelled:applied===false,value:vscode.workspace.getConfiguration('xedoc').get(message.key)});}
      catch(error){await this.post(webview,{type:'settingResult',requestId:message.requestId,key:message.key,ok:false,message:this.masker.mask(error instanceof Error?error.message:'Could not save this setting. Try again.')});}
      this.postAccount();return;
    }
    if(message.type==='settingsReady'){this.postAccount();return;}
    if(message.type==='usageReady'){this.postUsage(true);return;}
    if(message.type==='testMcp'&&typeof message.value==='string')return this.mcp?.testServer(message.value);
    if(message.type==='testAllMcp')return this.mcp?.testAll();
    if(message.type==='signInMcp'&&typeof message.value==='string'){const server=this.mcp?.servers.get(message.value);if(server&&canMcpSignIn(server))return vscode.commands.executeCommand('xedoc.mcpSignIn',{kind:'server',server});return;}
    if(message.type==='allSettings')return vscode.commands.executeCommand('workbench.action.openSettings','@ext:'+(this.context.extension?.id??NEW_EXTENSION_ID));
    if(message.type==='account')return this.showAccount();
    if (message.type === 'setMaxSubAgents') {
      const policy=await this.policy.refresh();const requested=maxSubAgents(message.value);if(policy.policy.maxSubAgents!==null&&(requested===CODEX_DEFAULT_SUB_AGENTS||requested>policy.policy.maxSubAgents))throw new Error('Locked by your IT policy: choose a sub-agent limit within the allowed maximum.');
      const config=vscode.workspace.getConfiguration('xedoc');await config.update('maxSubAgents',maxSubAgents(message.value),config.inspect('maxSubAgents')?.workspaceValue!==undefined?vscode.ConfigurationTarget.Workspace:vscode.ConfigurationTarget.Global);
      this.postAccount(); return;
    }
    if (message.type === 'restartForSubAgents') return restartForSubAgents(this.subAgentRestartActions());
    if (message.type === 'soundError') {if((message as {test?:boolean}).test)throw new Error('VS Code could not play this sound. Check audio permissions, the file format and PC volume.');return;}
    if (message.type === 'mcp') return this.showMcp(typeof message.value==='string'?message.value:undefined);
    if(message.type==='reloadMcp'){const text=await this.reloadMcpVisible();if(webview)await this.post(webview,{type:'pageNotice',message:text,tone:'ok'});return;}
    if(message.type==='mcpSettings')return vscode.commands.executeCommand('xedoc.mcpSettings');
    if (message.type === 'readme') {const packaged=vscode.Uri.joinPath(this.context.extensionUri,'readme.md');const source=vscode.Uri.joinPath(this.context.extensionUri,'README.md');const file=await vscode.workspace.fs.stat(packaged).then(()=>packaged,()=>source);return vscode.commands.executeCommand('markdown.showPreview',file);}
    if (message.type === 'checkAgain') { const service=await this.backend();await service.models(); await this.account?.refresh(); await this.refreshMcp(); this.accountError=undefined;this.accountErrorPath=false;this.postAccount(); return; }
    if (message.type === 'testSound') {const event=message.value==='onApproval'||message.value==='onError'?message.value:'onFinish';return this.sounds.play(this.sounds.settings()[event],true,webview,this.soundFiles[event]);}
    if (message.type === 'usage') return this.showUsage();
    if(message.type==='usageFilter'&&message.value&&typeof message.value==='object'){const value=message.value as Record<string,unknown>;this.usageZone=value.zone==='local'?'local':'utc';this.usageThread=typeof value.threadId==='string'&&value.threadId?value.threadId:undefined;await this.context.globalState.update('usageZone',this.usageZone);this.postAccount();return;}
    if(message.type==='saveWarning'){const value=message.value as UsageWarningLimit|null;if(value!==null&&(!value||!['day','week'].includes(value.period)||!Number.isSafeInteger(value.tokens)||value.tokens<1))throw new Error('Enter a positive whole token warning amount.');await vscode.workspace.getConfiguration('xedoc').update('usage.warningLimit',value,vscode.ConfigurationTarget.Global);this.postAccount();return;}
    if(message.type==='retryUsage'){await this.runtime?.retryUsage();this.postAccount();return;}
    if (message.type === 'cliReleases') return vscode.env.openExternal(vscode.Uri.parse(CODEX_RELEASES_URL));
    if (message.type === 'dataControls') return vscode.env.openExternal(vscode.Uri.parse('https://developers.openai.com/api/docs/guides/your-data'));
    if (message.type === 'setPath') return this.setCodexPath();
    if (message.type === 'retry') { await this.restart(); return this.showAccount(); }
    if (message.type === 'newChat') return this.newChat();
    if (message.type === 'importMcp') return this.importMcp();
    if (message.type === 'importMcpClaude') return this.importMcpClaude();
    // 0.7.7: opens Xedoc Voice in the Extensions view; the user sees it there and installs it.
    if (message.type === 'installVoice') return vscode.commands.executeCommand('extension.open', 'pegkosa.xedoc-voice');
    if (message.type === 'voiceShortcut') return vscode.commands.executeCommand('workbench.action.openGlobalKeybindings', '@command:xedoc.voiceToggle');
    if (message.type === 'addMcpServer') return this.showMcp(undefined, true);
    if (message.type !== 'login' && message.type !== 'logout') return;
    if (this.accountBusy) return;
    this.accountBusy = true;this.postAccount();this.scheduleUpdate();
    try {
      await this.backend();
      if (message.type === 'logout') {
        const confirmed = await vscode.window.showWarningMessage('Sign out of Xedoc?', { modal: true }, 'Sign out');
        if (!confirmed) return;
        await this.account?.logout();
      }
      else {
        let key = await vscode.window.showInputBox({ title: 'API key', prompt: 'Your key is sent only to Codex, which stores its own login. It is never sent to this page.', password: true, ignoreFocusOut: false, validateInput: value => value.trim() ? undefined : 'Enter an API key.' });
        if (key === undefined) return;
        try { await this.account?.login(key.trim()); } finally { key = undefined; }
      }
      this.accountError=undefined;this.accountErrorPath=false;await this.refresh();
    } finally { this.accountBusy = false; this.postAccount();this.scheduleUpdate(); }

  }

  private async savePreference(key:string,value:unknown):Promise<boolean|void>{
    const config=vscode.workspace.getConfiguration('xedoc');const policy=await this.policy.refresh();
    const current=readPreferences((name,fallback)=>config.get(name,fallback));
    const models=this.service?await this.service.models().catch(()=>[...this.service?.availableModels??[]]):[];
    const displayed=maskDisplay(current,this.masker);
    if(key in current&&typeof value==='string'&&value===displayed[key as keyof typeof current])value=current[key as keyof typeof current];
    const updates=preferenceUpdates(key,value,current,models,policy.policy);
    if(['sound.onFinish','sound.onApproval','sound.onError'].includes(key)&&value==='custom'){
      const file=(await vscode.window.showOpenDialog({canSelectMany:false,canSelectFolders:false,openLabel:'Use sound',filters:{Audio:['wav','mp3','ogg']}}))?.[0];
      if(!file)return false;
      if(!/\.(wav|mp3|ogg)$/i.test(file.fsPath)||(await vscode.workspace.fs.stat(file)).size>10*1024*1024)throw new Error('Choose a WAV, MP3 or OGG file up to 10 MB.');
      const event=key.slice(6);this.soundFiles={...this.soundFiles,[event]:file.fsPath};await this.context.globalState.update('soundFiles',this.soundFiles);
    }
    if((key==='home'||key==='codexPath')&&[...this.service?.chats.values()??[]].some(chat=>chat.running||chat.starting)){
      const answer=await vscode.window.showWarningMessage('Changing the Codex program or home restarts Codex, stops running turns and pauses queues.',{modal:true},'Save and restart');if(answer!=='Save and restart')throw new Error('Change cancelled. Running chats were kept.');
    }
    for(const [name,next]of Object.entries(updates)){
      const workspace=!['home','codexPath','sound.customFile'].includes(name)&&config.inspect(name)?.workspaceValue!==undefined;
      await config.update(name,next,workspace?vscode.ConfigurationTarget.Workspace:vscode.ConfigurationTarget.Global);
    }
    this.scheduleUpdate();
  }

  private async showAccount(connect=true,error?:unknown):Promise<void>{void this.refreshVoice();
    this.showPage('account');
    this.postAccount(error);
    if (connect) {
      const generation=this.backendGeneration;
      try { const service=await this.backend(); await service.models().catch(()=>undefined); await this.account?.refresh(); this.postAccount(); }
      catch (error) { if(generation===this.backendGeneration)this.postAccount(error); }
    }
  }

  private showUsage():void {this.showPage('usage');this.postUsage(true);}
  private postAccount(error?: unknown): void {
    const displayedError=error?friendlyError(error):undefined;
    if(displayedError&&(error instanceof BackendError||displayedError.needsAccount)){this.accountError=displayedError.message;this.accountErrorPath=displayedError.pathProblem;}
    const errorMessage=displayedError?.message??this.accountError;
    const state=maskDisplay({...this.account?.state,busy:this.accountBusy||this.account?.state.busy,program:this.account?.state.program??this.program,...(errorMessage?{error:errorMessage,errorPath:displayedError?.pathProblem??this.accountErrorPath}:{})},this.masker);
    this.tree.refresh();
    const webview=this.webviewOf(this.accountPanel);
    if(webview){
      const config=vscode.workspace.getConfiguration('xedoc');const preferences=readPreferences((key,fallback)=>config.get(key,fallback));
      const models=[...this.service?.availableModels??[]].sort((a,b)=>Number(b.isDefault)-Number(a.isDefault));
      const details=maskDisplay({mcpReloading:this.mcpReloading,home:this.codexHome??'~/.xedoc',configured:this.mcp?.servers.size??0,running:[...this.mcp?.servers.values()??[]].filter(server=>server.status==='connected').length,servers:this.serverSummaries(),usage:this.usagePeriods(),usageZone:this.usageZone,sounds:this.sounds.settings(),soundFiles:this.soundFiles,maxSubAgents:this.selectedMaxSubAgents(),voiceInstalled:this.voiceAvailable,subAgentRestartRequired:this.launchedMaxSubAgents!==undefined&&this.selectedMaxSubAgents()!==this.launchedMaxSubAgents,subAgentCap:this.policy?.resolved.policy.maxSubAgents,analyticsLocked:this.policy?.resolved.locks.analytics,feedbackLocked:this.policy?.resolved.locks.feedback,preferences,models,policy:this.policy.resolved.policy,workspaceOverrides:Object.keys(PREFERENCE_DEFAULTS).filter(key=>config.inspect(key)?.workspaceValue!==undefined)},this.masker);
      if(!this.settingsRendered){webview.html=accountHtml(webview,this.context.extensionUri,state,details,String(this.pageEpoch));this.settingsRendered=true;}
      else void this.post(webview,{type:'settingsContent',html:accountContent(state,details)});
    }
    this.postUsage();
  }

  private postUsage(force=false):void{
    const webview=this.webviewOf(this.usagePanel);if(!webview||this.disposed)return;const html=usagePageContent(this.usagePage());
    if(!this.usageRendered)webview.html=nativePage(webview,this.context.extensionUri,'Usage',`<div id="usageRoot">${html}</div>`,'account',String(this.pageEpoch));
    else if(force||html!==this.usageRendered)void this.post(webview,{type:'usageContent',html});
    this.usageRendered=html;
  }
  private async importMcp(): Promise<void> {
    await this.backend(); if (!this.codexHome) return;
    const source = join(homedir(), '.codex');
    const candidates = await importCandidates(source, this.codexHome);
    if (candidates.length && candidates.every(item => item.exists)) { void vscode.window.showInformationMessage('All source MCP server names are already configured. Existing settings are kept.'); return; }
    if (!candidates.length) { void vscode.window.showInformationMessage('No MCP servers found in ~/.codex/config.toml.'); return; }
    const chosen = await vscode.window.showQuickPick(candidates.filter(item => !item.exists).map(item => ({ label: item.name })), { canPickMany: true, title: 'Import from ~/.codex', placeHolder: 'Server settings may contain tokens and are copied as they are. Existing servers are kept. No login or chats are copied.' });
    if (!chosen?.length) return;
    const count = await importMcp(source, this.codexHome, chosen.map(item => item.label));
    await this.mcp?.reload();
    void vscode.window.showInformationMessage(`Imported ${count} MCP servers into Xedoc. Enter your API key separately in Xedoc Settings.`);
  }

  /** 0.7.5: the MCP servers of Claude Code (this folder, .mcp.json, user) and Claude Desktop, converted to Codex settings;
   *  the user chooses which ones. Servers Codex cannot use (SSE) and names already in Xedoc are not offered. */
  private async importMcpClaude(): Promise<void> {
    await this.backend(); if (!this.codexHome) return;
    const found = await claudeMcpServers(homedir(), vscode.workspace.workspaceFolders?.map(folder => folder.uri.fsPath) ?? []);
    if (!found.length) { void vscode.window.showInformationMessage('No MCP servers found in the Claude Code or Claude Desktop settings.'); return; }
    const existing = await configuredMcpNames(this.codexHome);
    const usable = found.filter(server => server.table && !existing.has(server.name)), skipped = found.filter(server => !server.table);
    const notUsed = skipped.length ? ` Not offered: ${skipped.map(server => `${server.name} (${server.skip})`).join(', ')}.` : '';
    if (!usable.length) { void vscode.window.showInformationMessage(this.masker.mask(`All usable Claude MCP servers are already in Xedoc; existing settings are kept.${notUsed}`)); return; }
    const chosen = await vscode.window.showQuickPick(usable.map(server => ({ label: server.name, description: server.source, detail: this.masker.mask(server.summary) })),
      { canPickMany: true, title: 'Import from Claude', placeHolder: 'Choose servers. Their settings, including keys in them, are copied into Xedoc on this PC.' });
    if (!chosen?.length) return;
    const names = new Set(chosen.map(item => item.label));
    const count = await appendMcpServers(this.codexHome, Object.fromEntries(usable.filter(server => names.has(server.name)).map(server => [server.name, server.table])));
    await this.mcp?.reload();
    void vscode.window.showInformationMessage(this.masker.mask(`Imported ${count} MCP server${count === 1 ? '' : 's'} from Claude into Xedoc.${notUsed}`));
  }

  /** 0.7.5: the Add server form of the MCP page: check the values, append the server to config.toml, reload, then test it. */
  private async addMcpServer(input: unknown, page: { postMessage(message: unknown): Thenable<boolean> | Promise<boolean> }): Promise<void> {
    await this.backend(); if (!this.codexHome) return;
    const result = mcpServerFromForm(input && typeof input === 'object' ? input as McpAddInput : {}, await configuredMcpNames(this.codexHome));
    if (!result.ok) { await page.postMessage({ type: 'mcpAddResult', ok: false, field: result.field, error: result.error }); return; }
    await appendMcpServers(this.codexHome, { [result.name]: result.table });
    await this.mcp?.reload();
    await page.postMessage({ type: 'mcpAddResult', ok: true, name: result.name });
    await page.postMessage({ type: 'pageNotice', message: `Added ${result.name}. Testing it now…`, tone: 'ok' });
    const server = [...this.mcp?.servers.values() ?? []].find(item => item.name === result.name);
    if (server) await this.mcp?.testServer(server.id);
  }

  private async setCodexPath(): Promise<void> {
    const chosen = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: false, openLabel: 'Set Codex path…', title: 'Select the native Codex executable on this host' });
    if (!chosen?.[0]) return;
    await vscode.workspace.getConfiguration('xedoc').update('codexPath', chosen[0].fsPath, vscode.ConfigurationTarget.Global);
    await this.restart();
    this.postAccount();
  }

  private defaults(): ChatSettings {
    const config = vscode.workspace.getConfiguration('xedoc');
    const mode = config.get<Mode>('defaultMode', 'read-only'); const preset = modePreset(mode);
    const choices = newChatSettings({ model: config.get('defaultModel', ''), effort: config.get<string>('defaultReasoningEffort', 'medium') || 'medium', sandbox: preset.sandbox, approvalPolicy: preset.approvalPolicy, reviewer: preset.reviewer }, mode);
    const policy=resolvePolicy({model:choices.model,mode,maxSubAgents:this.selectedMaxSubAgents()},this.policy.resolved.policy);
    if(policy.model===null)throw new Error('No model is allowed by your IT policy.');return {...choices,model:policy.model,...modeSettings(policy.mode)};
  }

  private async backend(reconnecting=false): Promise<ChatService> {
    if(this.restarting&&!reconnecting)await this.restarting;
    if (this.disposed) throw new Error('Xedoc is closed.');
    if (this.service) return this.service;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const generation=this.backendGeneration;
      await this.policy.refresh();
      const configured = vscode.workspace.getConfiguration('xedoc').get('codexPath', '');
      this.program = configured ? { path: configured, source: 'setting' } : undefined;
      this.program = await resolveCodex(configured);
      const path = this.program.path;
      if (this.disposed) throw new Error('Xedoc is closed.');
      const version = await codexVersion(path);
      if (!isTestedCodexVersion(version)) void vscode.window.showWarningMessage(`${UNTESTED_CODEX_WARNING}. Found ${version}; tested: ${TESTED_CODEX_VERSIONS.join(', ')}.`);
      if (this.disposed) throw new Error('Xedoc is closed.');
      const home = xedocHome(vscode.workspace.getConfiguration('xedoc').get('home', ''));
      this.codexHome = home;
      await prepareHome(home);
      this.launchedMaxSubAgents = this.selectedMaxSubAgents(); this.launchedAutoMemory = this.autoMemoryActive();
      const client = new AppServerClient({ executable: path, args: ['app-server', ...PRIVACY_OVERRIDES.flatMap(value => ['-c', value]), ...subAgentArgs(this.launchedMaxSubAgents), ...(this.launchedAutoMemory ? ['-c', 'features.memories=true'] : [])], cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath, env: { ...process.env, CODEX_HOME: home } });
      this.runtime=new ChatRuntime(this.context.globalStorageUri.fsPath,this.usage,()=>30,()=>{this.postAccount();this.checkUsageWarning();},message=>this.report(new Error(message)),async(state,phase)=>{await this.policy.authorize(state,phase);const cap=this.policy.resolved.policy.maxSubAgents;if(phase==='turn'&&cap!==null&&(this.launchedMaxSubAgents===CODEX_DEFAULT_SUB_AGENTS||typeof this.launchedMaxSubAgents==='number'&&this.launchedMaxSubAgents>cap))throw new Error('Restart Codex now to apply the IT sub-agent maximum before sending another turn.');});
      await this.runtime.recoverUsage();
      const service = new ChatService(client, () => this.defaults(),this.runtime);
      service.instructions = xedocInstructions(home);
      this.service = service;
      // 0.8.0: general chats (no project) use a private empty folder.
      service.generalFolder = this.generalFolder(); await mkdir(service.generalFolder, { recursive: true });
      this.titles=new AutoTitles(this.context.globalState,{enabled:()=>vscode.workspace.getConfiguration('xedoc').get('autoTitle',true),models:async()=>{const models=await service.models();const policy=await this.policy.refresh();return models.filter(model=>isModelAllowed(policy.policy,model.model));},rates:()=>({}),authorize:async model=>{const policy=await this.policy.refresh();assertPolicyAllows(policy,{type:'model',model});assertPolicyAllows(policy,{type:'mode',mode:'read-only'});},mask:text=>this.masker.mask(text),helper:(model,effort)=>this.createTitleClient(model,effort),name:id=>(service.threads.get(id)??this.catalog?.archived.get(id))?.name,apply:async(id,title)=>{await client.request('thread/name/set',{threadId:id,name:title});const thread=service.threads.get(id)??this.catalog?.archived.get(id);if(thread)thread.name=title;const state=service.chats.get(id);if(state)state.title=title;},usage:async(event,model)=>{await this.runtime?.externalUsage(TITLES_USAGE_ID,event,model);},changed:()=>this.scheduleUpdate(),failure:()=>this.output.appendLine('Automatic title unavailable; keeping the first-line name.')});
      service.on('firstMessage',(id:string,text:string)=>{void this.titles?.first(id,text);});
      client.on('notification',(event:import('./protocol/ServerNotification').ServerNotification)=>{if(event.method==='thread/name/updated')this.titles?.observeName(event.params.threadId,event.params.threadName??null);});
      service.on('changed', () => this.scheduleUpdate());
      service.on('settingsApplied',(id:string,settings:ChatSettings)=>{void this.acknowledgeChatChoices(id,settings).catch(error=>this.report(error));});
      service.on('queueChanged', () => this.saveQueues());
      service.on('turnFinished', (id: string, turn: Turn) => {
        const files=this.context.globalState.get<Record<string,ChatState['changedFiles']>>('changedFiles',{});files[id]=service.chats.get(id)?.changedFiles;void this.context.globalState.update('changedFiles',files).then(undefined,error=>this.report(error));
        if (turn.status !== 'interrupted') this.notifyChat(id, turn.status === 'completed' ? 'finish' : 'error', turn.status === 'completed' ? 'Finished' : turn.error ? friendlyError(turn.error).message : 'Turn failed');
        // A chat that finished with its tab closed is released (the queue, if any, runs first).
        if (!this.panels.has(id)) setTimeout(() => { void this.releaseChat(id, service).catch(error => { if (!this.disposed) this.report(error); }); }, 1000);
      });
      service.on('approvalNeeded', (id: string) => this.notifyChat(id, 'approval', 'Needs your approval'));
      service.on('turnError', (id: string, error: TurnError) => {
        this.output.appendLine(this.masker.mask(friendlyError(error).detail));
      });
      service.on('notice', (message: string) => void vscode.window.showWarningMessage(this.masker.mask(message)));
      service.on('crash', (error: Error) => {
        this.scheduleUpdate(); this.report(error, undefined, true);
      });
      try { this.codexHome = (await client.start()).codexHome; }
      catch (error) { if (this.service === service) this.service = undefined; service.dispose(); throw error; }
      this.account = new AccountService(client, version, this.program, () => readMaskedLoginStatus(path, home));
      this.catalog = new ChatCatalog(client, service.threads, service.chats);
      this.mcp = new McpService(client);
      this.mcp.on('changed', () => { this.postMcp(); this.postAccount(); });
      this.mcp.on('failure', (error: unknown) => {if(generation===this.backendGeneration)this.report(error);});
      this.mcp.on('oauthCompleted', (result: { name: string; success: boolean; error?: string }) => {
        if (result.success) void vscode.window.showInformationMessage(this.masker.mask(`Signed in to MCP server ${result.name}.`));
        else this.report(result.error ?? 'MCP sign-in failed. Try again.');
      });
      service.on('elicitation', (card: ElicitationCard) => {
        this.notifyChat(card.threadId, 'approval', 'MCP server needs your response');
        if (service.chats.has(card.threadId)) return;
        void this.openCommand(card.threadId).catch(() => this.nativeElicitation(card)).catch(error => this.report(error));
      });
      this.catalog.on('changed', () => { this.updateTreeMessage(); this.scheduleUpdate(); });
      this.catalog.on('refreshNeeded', () => this.debounceRefresh());
      this.catalog.on('deleted', (id: string) => { this.panels.get(id)?.dispose(); service.chats.delete(id); delete this.queuedDrafts[id]; void this.context.workspaceState.update('queuedDrafts', this.queuedDrafts); void this.deleteAttachments(id).catch(error=>this.report(error));this.titles?.forget(id); });
      this.account.on('changed',()=>{this.postAccount();this.scheduleUpdate();});
      client.on('notification', (event: { method: string }) => {
        if (generation===this.backendGeneration&&event.method === 'account/updated') void this.account?.refresh().catch(error => {if(generation===this.backendGeneration)this.postAccount(error);});
      });
      await this.account.refresh();
      this.accountError=undefined;this.accountErrorPath=false;
      return service;
    })().catch((error: unknown) => { throw error instanceof BackendError ? error : new BackendError(error); }).finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  private async refresh(reconnecting=false): Promise<void> {
    const folders = vscode.workspace.workspaceFolders?.map(folder => folder.uri.fsPath);
    await this.backend(reconnecting);const catalog=this.catalog,generation=this.backendGeneration;
    try { await catalog?.refresh(!this.tree.allFolders && folders?.length ? [...folders, this.generalFolder()] : undefined, this.query);if(generation!==this.backendGeneration)return;this.titles?.prime([...this.service?.threads.keys()??[],...this.catalog?.archived.keys()??[]],id=>this.readFirstMessage(id)); this.tree.error = undefined; this.updateTreeMessage(); }catch(error){if(generation===this.backendGeneration)throw error;}
    finally { this.tree.refresh(); }
  }

  private updateTreeMessage(): void { this.tree.refresh(); }
  private debounceRefresh(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => { this.searchTimer = undefined; void this.refresh().catch(error => this.report(error, () => this.refresh())); }, 250);
  }
  private searchChats(): void { void vscode.commands.executeCommand('xedoc.chats.focus').then(() => this.tree.focusSearch()); }
  private selectedIds(node?: unknown, selection?: unknown): string[] {
    const targetId = node && typeof node === 'object' && 'xedocThreadId' in node ? (node as { xedocThreadId: unknown }).xedocThreadId : undefined;
    if (typeof targetId === 'string' && !this.threadNode(targetId)) return [];
    node = this.resolveSidebarNode(node);
    const selected = Array.isArray(selection) ? selection : [...this.tree.selection.map(id => this.threadNode(id)).filter(Boolean)];
    const ids = selected.filter((value): value is Extract<ChatNode, { kind: 'thread' }> => !!value && typeof value === 'object' && 'kind' in value && value.kind === 'thread').map(value => value.thread.id);
    if (node && typeof node === 'object' && 'kind' in node && node.kind === 'thread' && 'thread' in node) {
      const id = (node as Extract<ChatNode, { kind: 'thread' }>).thread.id; if (!ids.includes(id)) return [id];
    }
    if (!ids.length) { const active = [...this.panels.entries()].find(([, panel]) => !!this.webviewOf(panel)&&panel.active); if (active) ids.push(active[0]); }
    return ids;
  }
  private async chatAction(action: string, node?: unknown, selection?: unknown): Promise<void> {
    await this.backend(); const catalog = this.catalog; if (!catalog) return;
    const ids = this.selectedIds(node, selection); if (!ids.length) { void vscode.window.showInformationMessage('Select a chat first.'); return; }
    if (action === 'rename') {
      const id = ids[0]!; const thread = catalog.threads.get(id) ?? catalog.archived.get(id);
      const name = await vscode.window.showInputBox({ title: 'Rename chat', value: this.masker.mask(thread?.name || thread?.preview || ''), validateInput: value => value.trim() ? undefined : 'Enter a name.' });
      if (name !== undefined) {const original=thread?.name||thread?.preview||'';const selected=(name===this.masker.mask(original)?original:name).trim();if(this.titles)await this.titles.rename(id,selected,()=>catalog.rename(id,selected));else await catalog.rename(id,selected);}
    } else if (action === 'pin' || action === 'unpin') {
      const pins = new Set(this.pins); for (const id of ids) { if (action === 'pin') pins.add(id); else pins.delete(id); }
      this.pins = [...pins]; await this.context.globalState.update('pinnedChats', this.pins);
    } else if (action === 'archive' || action === 'unarchive') await catalog.archive(ids, action === 'archive');
    else if (action === 'delete') {
      const choice = await vscode.window.showWarningMessage(ids.length === 1 ? 'Delete this chat for good?' : `Delete these ${ids.length} chats for good?`, { modal: true }, 'Delete');
      if (!choice) return; const result = await catalog.delete(ids);
      await Promise.all(result.deleted.map(id=>this.deleteAttachments(id)));
      // 0.8.0: the deleted text is also removed from Codex's database files (in the background).
      if (result.deleted.length) void cleanDeletedChatData(this.xedocHomePath()).then(outcome => { for (const [file, reason] of outcome.skipped) this.output.appendLine(this.masker.mask(`Delete Chat clean-up skipped ${file}: ${reason}`)); }, error => this.output.appendLine(this.masker.mask(`Delete Chat clean-up failed: ${String(error)}`)));
      this.pins = this.pins.filter(id => !result.deleted.includes(id)); await this.context.globalState.update('pinnedChats', this.pins);
      if (result.blocked.length) {
        // Codex keeps a chat while a fork still uses its history (0.5.5): say it plainly and offer Archive (allowed).
        const title = (id: string): string => this.masker.mask(catalog.threads.get(id)?.name || catalog.archived.get(id)?.name || catalog.threads.get(id)?.preview || catalog.archived.get(id)?.preview || 'this chat');
        const first = result.blocked[0]!; const forks = first.forks.map(title).map(name => `“${name}”`).join(', ');
        const text = result.blocked.length === 1 ? `“${title(first.id)}” was not deleted: ${forks ? `its fork ${forks} still uses` : 'a fork still uses'} its history. Delete the fork first, or archive this chat.` : `${result.blocked.length} chats were not deleted: their forks still use their history. Delete the forks first, or archive these chats.`;
        if (await vscode.window.showWarningMessage(text, 'Archive instead') === 'Archive instead') await catalog.archive(result.blocked.map(item => item.id), true);
      }
    } else if (action === 'fork') {const source=await this.service!.open(ids[0]!);await this.policy.authorize(source,'resume'); const fork = await catalog.fork(ids[0]!); await this.nameFork(ids[0]!,fork.id); await this.openCommand(fork.id); }
    else if (action === 'moveToGroup') {
      const picked = await vscode.window.showQuickPick([{ label: 'Ungrouped', id: null as string | null }, ...[...catalog.sections.values()].map(section => ({ label: this.masker.mask(section.name), id: section.id as string | null }))], { placeHolder: 'Move selected chats to group' });
      if (picked) await catalog.move(ids, picked.id);
    }
    this.scheduleUpdate(); await this.refresh();
  }
  private async groupAction(action: string, node?: unknown): Promise<void> {
    await this.backend(); const catalog = this.catalog; if (!catalog) return;
    node = this.resolveSidebarNode(node);
    if (action === 'newGroup') {
      const name = await vscode.window.showInputBox({ title: 'New group', validateInput: groupNameError });
      if (name !== undefined) {
        validateGroupName(name); await catalog.createSection(name.trim());
      }
    } else {
      const section = node && typeof node === 'object' && 'kind' in node && node.kind === 'section' ? (node as Extract<ChatNode, { kind: 'section' }>).section : (await vscode.window.showQuickPick([...catalog.sections.values()].map(section => ({ label: this.masker.mask(section.name), section })), { placeHolder: 'Choose group' }))?.section;
      if (!section) return;
      if (action === 'renameGroup') {
        const name = await vscode.window.showInputBox({ title: 'Rename group', value: this.masker.mask(section.name), validateInput: groupNameError });
        if (name !== undefined) await catalog.updateSection(section.id,(name===this.masker.mask(section.name)?section.name:name).trim());
      } else if (action === 'groupAppearance') {
        const color = await vscode.window.showQuickPick([{ label: 'Terracotta', value: '#D97757' }, { label: 'Blue', value: '#477EB8' }, { label: 'Green', value: '#5E8C61' }, { label: 'Purple', value: '#A76CB5' }, { label: 'Red', value: '#C75C5C' }, { label: 'Gold', value: '#B08B35' }], { placeHolder: 'Group colour' });
        if (!color) return;
        const icon = await vscode.window.showQuickPick(['folder', 'book', 'code', 'beaker', 'briefcase', 'symbol-misc'], { placeHolder: 'Group icon' });
        if (icon) await catalog.updateSection(section.id, section.name, { color: color.value, icon });
      } else if (action === 'deleteGroup') {
        const choice = await vscode.window.showWarningMessage(this.masker.mask(`Delete group “${section.name}”? Its chats move to Ungrouped and are kept.`), { modal: true }, 'Delete group');
        if (choice) await catalog.deleteSection(section.id);
      }
    }
    await this.refresh();
  }

  private generalFolder(): string { return join(this.context.globalStorageUri.fsPath, 'general-chat'); }
  private async newChat(general = false): Promise<void> {
    await this.backend();
    const folders = vscode.workspace.workspaceFolders ?? [];
    let cwd: string | undefined;
    if (general) cwd = this.generalFolder();
    else if (folders.length === 1) cwd = folders[0]?.uri.fsPath;
    else if (folders.length > 1) cwd = (await vscode.window.showWorkspaceFolderPick({ placeHolder: 'Working folder for the new chat' }))?.uri.fsPath;
    else {
      // 0.8.0: without an open folder, a general chat is offered first.
      const pick = await vscode.window.showQuickPick([{ label: '$(comment-discussion) Quick chat', detail: 'No folder: everyday questions; Codex cannot read or change files', general: true }, { label: '$(folder) Choose a folder…', detail: 'A chat that works in a project folder', general: false }], { title: 'New chat' });
      if (!pick) return;
      cwd = pick.general ? this.generalFolder() : (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Use working folder' }))?.[0]?.fsPath;
    }
    if (!cwd) return;
    const isGeneral = cwd === this.generalFolder(); if (isGeneral) await mkdir(cwd, { recursive: true });
    const mode = isGeneral ? 'read-only' : (await this.policy.refresh({mode:vscode.workspace.getConfiguration('xedoc').get<Mode>('defaultMode', 'read-only')})).mode;
    if (mode === 'full-access' && !await this.confirmFullAccess()) return;
    const stepsView = vscode.workspace.getConfiguration('xedoc').get<StepsView>('stepsView', 'brief');
    const state = await (await this.backend()).newChat(cwd, mode);
    const emptyTipIndex=this.context.globalState.get<number>('nextEmptyTip',0);
    this.chatPreferences[state.id]={stepsView,emptyTipIndex};
    await this.context.globalState.update('nextEmptyTip',emptyTipIndex+1);
    await this.context.globalState.update('chatPreferences', this.chatPreferences);
    this.showPanel(state);
  }

  private async openCommand(id?: string): Promise<void> {
    if (id && this.revealPanel(this.panels.get(id))) return;
    const service = await this.backend();
    if (!id) {
      if (!service.threads.size) await service.list();
      const picked = await vscode.window.showQuickPick([...service.threads.values()].filter(thread=>this.catalog?.isUsed(thread)).sort((a, b) => b.updatedAt - a.updatedAt).map(thread => ({ label: this.masker.mask(thread.name || shortenTitle(thread.preview)), description: this.masker.mask(thread.cwd), id: thread.id })), { placeHolder: 'Open chat' });
      id = picked?.id;
    }
    if (id) {const state=await service.open(id);this.restoreChatChoices(state);this.showPanel(state);}
  }

  private async restorePanel(panel: vscode.WebviewPanel, saved: unknown): Promise<void> {
    const id = saved && typeof saved === 'object' && 'threadId' in saved ? saved.threadId : undefined;
    if (typeof id !== 'string' || !id || id.length > 200 || !/^[\w-]+$/.test(id)) {
      panel.dispose(); void vscode.window.showWarningMessage('This saved chat could not be restored. Open it again from Chats.'); return;
    }
    this.setPanelIcon(panel);
    const webview=this.capturePanel(panel);this.restoringPanels.set(id, panel);
    panel.onDidDispose(() => {this.forgetPanel(panel,webview);});
    try {
      const service=await this.backend(),state=await service.open(id);
      if (this.disposed || this.restoringPanels.get(id) !== panel || this.closedWebviews.has(webview)) { if(!this.closedWebviews.has(webview))panel.dispose();await this.discardUnusedChat(id,service);return; }
      this.restoreChatChoices(state); this.showPanel(state, panel);
    } catch (error) {
      if (this.restoringPanels.get(id) === panel && !this.closedWebviews.has(webview)) { panel.dispose(); this.report(error); }
    } finally { if (this.restoringPanels.get(id) === panel) this.restoringPanels.delete(id); }
  }

  private setPanelIcon(panel:vscode.WebviewPanel):void {
    panel.iconPath={light:vscode.Uri.joinPath(this.context.extensionUri,'media','xedoc-tab-light.svg'),dark:vscode.Uri.joinPath(this.context.extensionUri,'media','xedoc-tab-dark.svg')};
  }

  private showPanel(state: ChatState, restored?: vscode.WebviewPanel): void {
    this.restoreQueue(state);
    if(!this.chatPreferences[state.id]?.stepsView){this.chatPreferences[state.id]={...this.chatPreferences[state.id],stepsView:vscode.workspace.getConfiguration('xedoc').get<StepsView>('stepsView','brief')};void this.context.globalState.update('chatPreferences',this.chatPreferences);}
    const existing = this.panels.get(state.id);
    if (!restored && this.revealPanel(existing)) { void this.post(this.webviewOf(existing), { type: 'focusComposer' }); return; }
    // 0.7.1: a chat the user opened (New chat, chat list, fork) gets the focus once its page is ready, so the cursor waits in
    // the message box. Tabs restored after a VS Code restart never take the focus.
    if (!restored) this.focusOnReady.set(state.id, Date.now());
    const panel = restored ?? vscode.window.createWebviewPanel('xedoc.chat', (state.quick ? '⚡️ ' : '') + state.title, vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist'), vscode.Uri.joinPath(this.context.extensionUri, 'media'), vscode.Uri.file(this.attachmentStorage().directory(state.id))],
    });
    const webview=this.capturePanel(panel);
    this.setPanelIcon(panel);
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri,'dist'),vscode.Uri.joinPath(this.context.extensionUri,'media'),vscode.Uri.file(this.attachmentStorage().directory(state.id))] };
    this.panels.set(state.id, panel);
    this.bindPanel(panel,()=>this.panels.get(state.id)===panel,async(message:unknown)=>{
      try { await this.message(state.id,panel,message); }
      catch(error){void this.post(webview,{type:'actionError',uploadId:message&&typeof message==='object'&&'uploadId' in message?message.uploadId:undefined});throw error;}
    });
    webview.html = chatHtml(webview, this.context.extensionUri);
    panel.onDidChangeViewState(() => { if(this.panels.get(state.id)!==panel)return;this.postState(state.id); this.scheduleUpdate(); if (panel.active) {  void this.postPickerOptions(state.id).catch(error=>{if(this.panels.get(state.id)===panel)this.report(error);}); void this.refreshMcp({auto:true}).catch(error => {if(this.panels.get(state.id)===panel)this.report(error);}); } });
    if(existing&&existing!==panel)existing.dispose();
    void this.refreshMcp({auto:true}).catch(error => this.report(error));
    this.postState(state.id);
  }

  private attachmentBytes(): number { return attachmentLimit(10); }
  private attachmentStorage(): AttachmentStore { return new AttachmentStore(this.codexHome??xedocHome(vscode.workspace.getConfiguration('xedoc').get('home','')),()=>this.attachmentBytes()); }
  private saveAttachmentDrafts(): Thenable<void> { return this.context.workspaceState.update('attachmentDrafts',this.attachmentDrafts); }
  private async acceptAttachment(id: string, attachment: Attachment): Promise<void> {
    const draft=this.attachmentDrafts[id]??[]; if(draft.length>=20) throw new Error('A message can include up to 20 files or mentions.');
    this.attachmentDrafts[id]=[...draft,attachment]; await this.saveAttachmentDrafts();this.postState(id);
  }
  private async deleteAttachments(id: string): Promise<void> {
    delete this.attachmentDrafts[id];delete this.queuedInputDrafts[id];
    await Promise.all([this.saveAttachmentDrafts(),this.context.workspaceState.update('queuedInputDrafts',this.queuedInputDrafts),this.attachmentStorage().removeThread(id)]);
  }
  private async addContext(id: string, action: string): Promise<void> {
    const state=await (await this.backend()).open(id);
    if(action==='attachImage'||action==='attachFile') {
      const files=await vscode.window.showOpenDialog({canSelectFiles:true,canSelectFolders:false,canSelectMany:true,defaultUri:vscode.Uri.file(state.cwd),title:action==='attachImage'?'Attach image':'Attach file',...(action==='attachImage'?{filters:{Images:['png','jpg','jpeg','gif','webp']}}:{})});
      for(const file of files??[]) await this.acceptAttachment(id,await this.attachmentStorage().copy(id,file.fsPath,action==='attachImage'));
      return;
    }
    let path:string|undefined;let kind:Attachment['kind']='mention';let startLine:number|undefined;let endLine:number|undefined;
    if(action==='mentionFile') {
      path=await this.pickWorkspaceFile();
    } else if(action==='mentionFolder') {
      const chosen=(await vscode.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,defaultUri:vscode.Uri.file(state.cwd),title:'Mention a workspace folder'}))?.[0];
      path=chosen?.fsPath;kind='folder';
      if(path&&!(vscode.workspace.workspaceFolders??[]).some(folder=>{const part=relative(folder.uri.fsPath,path!);return !isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+sep);})) throw new Error('Choose a folder inside this workspace.');
    } else if(action==='currentFile'||action==='selection') {
      const editor=this.lastEditor;
      if(!editor||!isAbsolute(editor.document.uri.fsPath)||editor.document.isUntitled) throw new Error('Open a saved file in the editor first.');
      path=editor.document.uri.fsPath;
      if(action==='selection') {
        if(editor.selection.isEmpty) throw new Error('Select some lines in the editor first.');
        if(editor.document.isDirty) throw new Error('Save this file first so Codex can read the selected lines from disk.');
        kind='selection';startLine=editor.selection.start.line+1;
        endLine=editor.selection.end.character===0&&editor.selection.end.line>editor.selection.start.line?editor.selection.end.line:editor.selection.end.line+1;
      }
    } else throw new Error('This add option is unavailable.');
    if(path) await this.acceptAttachment(id,{id:randomUUID(),kind,name:vscode.workspace.asRelativePath(path)||basename(path),path,...(startLine?{startLine,endLine}:{})});
  }
  /** P7: the @ picker searches the whole workspace while the user types (at most 200 results, older searches are cancelled). */
  private pickWorkspaceFile(): Promise<string|undefined> {
    const pick=vscode.window.createQuickPick<vscode.QuickPickItem&{path:string}>();
    pick.title='Mention a workspace file';pick.placeholder='Type part of a file name or path';pick.matchOnDescription=true;
    let source:vscode.CancellationTokenSource|undefined;let timer:ReturnType<typeof setTimeout>|undefined;
    const stop=():void=>{source?.cancel();source?.dispose();source=undefined;};
    const search=async(value:string):Promise<void>=>{stop();const current=source=new vscode.CancellationTokenSource();pick.busy=true;
      try{const files=await vscode.workspace.findFiles(mentionGlob(value),MENTION_EXCLUDE,MENTION_RESULTS,current.token);
        if(source===current)pick.items=files.map(uri=>({label:this.masker.mask(vscode.workspace.asRelativePath(uri)),path:uri.fsPath}));}
      catch(error){if(source===current)this.report(error);}
      finally{if(source===current)pick.busy=false;}};
    return new Promise(resolve=>{
      let done=false;const finish=(path:string|undefined):void=>{if(done)return;done=true;if(timer)clearTimeout(timer);stop();pick.dispose();resolve(path);};
      pick.onDidChangeValue(value=>{if(timer)clearTimeout(timer);timer=setTimeout(()=>void search(value),MENTION_DELAY_MS);});
      pick.onDidAccept(()=>finish(pick.selectedItems[0]?.path));
      pick.onDidHide(()=>finish(undefined));
      pick.show();void search('');
    });
  }
  private async slashCommand(id: string, name: string): Promise<void> {
    const command=chatCommand(name);if(!command) throw new Error('Unknown command. Use /help to see the available commands.');
    if(name==='mcp'){await this.showMcp();return;}
    if(name==='new'){await this.newChat();return;}
    if(name==='help'){void this.post(this.webviewOf(this.panels.get(id)),{type:'openPopup',popup:'commands'});return;}
    if(name==='memory'){await this.memoryCommand(id);return;}
    if(name==='hooks'){await this.hooksCommand(id);return;}
    if(name==='export'){await this.exportChat(id);return;}
    if(name==='plan'){await this.setPlan(id);return;}
    const service=await this.backend();const state=await service.open(id);
    const disabled=commandDisabled(name,state.running||state.starting||state.disconnected);if(disabled) throw new Error(disabled);
    if('model' in command&&!this.account?.state.signedIn){await this.accountMessage({type:'login'});return;}
    if(name==='compact'||name==='review') {if(state.settings.sandbox==='danger-full-access'&&!await this.confirmFullAccess())return;await service.operation(id,name);return;}
    if(name==='diff') {await this.showGitChanges(state.cwd);return;}
    if(name==='init') {if(state.settings.sandbox==='danger-full-access'&&!await this.confirmFullAccess())return;await service.send(id,INIT_PROMPT);return;}
    if(name==='cls') {await this.updateChatPreferences(id,'clearScreen');return;}
    if(name==='brief'||name==='detailed') {await this.updateChatPreferences(id,'stepsView',name);return;}
    const card=name==='status'?{title:'Chat status',lines:[`Model: ${state.settings.model}`,`Effort: ${state.settings.effort}`,`Mode: ${describeMode(state.settings,state.sandboxPolicy.type==='externalSandbox').label}`,contextInfo(state).tooltip,`Account: ${this.account?.state.signedIn?'Signed in with API key':'Not signed in'}`]}:{title:'Commands',lines:CHAT_COMMANDS.map(item=>`/${item.id} — ${item.description}${'disabled' in item?' (coming later)':''}`)};
    void this.post(this.webviewOf(this.panels.get(id)),maskDisplay({type:'infoCard',...card,usage:name==='status'},this.masker));
  }
  private xedocHomePath(): string { return this.codexHome ?? xedocHome(vscode.workspace.getConfiguration('xedoc').get('home', '')); }
  private async openFile(path: string): Promise<void> { await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(path))); }
  /** 0.7.1 /memory: open the rules for all projects or for this project; turn automatic memory on or off. */
  private async memoryCommand(id: string): Promise<void> {
    const state = await (await this.backend()).open(id); const home = this.xedocHomePath();
    const notes = memoryNotesFile(home); const auto = this.autoMemory();
    type Item = vscode.QuickPickItem & { action: 'global' | 'project' | 'notes' | 'toggle' };
    const items: Item[] = [
      { label: '$(globe) Memory for all projects', description: this.masker.mask(memoryFile('global', home, state.cwd)), detail: 'Your personal rules, for example how Codex should answer', action: 'global' },
      { label: '$(folder) Memory for this project', description: this.masker.mask(memoryFile('project', home, state.cwd)), detail: 'Rules and facts for this project', action: 'project' },
      ...(notes ? [{ label: '$(sparkle) Automatic memory notes', description: this.masker.mask(notes), detail: 'What Codex learned from your chats by itself', action: 'notes' as const }] : []),
      { label: auto ? '$(circle-slash) Turn automatic memory off' : '$(sparkle) Turn automatic memory on', detail: auto ? 'Codex stops reading your chats in the background' : 'Codex reads your recent chats in the background, keeps notes and gives new chats a short summary (extra model requests, not counted in Usage)', action: 'toggle' },
    ];
    const picked = await vscode.window.showQuickPick(items, { title: 'Memory', placeHolder: 'Codex reads these rules at the start of every new chat. Tip: start a message with # to add a rule.' });
    if (!picked) return;
    if (picked.action === 'toggle') { const config = vscode.workspace.getConfiguration('xedoc'), info = config.inspect<boolean>('autoMemory'); await config.update('autoMemory', !auto, info?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder : info?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global); return; }
    if (picked.action === 'project' && !existsSync(state.cwd)) throw new Error('The folder of this chat no longer exists.');
    const path = picked.action === 'notes' && notes ? notes : memoryFile(picked.action === 'notes' ? 'global' : picked.action, home, state.cwd);
    if (picked.action !== 'notes') await ensureMemoryFile(path, picked.action);
    await this.openFile(path);
  }
  /** 0.7.1 "# text" in the message box: save one rule for all projects or for this project, without a model request. */
  private async rememberCommand(id: string, text: string, webview: vscode.Webview): Promise<void> {
    const state = await (await this.backend()).open(id); const home = this.xedocHomePath();
    type Item = vscode.QuickPickItem & { scope: MemoryScope };
    const picked = await vscode.window.showQuickPick<Item>([
      { label: '$(globe) Memory for all projects', description: this.masker.mask(memoryFile('global', home, state.cwd)), detail: 'For you, in every project (for example how Codex should answer)', scope: 'global' },
      { label: '$(folder) Memory for this project', description: this.masker.mask(memoryFile('project', home, state.cwd)), detail: 'Only for chats in this project', scope: 'project' },
    ], { title: 'Save to memory', placeHolder: this.masker.mask(`“${text}”: where should Xedoc save this rule?`) });
    if (!picked) { void this.post(webview, { type: 'actionError' }); return; }
    if (picked.scope === 'project' && !existsSync(state.cwd)) throw new Error('The folder of this chat no longer exists.');
    const file = memoryFile(picked.scope, home, state.cwd); await remember(file, text, picked.scope);
    void this.post(webview, { type: 'remembered' });
    void this.post(webview, maskDisplay({ type: 'infoCard', title: 'Saved to memory', lines: [`“${text}”`, `${picked.scope === 'global' ? 'For all projects' : 'For this project'}: ${file}`, 'New chats use it. Type /memory to see or change your rules.'] }, this.masker));
  }
  /** 0.7.1 /hooks: see the hooks, trust the ones that wait, open the hooks files. */
  private async hooksCommand(id: string): Promise<void> {
    const service = await this.backend(); const state = await service.open(id); const home = this.xedocHomePath();
    const { hooks, errors } = await service.hooks(state.cwd); const waiting = hooks.filter(hook => hook.trustStatus === 'untrusted' || hook.trustStatus === 'modified');
    const userFile = join(home, 'hooks.json'), projectFile = join(state.cwd, '.codex', 'hooks.json');
    // QuickPick shows "$(name)" as an icon: write it as text, so a command looks exactly like what runs.
    const plain = (text: string): string => this.masker.mask(text).replace(/\$\(/g, '\\$(');
    type Item = vscode.QuickPickItem & { action: 'review' | 'user' | 'project' | 'error'; file?: string };
    const items: Item[] = [
      ...(waiting.length ? [{ label: `$(shield) Review ${waiting.length} ${waiting.length === 1 ? 'hook that waits' : 'hooks that wait'} for your approval`, detail: 'Codex runs a hook only after you trust it', action: 'review' as const }] : []),
      ...errors.map(error => ({ label: '$(warning) A hooks file has an error', description: plain(error.path), detail: plain(error.message), action: 'error' as const, file: error.path })),
      { label: '$(file) Open my hooks file (all projects)', description: plain(userFile), action: 'user' },
      { label: '$(folder) Open the project hooks file', description: plain(projectFile), action: 'project' },
    ];
    const summary = hooks.length ? `${hooks.length} ${hooks.length === 1 ? 'hook' : 'hooks'}: ${hooks.length - waiting.length} trusted, ${waiting.length} waiting for approval` : 'No hooks yet. Hooks are small scripts that Codex runs by itself, for example after every answer.';
    const picked = await vscode.window.showQuickPick(items, { title: 'Hooks', placeHolder: summary }); if (!picked) return;
    if (picked.action === 'error') { await this.openFile(picked.file!); return; }
    if (picked.action === 'user' || picked.action === 'project') {
      if (picked.action === 'project' && !existsSync(state.cwd)) throw new Error('The folder of this chat no longer exists.');
      const path = picked.action === 'user' ? userFile : projectFile; await ensureHooksFile(path); await this.openFile(path); return;
    }
    type Hook = (typeof waiting)[number]; type Choice = vscode.QuickPickItem & { hooks: Hook[] };
    const describe = (hook: Hook): string => hook.handlerType === 'command' ? hook.command : hook.handlerType === 'mcpTool' ? `MCP tool ${hook.server} / ${hook.tool}` : hook.handlerType;
    const choice = await vscode.window.showQuickPick<Choice>([
      ...(waiting.length > 1 ? [{ label: `$(check-all) Trust all ${waiting.length} hooks`, hooks: waiting }] : []),
      ...waiting.map(hook => ({ label: `$(check) Trust: ${HOOK_EVENTS[hook.eventName] ?? hook.eventName}`, description: plain(`${hook.source} · ${hook.sourcePath}`), detail: plain(`${hook.trustStatus === 'modified' ? 'Changed since you trusted it. ' : ''}Runs: ${describe(hook)}`), hooks: [hook] })),
    ], { title: 'Trust hooks', placeHolder: 'Only trust scripts you know. A trusted hook runs by itself from the next message.' });
    if (!choice) return;
    // The full commands, uncut, before anything runs: a project hooks file can come from someone else's repository.
    const detail = choice.hooks.map(hook => `${HOOK_EVENTS[hook.eventName] ?? hook.eventName} (${hook.source === 'project' ? 'project file' : hook.source}: ${hook.sourcePath})\n${describe(hook)}`).join('\n\n');
    const confirmed = await vscode.window.showWarningMessage(`Trust ${choice.hooks.length === 1 ? 'this hook' : `these ${choice.hooks.length} hooks`}? Codex will run ${choice.hooks.length === 1 ? 'it' : 'them'} by itself, without asking.`, { modal: true, detail: this.masker.mask(detail) }, 'Trust');
    if (confirmed !== 'Trust') return;
    await service.trustHooks(choice.hooks); this.hooksNoticeShown.add(id);
    void this.post(this.webviewOf(this.panels.get(id)), maskDisplay({ type: 'infoCard', title: 'Hooks trusted', lines: [`${choice.hooks.length} ${choice.hooks.length === 1 ? 'hook runs' : 'hooks run'} from the next message.`, 'A hook that changes waits for your approval again.'] }, this.masker));
  }
  private skillCache = new Map<string, { id: string; name: string; description: string; scope: string }[]>();
  private async refreshSkills(id: string, cwd: string): Promise<void> {
    const service = this.service; if (!service) return;
    const skills = (await service.skills(cwd).catch(() => [])).map(skill => ({ id: skillId(skill), name: skill.name, description: this.masker.mask(skill.interface?.shortDescription ?? skill.shortDescription ?? skill.description), scope: skill.scope }));
    const before = JSON.stringify(this.skillCache.get(cwd) ?? null); this.skillCache.set(cwd, skills);
    if (JSON.stringify(skills) !== before) void this.post(this.webviewOf(this.panels.get(id)), { type: 'skills', skills });
  }
  /** Once per chat tab: tell the user when hooks wait for approval (Codex does not run them until then). */
  private async hooksNotice(id: string): Promise<void> {
    if (this.hooksNoticeShown.has(id)) return;
    const service = this.service; const state = service?.chats.get(id); if (!service || !state) return;
    const { hooks } = await service.hooks(state.cwd); this.hooksNoticeShown.add(id);
    const waiting = hooks.filter(hook => hook.trustStatus === 'untrusted' || hook.trustStatus === 'modified');
    if (waiting.length) void this.post(this.webviewOf(this.panels.get(id)), { type: 'infoCard', title: 'Hooks wait for your approval', lines: [`${waiting.length} ${waiting.length === 1 ? 'hook does' : 'hooks do'} not run until you trust ${waiting.length === 1 ? 'it' : 'them'}.`, 'Type /hooks to review.'] });
  }
  private async showGitChanges(cwd: string): Promise<void> {
    type Repo={state:{workingTreeChanges:{uri:vscode.Uri}[];indexChanges:{uri:vscode.Uri}[];mergeChanges:{uri:vscode.Uri}[]}};
    const extension=vscode.extensions.getExtension<{getAPI(version:1):{repositories:Repo[]}}>('vscode.git');
    if(!extension) throw new Error('Enable VS Code’s built-in Git extension to view changes.');
    const api=(await extension.activate()).getAPI(1);const files=new Map<string,vscode.Uri>();
    for(const repo of api.repositories) for(const change of [...repo.state.workingTreeChanges,...repo.state.indexChanges,...repo.state.mergeChanges]) {
      const part=relative(cwd,change.uri.fsPath);if(!isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+sep))files.set(change.uri.fsPath,change.uri);
    }
    await vscode.commands.executeCommand('workbench.view.scm');
    if(!files.size){void vscode.window.showInformationMessage('No uncommitted Git changes in this working folder.');return;}
    const picked=await vscode.window.showQuickPick([...files.values()].map(uri=>({label:this.masker.mask(relative(cwd,uri.fsPath)),uri})),{title:'Git changes in this chat’s working folder'});
    if(picked)await vscode.commands.executeCommand('git.openChange',picked.uri);
  }

  private async createTitleClient(model:Model,effort:string):Promise<{client:AppServerClient;cwd:string;cleanup:()=>Promise<void>}>{
    if(!this.program||!isTestedCodexVersion(this.account?.state.version??''))throw new Error('Title helper requires a tested Codex CLI.');
    const policy=await this.policy.refresh();assertPolicyAllows(policy,{type:'model',model:model.model});assertPolicyAllows(policy,{type:'mode',mode:'read-only'});
    const config=(await this.service!.client.request('config/read',{includeLayers:false})).config;
    const servers=config.mcp_servers;const names=servers&&typeof servers==='object'&&!Array.isArray(servers)?Object.keys(servers):[];
    const root=join(this.context.globalStorageUri.fsPath,'titles');await privateDirectory(root);const folder=await mkdtemp(join(root,'job-'));const cwd=join(folder,'work');await privateDirectory(cwd);const catalog=join(folder,'catalog.json');await atomicJson(catalog,titleCatalog(model,effort));
    const client=new AppServerClient({executable:this.program.path,args:['app-server',...PRIVACY_OVERRIDES.flatMap(value=>['-c',value]),...titleClientArgs(catalog,names)],cwd,env:{...process.env,CODEX_HOME:this.codexHome},timeoutMs:10000});
    try{
      const effective=(await client.request('config/read',{includeLayers:false})).config;const flags=effective.features as Record<string,boolean|{enabled?:boolean}>;
      for(const name of TITLE_DISABLED_FEATURES){const value=flags[name];if(value!==false&&!(typeof value==='object'&&value?.enabled===false))throw new Error('The title helper could not disable its tool capabilities.');}
      const disabled=effective.mcp_servers as Record<string,{enabled?:boolean}>|undefined;
      const inventory=await client.request('mcpServerStatus/list',{detail:'full'});
      if(inventory.data.some(server=>disabled?.[server.name]?.enabled!==false||server.runtimeStatus!==null||Object.keys(server.tools).length||server.resources.length))throw new Error('The title helper must not expose or start MCP servers.');
      return {client,cwd,cleanup:()=>rm(folder,{recursive:true,force:true})};
    }catch(error){await client.shutdown();await rm(folder,{recursive:true,force:true});throw error;}
  }
  private async readFirstMessage(id:string):Promise<string|undefined>{
    const cached=this.service?.chats.get(id);if(cached?.rows.some(row=>row.kind==='user'))return cached.firstMessage||cached.rows.find(row=>row.kind==='user')?.text;
    const client=this.service?.client;if(!client)return;let cursor:string|null=null;
    do{const page:Responses['thread/turns/list']=await client.request('thread/turns/list',{threadId:id,cursor,limit:1,sortDirection:'asc',itemsView:'full'});
      for(const turn of page.data){const user=turn.items.find(item=>item.type==='userMessage');if(user?.type==='userMessage')return firstMessageText(user.content);
        if(turn.itemsView!=='full'){let itemCursor:string|null=null;do{const items:Responses['thread/items/list']=await client.request('thread/items/list',{threadId:id,turnId:turn.id,cursor:itemCursor,limit:100,sortDirection:'asc'});const user=items.data.find(entry=>entry.item.type==='userMessage')?.item;if(user?.type==='userMessage')return firstMessageText(user.content);itemCursor=items.nextCursor;}while(itemCursor);}
      }cursor=page.nextCursor;
    }while(cursor);
  }

  private async post(webview:Pick<vscode.Webview,'postMessage'>|undefined,value:unknown):Promise<boolean>{
    if(!webview||this.disposed||this.closedWebviews?.has(webview))return false;
    try{return await webview.postMessage(value);}catch{return false;}
  }
  private async copyMessage(message:{type?:unknown;requestId?:unknown;text?:unknown},webview:Pick<vscode.Webview,'postMessage'>):Promise<boolean>{
    if(message.type!=='copy'||typeof message.text!=='string'||typeof message.requestId!=='string')return false;
    let ok=false;try{await vscode.env.clipboard.writeText(this.masker.mask(message.text));ok=true;}catch{/* Feedback stays local to the clicked button; clipboard contents are never logged. */}
    void this.post(webview,{type:'copyResult',requestId:message.requestId,ok});return true;
  }

  private async message(id: string, panel: vscode.WebviewPanel, value: unknown): Promise<void> {
    const webview=this.webviewOf(panel);if(!webview||!value||typeof value!=='object')return;
    const message = value as Record<string, unknown>;
    if(message.type==='login')return void await this.accountMessage({type:'login'},webview);
    if (message.type === 'soundError') return;
    if(message.type==='usage'){this.showUsage();return;}
    if(await this.copyMessage(message,webview))return;
    if(this.webviewOf(panel)!==webview)return;
    if (message.type === 'ready') { this.resyncChat(id); this.postState(id); void this.refreshVoice(webview); const openedAt = this.focusOnReady.get(id); if (openedAt !== undefined) { this.focusOnReady.delete(id); if (panel.active && this.sidebarInteractionAt <= openedAt) { try { panel.reveal(panel.viewColumn, false); void this.post(webview, { type: 'focusComposer' }); } catch { /* closed meanwhile */ } } } await this.postPickerOptions(id); void this.hooksNotice(id).catch(() => undefined); const prefill=this.pendingPrefill.get(id);if(prefill!==undefined){this.pendingPrefill.delete(id);void this.post(webview,{type:'prefill',text:prefill});} return; }
    if (message.type === 'pickerOptions') { await this.postPickerOptions(id); return; }
    if (message.type === 'voiceStart') { await this.voiceStart(id, webview); return; }
    if (message.type === 'voiceStop') { await this.voiceStop(id, webview); return; }
    if (message.type === 'voiceCancel') { await this.voiceCancel(id, webview); return; }
    if (message.type === 'remember' && typeof message.text === 'string' && message.text.trim()) { await this.rememberCommand(id, message.text.trim(), webview); return; }
    if (message.type === 'addSkill' && typeof message.id === 'string') { const service = await this.backend(); const state = await service.open(id); const skill = (await service.skills(state.cwd)).find(item => skillId(item) === message.id); if (!skill) throw new Error('This skill is no longer available. Open the / menu again.'); await this.acceptAttachment(id, { id: randomUUID(), kind: 'skill', name: skill.name, path: skill.path }); void this.post(webview, { type: 'attachmentStored', uploadId: message.uploadId }); return; }
    if (message.type === 'chatFocus' && typeof message.focused === 'boolean') { await vscode.commands.executeCommand('setContext', 'xedoc.chatFocus', message.focused && panel.active); return; }
    // 0.8.0: a long task (a minute or more) ended: a short note, also when the chat is not in view.
    if (message.type === 'taskFinished' && typeof message.name === 'string') { void vscode.window.showInformationMessage(this.masker.mask(`Task ${message.failed === true ? 'failed' : 'finished'}: ${message.name.slice(0, 120)}`)); return; }
    // 0.8.0: × in the tasks list stops one background command.
    if (message.type === 'stopTask' && typeof message.processId === 'string') { await (await this.backend()).stopTerminal(id, message.processId); return; }
    if (message.type === 'selectStepsView' && (message.view === 'brief' || message.view === 'detailed')) { await this.updateChatPreferences(id, 'stepsView', message.view); return; }
    if (message.type === 'stepsView' || message.type === 'clearScreen' || message.type === 'showHistory') { await this.updateChatPreferences(id, message.type); return; }
    if (message.type === 'restart' || message.type === 'retry') { await this.restart(); return; }
    if (message.type === 'setPath') { await this.setCodexPath(); return; }
    if(message.type==='addContext'&&typeof message.action==='string'){await this.addContext(id,message.action);void this.post(webview,{type:'attachmentStored',uploadId:message.uploadId});return;}
    if(message.type==='uploadAttachment'&&typeof message.name==='string'&&typeof message.base64==='string') {
      if(typeof message.mime==='string'&&message.mime.startsWith('audio/'))throw new Error('Audio attachments are not supported.');
      if(message.base64.length>Math.ceil(this.attachmentBytes()/3)*4+4||!/^[A-Za-z0-9+/]*={0,2}$/.test(message.base64))throw new Error('This attachment is too large or is not a valid file.');
      await this.acceptAttachment(id,await this.attachmentStorage().add(id,message.name,Buffer.from(message.base64,'base64'),message.imageOnly===true));void this.post(webview,{type:'attachmentStored',uploadId:message.uploadId});return;
    }
    if(message.type==='removeAttachment'&&typeof message.id==='string'){this.attachmentDrafts[id]=(this.attachmentDrafts[id]??[]).filter(item=>item.id!==message.id);await this.saveAttachmentDrafts();this.postState(id);return;}
    if(message.type==='slashCommand'&&typeof message.command==='string'){await this.slashCommand(id,message.command);return;}
    const service = await this.backend();
    if(message.type==='doPlan'){const state=await service.open(id);const mode=state.plan?.previousMode;if(mode)assertPolicyAllows(await this.policy.refresh(),{type:'mode',mode});if(mode==='full-access'&&!await this.confirmFullAccess())return;await service.doPlan(id);return;}
    if(message.type==='prepareEdit'&&typeof message.turnId==='string'&&['edit','rewind','fork'].includes(String(message.kind))){await this.prepareEdit(id,message.turnId,message.kind as 'edit'|'rewind'|'fork',typeof message.rowId==='string'?message.rowId:undefined);return;}
    // 0.5.4: Fork is one click: a new chat with the conversation up to this message opens in a new tab.
    if(message.type==='forkHere'&&typeof message.turnId==='string'){await this.forkHere(id,message.turnId,typeof message.rowId==='string'?message.rowId:undefined);return;}
    if(message.type==='cancelEdit'){this.cancelEdit(id);return;}
    if(message.type==='submitEdit'&&typeof message.text==='string'){await this.submitEdit(id,message.text,Array.isArray(message.skip)?message.skip.filter((path):path is string=>typeof path==='string').filter(path=>/^@\d+$/.test(path)):[]);return;}
    if(message.type==='changedDiff'&&typeof message.turnId==='string'&&Number.isInteger(message.index)){const state=await service.open(id);const item=state.changedFiles?.[message.turnId]?.[message.index as number];if(item?.checkpointId&&this.runtime)await this.diffs.show(state.cwd,await this.runtime.diff(item.checkpointId,item.path),true);return;}
    if (message.type === 'selectModel' && typeof message.model === 'string') { assertPolicyAllows(await this.policy.refresh(),{type:'model',model:message.model}); await service.selectModelEffort(id, message.model);await this.saveChatChoices(service.chats.get(id)!);this.postState(id); return; }
    if (message.type === 'selectEffort' && typeof message.effort === 'string') { const state = service.chats.get(id); if (state) { await service.selectModelEffort(id, state.settings.model, message.effort);await this.saveChatChoices(state);this.postState(id); } return; }
    if(message.type==='selectMode'&&message.mode==='plan'){await this.setPlan(id);return;}
    if (message.type === 'selectMode' && MODES.some(mode => mode.id === message.mode)) { await this.setMode(id, message.mode as Mode); this.postState(id); return; }
    if (message.type === 'send' && typeof message.text === 'string') {
      if(!this.account?.state.signedIn){await this.accountMessage({type:'login'});void this.post(webview,{type:'actionError'});return;}
      if (message.text.length > 1_000_000) throw new Error('Message is too large.');
      if (service.chats.get(id)?.settings.sandbox === 'danger-full-access' && !await this.confirmFullAccess()) { void this.post(webview,{ type: 'actionError' }); return; }
      const ids=Array.isArray(message.attachmentIds)?message.attachmentIds.filter((value):value is string=>typeof value==='string'):[];
      const selected=(this.attachmentDrafts[id]??[]).filter(item=>ids.includes(item.id));
      if(selected.length!==new Set(ids).size) throw new Error('An attachment is no longer available. Add it again before sending.');
      await service.send(id,message.text,attachmentInputs(selected),{queue:message.queue===true});
      this.attachmentDrafts[id]=(this.attachmentDrafts[id]??[]).filter(item=>!ids.includes(item.id));await this.saveAttachmentDrafts();this.postState(id);
      void this.post(webview,{type:'sent',attachmentIds:ids});
    } else if (message.type === 'stop') await service.stop(id);
    else if (message.type === 'resumeQueue') service.resumeQueue(id);
    else if (message.type === 'clearQueue') service.clearQueue(id);
    else if (message.type === 'diff' && typeof message.rowId === 'string' && Number.isInteger(message.index)) {
      const state = service.chats.get(id); const row = state?.rows.find(row => row.id === message.rowId);
      const change = row?.changes?.[message.index as number];
      if (state && change && row) await this.diffs.show(state.cwd, change, row.status === 'ok');
    }
    else if (message.type === 'elicitation' && (typeof message.id === 'string' || typeof message.id === 'number') && ['accept', 'decline', 'cancel'].includes(String(message.action))) service.answerElicitation(id, message.id, message.action as 'accept' | 'decline' | 'cancel', message.content);
    else if (message.type === 'elicitationUrl' && (typeof message.id === 'string' || typeof message.id === 'number')) await vscode.env.openExternal(vscode.Uri.parse(service.elicitationUrl(id, message.id), true));
    else if (message.type === 'approve' && (typeof message.id === 'string' || typeof message.id === 'number') && ['accept', 'acceptForSession', 'decline'].includes(String(message.decision))) {
      if(message.decision!=='decline'&&(service.chats.get(id)?.plan||(await this.policy.refresh()).policy.highestMode!=='full-access'))throw new Error('Additional access is disabled in Plan or by your IT policy. Deny this request or choose an allowed execution mode.');
      service.decide(id, message.id, message.decision as 'accept' | 'acceptForSession' | 'decline');
    } else if (message.type === 'modelEffort') await this.openChatPopup(id, 'model');
    else if (message.type === 'model' || message.type === 'effort' || message.type === 'mode') await this.pick(message.type, id);
    else if (message.type === 'cycleMode') {
      const settings = service.chats.get(id)?.settings; if (!settings) return;
      const current = inferMode(settings.sandbox, settings.approvalPolicy, settings.reviewer);
      const allowed=MODES.filter(mode=>isModeAllowed(this.policy.resolved.policy,mode.id));const currentIndex=allowed.findIndex(mode=>mode.id===current);
      const next=allowed[(currentIndex+1)%allowed.length];
      if (next) await this.setMode(id, next.id);
    }
    else if (message.type === 'openLink' && typeof message.href === 'string') await this.openLink(message.href, service.chats.get(id)?.cwd);
    else if (message.type === 'openFileReference' && typeof message.reference === 'string') await this.openFileReference(message.reference, service.chats.get(id)?.cwd);
  }

  /** 0.7.7: asks Xedoc Voice whether it is there; the chat pages show or hide the microphone button. */
  private async refreshVoice(webview?: vscode.Webview): Promise<void> {
    let available = false;
    try { const status: unknown = await vscode.commands.executeCommand(VOICE_COMMANDS.status); available = !!status && typeof status === 'object'; } catch { available = false; }
    const changed = available !== this.voiceAvailable; this.voiceAvailable = available;
    if (!available) { this.voiceChat = undefined; this.stopVoiceLevels(); }
    if (webview) void this.post(webview, { type: 'voice', available });
    if (changed) { for (const panel of this.panels.values()) { const other = this.webviewOf(panel); if (other && other !== webview) void this.post(other, { type: 'voice', available }); } if (this.accountPanel) this.postAccount(); }
  }
  private async voiceStart(id: string, webview: vscode.Webview): Promise<void> {
    if (this.voiceChat && this.voiceChat !== id) { const other = this.webviewOf(this.panels.get(this.voiceChat)); await this.voiceCancel(this.voiceChat, other); }
    try { await vscode.commands.executeCommand(VOICE_COMMANDS.start); this.voiceChat = id; void this.post(webview, { type: 'voiceState', state: 'recording' }); this.startVoiceLevels(id, webview); }
    catch (error) { void this.post(webview, { type: 'voiceState', state: 'idle' }); void vscode.window.showWarningMessage(`Xedoc Voice: ${error instanceof Error ? error.message : String(error)}`); }
  }
  private async voiceStop(id: string, webview: vscode.Webview): Promise<void> {
    if (this.voiceChat !== id) { void this.post(webview, { type: 'voiceState', state: 'idle' }); return; }
    this.voiceChat = undefined; this.stopVoiceLevels(); void this.post(webview, { type: 'voiceState', state: 'writing' });
    let wav = '', seconds = 0;
    try { const result: unknown = await vscode.commands.executeCommand(VOICE_COMMANDS.stop); if (result && typeof result === 'object') { const value = result as { wav?: unknown; seconds?: unknown }; wav = typeof value.wav === 'string' ? value.wav : ''; seconds = typeof value.seconds === 'number' ? value.seconds : 0; } }
    catch (error) { void this.post(webview, { type: 'voiceState', state: 'idle' }); void vscode.window.showWarningMessage(`Xedoc Voice: ${error instanceof Error ? error.message : String(error)}`); return; }
    if (!wav || seconds < 0.3) { void this.post(webview, { type: 'voiceState', state: 'idle' }); void vscode.window.showInformationMessage('Xedoc Voice: nothing was recorded.'); return; }
    this.lastVoice = { id, wav }; await this.voiceText(id, webview, wav);
  }
  /** Speech to text with the Codex API key of Xedoc's home; with a ChatGPT sign-in, a separate key asked once. */
  private async voiceText(id: string, webview: vscode.Webview, wav: string): Promise<void> {
    const home = this.xedocHomePath(); let key = await voiceKey(home);
    if (!key) {
      key = (await vscode.window.showInputBox({ title: 'Xedoc Voice: OpenAI API key for speech to text', prompt: 'You sign in to Codex with ChatGPT, so speech to text needs an OpenAI API key. Xedoc saves it in its folder, readable only by you.', password: true, ignoreFocusOut: true, validateInput: value => value.trim().startsWith('sk-') ? undefined : 'An OpenAI API key starts with sk-' }))?.trim();
      if (!key) { void this.post(webview, { type: 'voiceState', state: 'idle' }); return; }
      await saveVoiceKey(home, key);
    }
    // Tests use a local fake speech service; nothing else can change where the recording goes.
    const test = process.env.XEDOC_TRANSCRIBE_URL, endpoint = test && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(test) ? test : undefined;
    try {
      const text = await transcribe(wav, key, { endpoint });
      if (this.lastVoice?.id === id) this.lastVoice = undefined;
      void this.post(webview, { type: 'voiceText', text });
    } catch (error) {
      void this.post(webview, { type: 'voiceState', state: 'idle' });
      const choice = await vscode.window.showErrorMessage(`Xedoc Voice: ${error instanceof Error ? error.message : String(error)} The recording is kept.`, 'Try again');
      if (choice === 'Try again' && this.lastVoice?.id === id) { void this.post(webview, { type: 'voiceState', state: 'writing' }); await this.voiceText(id, webview, this.lastVoice.wav); }
    }
  }
  private startVoiceLevels(id: string, webview: vscode.Webview): void {
    this.stopVoiceLevels(); let busy = false;
    this.voiceLevelTimer = setInterval(() => {
      if (busy || this.voiceChat !== id) return; busy = true;
      Promise.resolve(vscode.commands.executeCommand(VOICE_COMMANDS.level)).then(result => {
        const value = result && typeof result === 'object' ? (result as { level?: unknown }).level : undefined;
        if (this.voiceChat === id) void this.post(webview, { type: 'voiceLevel', level: typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0 });
      }, () => undefined).finally(() => { busy = false; });
    }, 100);
  }
  private stopVoiceLevels(): void { if (this.voiceLevelTimer !== undefined) { clearInterval(this.voiceLevelTimer); this.voiceLevelTimer = undefined; } }
  private async voiceCancel(id: string, webview: vscode.Webview | undefined): Promise<void> {
    if (this.voiceChat === id) { this.voiceChat = undefined; this.stopVoiceLevels(); try { await vscode.commands.executeCommand(VOICE_COMMANDS.cancel); } catch { /* Xedoc Voice is gone: nothing records */ } }
    if (webview) void this.post(webview, { type: 'voiceState', state: 'idle' });
  }

  private async saveChatChoices(state:ChatState):Promise<void>{
    const choices=this.context.globalState.get<Record<string,ChatSettings>>('chatChoices',{});
    choices[state.id]={...state.settings,...(state.plan?modeSettings(state.plan.previousMode):{})};await this.context.globalState.update('chatChoices',choices);
  }
  private async acknowledgeChatChoices(id:string,settings:ChatSettings):Promise<void>{
    const choices=this.context.globalState.get<Record<string,ChatSettings>>('chatChoices',{}),own=choices[id];
    // Keep only unsent choices. A later external change must remain visible on resume.
    if(own&&(['model','effort','sandbox','approvalPolicy','reviewer'] as const).every(key=>JSON.stringify(own[key])===JSON.stringify(settings[key]))){delete choices[id];await this.context.globalState.update('chatChoices',choices);}
  }
  private restoreChatChoices(state:ChatState):void{
    const own=this.context.globalState.get<Record<string,ChatSettings>>('chatChoices',{})[state.id];if(!own||state.running||state.plan)return;
    const mode=inferMode(own.sandbox,own.approvalPolicy,own.reviewer);
    if(mode)this.service?.setMode(state.id,mode);
    this.service?.updateSettings(state.id,{model:own.model,effort:own.effort,effortFromModelDefault:own.effortFromModelDefault});
  }
  private async updateChatPreferences(id: string, action: 'stepsView' | 'clearScreen' | 'showHistory', selected?: StepsView): Promise<void> {
    let preferences = this.chatPreferences[id] ?? {};
    if (action === 'clearScreen') preferences = clearPreferences(this.service?.chats.get(id)?.rows ?? [], preferences);
    else if (action === 'showHistory') preferences = { ...preferences, clearAfter: undefined };
    else if (selected) preferences = { ...preferences, stepsView: selected };
    else { await this.openChatPopup(id, 'steps'); return; }
    this.chatPreferences[id] = preferences;
    await this.context.globalState.update('chatPreferences', this.chatPreferences);
    this.postState(id);
  }
  private async postPickerOptions(id: string): Promise<void> {
    // 0.7.1: skills for the / menu. Sent from a short cache at once and refreshed in the background, so opening a chat
    // never waits for the skill scan. An older Codex without skills/list gives none.
    const cwd = this.service?.chats.get(id)?.cwd; const skills = cwd ? this.skillCache.get(cwd) ?? [] : [];
    if (cwd) void this.refreshSkills(id, cwd);
    const models = (await (await this.backend()).models()).filter(model=>isModelAllowed(this.policy.resolved.policy,model.model));
    const editor=this.lastEditor;const file=editor&&isAbsolute(editor.document.uri.fsPath)?this.masker.mask(basename(editor.document.uri.fsPath)):undefined;
    void this.post(this.webviewOf(this.panels.get(id)),{ type: 'pickerOptions', currentFile:file, currentSelection:file&&editor&&!editor.selection.isEmpty?`${file}:${editor.selection.start.line+1}-${editor.selection.end.character===0&&editor.selection.end.line>editor.selection.start.line?editor.selection.end.line:editor.selection.end.line+1}`:undefined, models: models.map(({model, displayName, description, supportedReasoningEfforts, defaultReasoningEffort}) => ({model, displayName:this.masker.mask(displayName), description:this.masker.mask(description), supportedReasoningEfforts:supportedReasoningEfforts.map(option=>({...option,description:this.masker.mask(option.description)})), defaultReasoningEffort})), skills });
  }
  private async openChatPopup(id: string, popup: PopupKind): Promise<void> {
    const panel = this.panels.get(id); if (!panel) return;
    const webview=this.webviewOf(panel);if(!webview||!this.revealPanel(panel))return;this.postState(id);await this.postPickerOptions(id);
    if(this.panels.get(id)!==panel)return;void this.post(webview,{ type: 'openPopup', popup });
  }
  private async pick(kind: 'model' | 'effort' | 'mode', id: string): Promise<void> { await this.openChatPopup(id, kind === 'mode' ? 'mode' : 'model'); }

  private async setMode(id: string, mode: Mode): Promise<void> {
    const service = await this.backend();
    if (service.chats.get(id)?.running) throw new Error('Wait for the turn to finish before changing mode.');
    if (mode !== 'read-only' && service.isGeneral(service.chats.get(id)?.cwd)) throw new Error('A quick chat stays read-only. Start a chat in a folder to let Codex change files.');
    if (mode === 'full-access' && !await this.confirmFullAccess()) return;
    assertPolicyAllows(await this.policy.refresh(),{type:'mode',mode});service.setMode(id, mode);await this.saveChatChoices(service.chats.get(id)!);
  }

  private async confirmFullAccess(): Promise<boolean> {
    if (this.context.globalState.get('fullAccessConfirmed', false)) return true;
    const choice = await vscode.window.showWarningMessage('Full access allows unrestricted filesystem and network access without approval. Enable it?', { modal: true }, 'Enable full access');
    if (!choice) return false;
    await this.context.globalState.update('fullAccessConfirmed', true);
    return true;
  }

  private async openLink(href: string, cwd?: string): Promise<void> {
    href = href.trim();
    const local = localHref(href); if (local !== href) { const { path: file, ...location } = splitLocation(local); await this.openLocalFile(file, location, cwd); return; }
    if (!safeLink(href)) throw new Error('This link type is not supported.');
    if (/^(https?:|mailto:)/i.test(href)) { await vscode.env.openExternal(vscode.Uri.parse(href, true)); return; }
    if (!cwd || href.startsWith('#')) return;
    let path = href;
    if (/^file:/i.test(href)) {
      const uri = vscode.Uri.parse(href, true);
      if (uri.authority && uri.authority !== 'localhost') throw new Error('Remote file authorities are not supported.');
      path = uri.fsPath + (uri.fragment ? `#${uri.fragment}` : '');
    } else { try { path = decodeURIComponent(path); } catch { /* 0.8.0: a raw % (recipe_%.bbappend) stays as written */ } }
    const { path: file, ...location } = splitLocation(path);
    await this.openLocalFile(file, location, cwd);
  }

  /** 0.7.4: a file named in inline code opens like a link. */
  private async openFileReference(text: string, cwd?: string): Promise<void> {
    const reference = fileReference(text); if (reference) await this.openLocalFile(reference.path, reference, cwd);
  }
  /** 0.7.5: a file opens straight from its path: from the chat's folder (or a workspace folder), or an absolute
   *  path. Codex is told to write such paths. The folder is searched only when the user asks for it, because big folders are slow. */
  private async openLocalFile(path: string, location: FileLocation, cwd?: string): Promise<void> {
    const full = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
    const bases = isAbsolute(full) ? [''] : [...new Set([cwd, ...(vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath)].filter((base): base is string => !!base))];
    // 0.8.0: also b/src/app.ts as src/app.ts (Codex's diff style) and D:\x as /mnt/d/x in WSL.
    for (const form of [full, ...pathAlternatives(full)]) for (const base of isAbsolute(form) ? [''] : bases) {
      const candidate = base ? resolve(base, form) : form;
      const kind = await stat(candidate).then(info => info.isDirectory() ? 'folder' : 'file', () => undefined);
      if (kind === 'folder') { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(candidate)); return; }
      if (kind === 'file') { await this.showFileAt(vscode.Uri.file(candidate), location); return; }
    }
    if (isAbsolute(full) || !bases.length) { void vscode.window.showInformationMessage(`File not found: ${path}`); return; }
    if (await vscode.window.showInformationMessage(`${path} is not in this chat's folder.`, FILE_SEARCH_ACTION) !== FILE_SEARCH_ACTION) return;
    const inWorkspace = cwd && vscode.workspace.workspaceFolders?.some(folder => cwd === folder.uri.fsPath || cwd.startsWith(folder.uri.fsPath + sep)) ? cwd : undefined;
    const pattern = inWorkspace ? new vscode.RelativePattern(inWorkspace, fileSearchGlob(full)) : fileSearchGlob(full);
    const source = new vscode.CancellationTokenSource(); const timer = setTimeout(() => source.cancel(), FILE_SEARCH_TIMEOUT_MS);
    let found: vscode.Uri[];
    try {
      found = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Searching for ${basename(full)}…`, cancellable: true }, (_progress, cancel) => {
        cancel.onCancellationRequested(() => source.cancel());
        return vscode.workspace.findFiles(pattern, MENTION_EXCLUDE, FILE_SEARCH_RESULTS, source.token);
      });
    } finally { clearTimeout(timer); source.dispose(); }
    if (!found.length) { void vscode.window.showInformationMessage(`No file named ${path} in this folder.`); return; }
    let chosen = found[0]!;
    if (found.length > 1) {
      const items = found.map(uri => ({ label: basename(uri.fsPath), description: vscode.workspace.asRelativePath(uri, false), uri })).sort((a, b) => a.description.length - b.description.length || a.description.localeCompare(b.description));
      const pick = await vscode.window.showQuickPick(items, { title: `${found.length}${found.length >= FILE_SEARCH_RESULTS ? '+' : ''} files named ${basename(full)}`, placeHolder: 'Choose the file to open', matchOnDescription: true });
      if (!pick) return; chosen = pick.uri;
    }
    await this.showFileAt(chosen, location);
  }
  private async showFileAt(uri: vscode.Uri, reference: FileLocation): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri).then(value => value, () => undefined);
    if (!document) { await vscode.commands.executeCommand('vscode.open', uri); return; } // an image or another binary file
    const position = document.validatePosition(new vscode.Position(Math.max(0, (reference.line ?? 1) - 1), Math.max(0, (reference.column ?? 1) - 1)));
    // Lines 60-80 open with the whole range selected.
    const end = reference.endLine ? document.validatePosition(new vscode.Position(reference.endLine - 1, Number.MAX_SAFE_INTEGER)) : position;
    await vscode.window.showTextDocument(document, { preview: true, selection: new vscode.Range(position, end) });
  }

  private async withActive(action: (service: ChatService, id: string) => Promise<unknown>): Promise<void> {
    const active = [...this.panels.entries()].find(([, panel]) => !!this.webviewOf(panel)&&panel.active);
    if (!active) { void vscode.window.showInformationMessage('Open a chat tab first.'); return; }
    await action(await this.backend(), active[0]);
  }

  private restart(): Promise<void> {
    if (this.restarting) return this.restarting;
    this.restarting = (async () => {
      this.backendGeneration++;
      if (this.connecting) await this.connecting.catch(() => undefined);
      for(const id of this.pendingEdits.keys())this.cancelEdit(id);
      this.titles?.dispose();this.titles=undefined;
      const old = this.service;
      for (const state of old?.chats.values() ?? []) { state.disconnected = true; state.running = false; state.error = 'Restarting backend…'; state.backendUnavailable=true; }
      for (const id of this.panels.keys()) this.postState(id);
      this.saveQueues();
      this.account?.removeAllListeners();this.catalog?.removeAllListeners();this.mcp?.removeAllListeners();
      old?.dispose();await old?.settle(); await old?.client.shutdown(); this.service = undefined;
      this.account?.removeAllListeners(); this.account = undefined;
      this.catalog?.removeAllListeners(); this.catalog = undefined;
      this.mcp?.removeAllListeners(); this.mcp = undefined;
      const service = await this.backend(true);
      for (const id of this.panels.keys()) {
        try { const restored=await service.open(id);this.restoreChatChoices(restored);this.restoreQueue(restored); }
        catch (error) {
          const previous = old?.chats.get(id);
          if (previous) { previous.backendUnavailable=false; previous.error = `Could not reload this chat: ${error instanceof Error ? error.message : String(error)}`; service.chats.set(id, previous); }
        }
      }
      await this.refresh(true);
      this.scheduleUpdate();
    })().finally(() => { this.restarting = undefined; this.restartedAt = Date.now(); });
    return this.restarting;
  }

  private scheduleUpdate(): void {
    if (this.disposed || this.updateTimer) return;
    this.updateTimer = setTimeout(() => {
      this.updateTimer = undefined;
      this.tree.refresh();
      this.postMcp();
      for (const id of this.panels.keys()) this.postState(id);
    }, 40);
  }

  private postState(id: string): void {
    const state = this.service?.chats.get(id);
    const panel = this.panels.get(id);
    const webview=this.webviewOf(panel);if(!state||!panel||!webview)return;
    if(state.plan){const previous=this.context.globalState.get<Record<string,Mode>>('planPreviousModes',{})[id];if(previous&&MODES.some(mode=>mode.id===previous))state.plan.previousMode=previous;}
    state.changedFiles??=this.context.globalState.get<Record<string,ChatState['changedFiles']>>('changedFiles',{})[id];
    const named=this.service?.threads.get(id)?.name;if(named)state.title=named;else if(state.firstMessage||this.titles?.firstMessages.get(id))state.title=shortenTitle(state.firstMessage||this.titles?.firstMessages.get(id)||'');
    // 0.8.0: a quick chat's tab starts with ⚡, like its row in the side bar.
    panel.title = (state.quick ? '⚡️ ' : '') + this.masker.mask(state.title).replace(/\s+/g, ' ');
    state.recordedTokens = state.tokenUsage?.total.totalTokens ?? this.usage.threadTokens(id);
    const config = vscode.workspace.getConfiguration('xedoc');
    const attachments=(this.attachmentDrafts[id]??[]).map(item=>({...item,thumbnail:item.kind==='image'?webview.asWebviewUri(vscode.Uri.file(item.path)).toString():undefined}));
    // 0.6.0 (P1): mask and send only new or changed messages; nothing at all when this chat did not change.
    const sync=this.rowSyncs.get(id)??new RowSync();this.rowSyncs.set(id,sync);const {rows,...header}=state;const rowsPatch=sync.diff(rows,row=>maskDisplay(row,this.masker));
    const message={ type: 'state', attachments:maskDisplay(attachments,this.masker), attachmentLimit:this.attachmentBytes(), state: maskDisplay({ ...header,requiresApiKey:this.account?.state.signedIn!==true,apiKeyBusy:this.accountBusy||this.account?.state.busy, error: state.error ? friendlyError(state.error).message : state.policyError },this.masker), policy:{allowedModes:MODES.filter(mode=>isModeAllowed(this.policy.resolved.policy,mode.id)).map(mode=>mode.id),exportEnabled:this.policy.resolved.exportEnabled,additionalAccess:!state.plan&&this.policy.resolved.policy.highestMode==='full-access'}, preferences: this.chatPreferences[id] ?? {}, defaultStepsView: config.get<StepsView>('stepsView', 'brief'), expandReasoning: config.get('showReasoning', false) };
    const headerKey=JSON.stringify(message);if(!rowsPatch&&this.lastStateHeader.get(id)===headerKey)return;this.lastStateHeader.set(id,headerKey);
    void this.post(webview,{...message,rowsPatch:rowsPatch??{full:false,rows:[]}});
  }

  private saveQueues(): void {
    for (const [id, state] of this.service?.chats ?? []) {
      const queue = this.service?.unsentQueue(id) ?? state.queued ?? [];
      if (queue.length) {this.queuedDrafts[id]=queue;this.queuedInputDrafts[id]=this.service?.unsentQueueInputs(id)??state.queuedInputs??[];} else {delete this.queuedDrafts[id];delete this.queuedInputDrafts[id];}
    }
    void this.context.workspaceState.update('queuedDrafts', this.queuedDrafts);
    void this.context.workspaceState.update('queuedInputDrafts',this.queuedInputDrafts);
  }
  private restoreQueue(state: ChatState): void {
    if (!state.queued && this.queuedDrafts[state.id]?.length) { state.queued = [...this.queuedDrafts[state.id]!];state.queuedInputs=state.queued.map((_,index)=>this.queuedInputDrafts[state.id]?.[index]??[]);state.queuePaused=true; }
  }
  private notifyChat(id: string, event: 'finish' | 'approval' | 'error', text: string): void {
    const panel=this.panels.get(id);const visible=!!this.webviewOf(panel)&&panel?.visible===true;
    void this.sounds.event(event, visible).catch(error => this.output.appendLine(this.masker.mask(friendlyError(error).message)));
    if (visible || (event === 'finish' && !vscode.workspace.getConfiguration('xedoc').get('notifyOnFinish', true))) return;
    const title = this.service?.chats.get(id)?.title ?? 'Chat';
    void vscode.window.showInformationMessage(this.masker.mask(`${title}: ${friendlyError(text).message}`), 'Open chat').then(action => { if (action) void this.openCommand(id).catch(error => this.report(error)); });
  }

  private report(error: unknown, retry?: () => Promise<unknown>, backend = false, userAction = false): void {
    // A request of the old Codex process that fails during or just after a restart is not news for the user.
    const staleBackend=error instanceof Error&&/^Backend (?:client disposed|transport is closed)\.$/.test(error.message)&&(!!this.restarting||Date.now()-this.restartedAt<STALE_BACKEND_MS);
    if(this.disposed||staleBackend)return;
    const detail = friendlyError(error);
    const failure = sidebarFailure(error, retry, backend);
    this.tree.error = failure; this.scheduleUpdate();
    this.output.appendLine(this.masker.mask(detail.detail));
    // Codex is missing or cannot be started: only the side bar says so (with Try again and Set Codex path…), never a popup.
    // After a command of the user, the side bar opens, so the click does not seem lost.
    if (failure.kind === 'backend' && failure.pathProblem) {
      if (userAction) void Promise.resolve(vscode.commands.executeCommand('xedoc.chats.focus')).catch(() => undefined);
      return;
    }
    // The same message again soon after: no second popup (the side bar still shows it). A retry of the user always answers.
    const now = Date.now();
    if (!userAction && this.lastPopup?.message === failure.message && now - this.lastPopup.at < POPUP_REPEAT_MS) return;
    this.lastPopup = { message: failure.message, at: now };
    void vscode.window.showErrorMessage(this.masker.mask(failure.message), ...sidebarActions(failure).map(action => action.label)).then(action => {
      if (action === 'Dismiss' && this.tree.error === failure) { this.tree.error = undefined; this.tree.refresh(); }
      if (action === 'Try again') void (failure.kind === 'backend' ? this.restart() : failure.retry?.())?.catch(error => this.report(error, failure.retry, false, true));
    });
  }

  dispose(): void {
    if(this.disposed)return;
    this.disposed = true;
    if (this.updateTimer) clearTimeout(this.updateTimer);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.saveQueues();
    this.service?.dispose();
    this.titles?.dispose();this.usagePanel?.dispose();for(const id of this.pendingEdits.keys())this.cancelEdit(id);
    for(const panel of this.restoringPanels.values())panel.dispose();this.restoringPanels.clear();
    this.pagePanel?.dispose();this.mcpPanel?.dispose();
    this.accountPanel?.dispose(); this.account?.removeAllListeners();
    for (const panel of this.panels.values()) panel.dispose();
    for (const disposable of this.disposables) disposable.dispose();
  }
}

/** Moving to the Marketplace id: the old id exports saved data, the new id imports it once (src/migration.ts). */
let migration: { context: MigrationContext; home: string } | undefined;
function workspaceKey(): string | undefined {
  return vscode.workspace.workspaceFile?.toString() ?? (vscode.workspace.workspaceFolders?.map(folder => folder.uri.toString()).join('|') || undefined);
}
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  try {
    const home = xedocHome(vscode.workspace.getConfiguration('xedoc').get('home', ''));
    const state: MigrationContext = { extensionId: context.extension.id, globalState: context.globalState, workspaceState: context.workspaceState, workspaceKey: workspaceKey() };
    migration = { context: state, home };
    await importState(state, home); await exportState(state, home);
  } catch (error) { console.error('Xedoc could not move saved data from the earlier version:', error instanceof Error ? error.message : error); }
  context.subscriptions.push(new Xedoc(context));
}
export function deactivate(): void {
  try { if (migration) exportStateSync(migration.context, migration.home); } catch { /* the export at the next start repeats it */ }
}
