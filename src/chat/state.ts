import type { Mode } from './modes';
import type { ChangedFile } from './changedFiles';
import { friendlyError } from '../backend/errors';
import type { ServerNotification } from '../protocol/ServerNotification';
import type { ThreadItem } from '../protocol/v2/ThreadItem';
import type { Turn } from '../protocol/v2/Turn';
import type { SandboxMode } from '../protocol/v2/SandboxMode';
import type { SandboxPolicy } from '../protocol/v2/SandboxPolicy';
import type { AskForApproval } from '../protocol/v2/AskForApproval';
import type { RequestId } from '../protocol/RequestId';
import type { ApprovalsReviewer } from '../protocol/v2/ApprovalsReviewer';
import type { FileUpdateChange } from '../protocol/v2/FileUpdateChange';
import type { ThreadTokenUsage } from '../protocol/v2/ThreadTokenUsage';
import type { ElicitationCard } from './elicitation';
import { restoredMode } from './modes';
import type { UserInput } from '../protocol/v2/UserInput';
import { REFERENCE_PLACEHOLDER } from './contextInputs';
import type { CommandAction } from '../protocol/v2/CommandAction';

export interface ChatSettings { model: string; effort: string; effortFromModelDefault?: boolean; sandbox: SandboxMode; approvalPolicy: AskForApproval; reviewer: ApprovalsReviewer }
export interface ChatRow {
  id: string;
  plan?: boolean;
  turnId?: string;
  alwaysVisible?: boolean;
  changes?: FileUpdateChange[];
  kind: 'user' | 'assistant' | 'reasoning' | 'tool';
  title: string;
  text: string;
  status: 'running' | 'ok' | 'failed';
  summary?: string[];
  content?: string[];
  /** 0.7.7: user rows only - the text the user typed (no files, images or skills), for the ↑ key in the message box. */
  prompt?: string;
  /** 0.7.7: steps only - what the step did, for the step lines. */
  step?: StepInfo;
}
/** 0.7.7: a step line shows its kind and a short detail; opened, it shows what went in and what came out. */
export interface StepInfo { kind: 'run' | 'read' | 'search' | 'list' | 'edit' | 'tool' | 'web' | 'agent' | 'thought' | 'other'; detail: string; input?: string; output?: string; added?: number; removed?: number;
  /** 0.8.0: the short result shown on the line in Detailed (last output line or exit code) and how long it took. */
  result?: string; durationMs?: number }
/** 0.8.0: the short result of a finished command: its exit code when it failed, else its last output line. */
export function stepResult(output: string | null | undefined, exitCode: number | null | undefined): string | undefined {
  if (exitCode !== null && exitCode !== undefined && exitCode !== 0) return `exit ${exitCode}`;
  const last = (output ?? '').split('\n').map(line => line.replace(/\x1b\[[0-9;]*m/g, '').trim()).filter(Boolean).at(-1);
  return last ? (last.length > 80 ? `${last.slice(0, 79)}…` : last) : undefined;
}
export interface ApprovalCard { id: RequestId; turnId: string; itemId: string; title: string; detail: string; canSession: boolean }
export interface ChatState {
  id: string; title: string; firstMessage?:string; cwd: string; rows: ChatRow[]; settings: ChatSettings;
  sandboxPolicy: SandboxPolicy; turnId?: string; running: boolean; starting: boolean;
  approvals: ApprovalCard[]; error?: string; backendUnavailable?: boolean; disconnected: boolean;
  turns?: Record<string, { durationMs: number | null; status: Turn['status']; startedAt?: number | null }>;
  tokenUsage?: ThreadTokenUsage;
  plan?: { previousMode: Mode };
  newThread?: boolean;
  policyError?: string;
  changedFiles?: Record<string, ChangedFile[]>;
  elicitations?: ElicitationCard[];
  /** Messages sent into the running answer (steer) that Codex has not taken yet (shown "waiting for the next step"). */
  steering?: string[]; steeringInputs?: UserInput[][];
  /** Agents this chat spawned (Codex sub-agents) and whether each is running now (0.5.6 live line "N agents"). */
  agents?: Record<string, boolean>;
  /** 0.8.0: name (agent path) and model of each agent, when Codex reports them. */
  agentInfo?: Record<string, { path: string; model: string | null; prompt?: string; message?: string }>;
  /** 0.8.0: commands Codex keeps running in the background (they may outlive their step and the answer). */
  terminals?: { processId: string; itemId: string; command: string }[];
  /** 0.8.0: a quick chat (no folder): always read-only, so it has no mode button. */
  quick?: boolean;
  /** Codex is retrying its request to OpenAI ("2/5"); shown in the live line, not as a red error (0.6.0). */
  retrying?: string;
  queued?: string[]; queuedInputs?: UserInput[][]; queuePaused?: boolean; requiresApiKey?:boolean; apiKeyBusy?:boolean; recordedTokens?: number;
}

export function sandboxPolicy(mode: SandboxMode, cwd: string): SandboxPolicy {
  switch (mode) {
    case 'read-only': return { type: 'readOnly', networkAccess: false };
    case 'workspace-write': return { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
    case 'danger-full-access': return { type: 'dangerFullAccess' };
  }
}

export function sandboxMode(policy: SandboxPolicy): SandboxMode {
  return policy.type === 'workspaceWrite' ? 'workspace-write' : policy.type === 'readOnly' ? 'read-only' : 'danger-full-access';
}

/** Codex reports spawned agents as subAgentActivity items and spawnAgent calls with agent states (0.173.0 protocol). */
function trackAgents(state: ChatState, item: ThreadItem): void {
  if (item.type === 'subAgentActivity') {
    (state.agents ??= {})[item.agentThreadId] = item.kind === 'started' || item.kind === 'interacted';
    // 0.8.0: the agent's name (the end of its path) and model, for the Tasks list.
    const known = (state.agentInfo ??= {})[item.agentThreadId]; state.agentInfo[item.agentThreadId] = { ...known, path: item.agentPath || known?.path || '', model: item.model ?? known?.model ?? null };
    return;
  }
  if (item.type !== 'collabAgentToolCall') return;
  const agents = (state.agents ??= {});
  const info = (state.agentInfo ??= {});
  if (item.tool === 'spawnAgent') for (const id of item.receiverThreadIds) {
    if (!(id in agents)) agents[id] = true;
    // 0.8.0: the agent's task, for the Agents list.
    if (item.prompt) info[id] = { path: info[id]?.path ?? '', model: info[id]?.model ?? item.model ?? null, ...info[id], prompt: item.prompt };
  }
  for (const [id, agent] of Object.entries(item.agentsStates ?? {})) if (agent) {
    agents[id] = agent.status === 'running' || agent.status === 'pendingInit';
    if (agent.message) info[id] = { path: info[id]?.path ?? '', model: info[id]?.model ?? null, ...info[id], message: agent.message };
  }
}
export function rowFromItem(turnId: string, item: ThreadItem, completed: boolean): ChatRow {
  const base = { id: `${turnId}/${item.id}`, turnId, status: completed ? 'ok' as const : 'running' as const };
  switch (item.type) {
    case 'userMessage': {
      const own = item.content.filter(input=>input.type!=='text'||!input.text_elements.some(element=>element.placeholder===REFERENCE_PLACEHOLDER));
      return { ...base, kind: 'user', title: 'You', text: own.map(input => input.type === 'text' ? input.text : input.type === 'mention' ? `@${input.name}` : input.type === 'localImage' || input.type === 'image' ? '[Image]' : input.type === 'skill' ? `Skill · ${input.name}` : `[${input.type}]`).join('\n'), prompt: own.flatMap(input => input.type === 'text' ? [input.text] : []).join('\n') };
    }
    case 'agentMessage': return { ...base, kind: 'assistant', title: 'Assistant', text: item.text };
    case 'reasoning': return { ...base, kind: 'reasoning', title: 'Reasoning', text: [...item.summary, ...item.content].join('\n\n'), summary: item.summary, content: item.content, step: { kind: 'thought', detail: '' } };
    case 'commandExecution': return { ...base, kind: 'tool', title: `Command · ${item.command}`, text: `${item.command}\nWorking folder: ${item.cwd}\n\n${item.aggregatedOutput ?? ''}${item.exitCode !== null ? `\nExit code: ${item.exitCode}` : ''}`, status: toolStatus(item.status, completed), step: { ...commandStep(item.command, item.commandActions ?? [], item.aggregatedOutput, item.exitCode), ...(item.status === 'inProgress' ? {} : { result: stepResult(item.aggregatedOutput, item.exitCode) }), ...(item.durationMs !== null && item.durationMs !== undefined ? { durationMs: item.durationMs } : {}) } };
    case 'fileChange': return { ...base, kind: 'tool', title: `File changes · ${item.changes.length}`, text: item.changes.map(change => `${change.path}\n${change.diff}`).join('\n\n'), changes: item.changes, status: toolStatus(item.status, completed), step: editStep(item.changes) };
    case 'mcpToolCall': return { ...base, kind: 'tool', title: `Tool · ${item.server} / ${item.tool}`, text: JSON.stringify({ arguments: item.arguments, result: item.result, error: item.error }, null, 2), status: toolStatus(item.status, completed), step: { kind: 'tool', detail: `${item.server} / ${item.tool}`, input: JSON.stringify(item.arguments ?? null, null, 2), output: JSON.stringify(item.error ?? item.result ?? null, null, 2) } };
    case 'webSearch': return { ...base, kind: 'tool', title: `Web search · ${item.query}`, text: JSON.stringify({ action: item.action, results: item.results }, null, 2), step: { kind: 'web', detail: item.query } };
    case 'plan': return { ...base, kind: 'assistant', plan: true, title: 'Plan', text: item.text };
    // 0.5.7: readable agent steps instead of raw data.
    case 'subAgentActivity': {
      const name = item.agentPath.split('/').filter(Boolean).at(-1) || 'agent';
      const words = ({ started: 'Agent started', interacted: 'Message to agent', interrupted: 'Agent stopped', completed: 'Agent finished' } as const)[item.kind];
      return { ...base, kind: 'tool', title: `${words} · ${name}`, text: [`Agent: ${item.agentPath}`, item.model ? `Model: ${item.model}${item.reasoningEffort ? ` (${item.reasoningEffort})` : ''}` : ''].filter(Boolean).join('\n'), status: 'ok' };
    }
    case 'collabAgentToolCall': {
      const count = item.receiverThreadIds.length;
      const action = ({ spawnAgent: count > 1 ? `Start ${count} agents` : 'Start an agent', wait: count > 1 ? `Wait for ${count} agents` : 'Wait for agents', closeAgent: 'Stop agent', interruptAgent: 'Interrupt agent', sendInput: 'Message to agent', sendMessage: 'Message to agent', resumeAgent: 'Resume agent', followupTask: 'Follow-up task for agent', listAgents: 'List agents' } as const)[item.tool] ?? item.tool;
      const agents = Object.entries(item.agentsStates ?? {}).flatMap(([id, agent]) => agent ? [`${id.slice(0, 8)}: ${agent.status}${agent.message ? ` - ${agent.message}` : ''}`] : []);
      return { ...base, kind: 'tool', title: `Agents · ${action}`, text: [item.prompt ? `Task: ${item.prompt}` : '', ...agents].filter(Boolean).join('\n') || action, status: item.status === 'failed' ? 'failed' : item.status === 'inProgress' ? 'running' : 'ok' };
    }
    default: return { ...base, kind: 'tool', title: item.type.replace(/([A-Z])/g, ' $1').replace(/^./, value => value.toUpperCase()), text: JSON.stringify(item, null, 2), ...('status' in item ? { status: toolStatus(item.status, completed) } : {}) };
  }
}

/** 0.7.7: Codex tells what a command does (read a file, search, list files); other commands are shown as "Run". */
export function commandStep(command: string, actions: CommandAction[], output: string | null, exitCode: number | null): StepInfo {
  const shown = (actions.length === 1 ? actions[0]!.command : command).replace(/\s+/g, ' ').trim();
  const result = `${output ?? ''}${exitCode !== null && exitCode !== 0 ? `${output ? '\n' : ''}Exit code: ${exitCode}` : ''}`;
  const base = { input: actions.length === 1 ? actions[0]!.command : command, output: result };
  if (actions.length && actions.every(action => action.type === 'read')) return { ...base, kind: 'read', detail: [...new Set(actions.map(action => action.type === 'read' ? action.path : ''))].join(', ') };
  if (actions.length && actions.every(action => action.type === 'search')) {
    const first = actions[0]!; const query = first.type === 'search' ? first.query : null, path = first.type === 'search' ? first.path : null;
    return { ...base, kind: 'search', detail: [query ? `"${query}"` : '', path ? `${query ? 'in ' : ''}${path}` : ''].filter(Boolean).join(' ') || shown };
  }
  if (actions.length && actions.every(action => action.type === 'listFiles')) { const first = actions[0]!; return { ...base, kind: 'list', detail: (first.type === 'listFiles' ? first.path : null) ?? '.' }; }
  return { ...base, kind: 'run', detail: shown };
}
/** 0.7.7: an edit shows its files and the counted added and removed lines. */
export function editStep(changes: FileUpdateChange[]): StepInfo {
  let added = 0, removed = 0; const shown: string[] = [];
  for (const change of changes) {
    const lines = change.diff.split('\n'); if (lines.at(-1) === '') lines.pop();
    // A new file comes as its plain content: every line is an added line.
    const plain = change.kind.type === 'add' && !lines.some(line => line.startsWith('@@'));
    for (const line of plain ? lines.map(line => `+${line}`) : lines) { if (line.startsWith('+') && !line.startsWith('+++')) added++; else if (line.startsWith('-') && !line.startsWith('---')) removed++; shown.push(line); }
  }
  return { kind: 'edit', detail: changes.map(change => change.path).join(', '), output: shown.join('\n'), added, removed };
}

function toolStatus(status: string, completed: boolean): ChatRow['status'] {
  if (['failed', 'declined', 'cancelled'].includes(status)) return 'failed';
  if (['completed', 'success'].includes(status) || completed) return 'ok';
  return 'running';
}

/** Plain words for Codex hook events (0.7.1). */
export const HOOK_EVENTS: Record<string, string> = { preModelRequest: 'Before a model request', postModelRequest: 'After a model request', preToolUse: 'Before a tool', permissionRequest: 'Permission request', postToolUse: 'After a tool', preCompact: 'Before compact', postCompact: 'After compact', sessionStart: 'Chat start', sessionEnd: 'Chat end', userPromptSubmit: 'New message', subagentStart: 'Agent start', subagentStop: 'Agent end', stop: 'Answer end', interrupt: 'Stop' };
function upsert(state: ChatState, row: ChatRow): void {
  const index = state.rows.findIndex(existing => existing.id === row.id);
  if (index >= 0) state.rows[index] = row;
  else state.rows.push(row);
}

export function applyTurn(state: ChatState, turn: Turn): void {
  (state.turns ??= {})[turn.id] = { durationMs: turn.durationMs ?? (turn.startedAt !== null && turn.completedAt !== null ? (turn.completedAt - turn.startedAt) * 1000 : null), status: turn.status, startedAt: turn.startedAt ?? state.turns?.[turn.id]?.startedAt ?? null };
  if (turn.status === 'inProgress') { state.turnId = turn.id; state.running = true; }
  else if (!state.turnId || state.turnId === turn.id) { state.turnId = undefined; state.running = false; }
  if (turn.error) state.error = friendlyError(turn.error).message;
  for (const item of turn.items) upsert(state, rowFromItem(turn.id, item, turn.status !== 'inProgress'));
}

export function applyNotification(state: ChatState, event: ServerNotification): void {
  // Any progress of the answer means Codex reached OpenAI again: the retry notice disappears.
  if (state.retrying !== undefined && (event.method.startsWith('item/') || event.method === 'turn/completed' || event.method === 'turn/started')) state.retrying = undefined;
  const p = event.params;
  if (!('threadId' in p) || p.threadId !== state.id) return;
  switch (event.method) {
    case 'item/autoApprovalReview/started':
    case 'item/autoApprovalReview/completed': {
      const { reviewId, turnId, review, action } = event.params;
      const label = action.type === 'command' ? action.command : action.type === 'execve' ? [action.program, ...action.argv].join(' ') : action.type === 'applyPatch' ? action.files.join(', ') : action.type === 'networkAccess' ? `${action.host}:${action.port}` : action.type === 'mcpToolCall' ? `${action.server} / ${action.toolName}` : action.type === 'writeStdin' ? 'Terminal input' : action.reason || 'Additional permissions';
      const prefix = review.status === 'approved' ? 'Auto-approved' : review.status === 'denied' ? 'Auto-denied' : review.status === 'inProgress' ? 'Auto review' : `Auto review ${review.status}`;
      upsert(state, { id: `${turnId}/auto:${reviewId}`, turnId, alwaysVisible: true, kind: 'tool', title: `${prefix}: ${label}`, text: [review.rationale, review.riskLevel ? `Risk: ${review.riskLevel}` : '', JSON.stringify(action, null, 2)].filter(Boolean).join('\n\n'), status: review.status === 'inProgress' ? 'running' : review.status === 'approved' ? 'ok' : 'failed' });
      break;
    }
    case 'hook/started':
    case 'hook/completed': {
      // 0.7.1: a hook that runs during an answer is one step of it ("Hook · Before a tool"). Hooks of the whole chat
      // (chat start/end) have no answer to sit in; they are not shown.
      const { turnId, run } = event.params; if (!turnId) break;
      const status = run.status === 'running' ? 'running' : run.status === 'completed' ? 'ok' : 'failed';
      const detail = [run.statusMessage, ...run.entries.map(entry => `${entry.kind}: ${entry.text}`), run.status === 'blocked' ? 'The hook blocked this action.' : '', `From ${run.sourcePath}`].filter(Boolean).join('\n');
      upsert(state, { id: `${turnId}/hook:${run.id}`, turnId, kind: 'tool', title: `Hook · ${HOOK_EVENTS[run.eventName] ?? run.eventName}`, text: detail, status });
      break;
    }
    case 'turn/started': state.error = undefined; state.starting = false; applyTurn(state, event.params.turn); break;
    case 'turn/completed': {
      const { turn } = event.params;
      state.starting = false;
      applyTurn(state, turn);
      state.agents = {}; // the answer ended: never keep a stale agent count
      for (const row of state.rows) if (row.id.startsWith(`${turn.id}/`) && row.status === 'running') row.status = turn.status === 'completed' ? 'ok' : 'failed';
      state.approvals = state.approvals.filter(card => card.turnId !== turn.id);
      state.elicitations = state.elicitations?.filter(card => card.turnId !== turn.id);
      break;
    }
    case 'item/started':
    case 'item/completed': {
      trackAgents(state, event.params.item);
      const row = rowFromItem(event.params.turnId, event.params.item, event.method === 'item/completed');
      const previous = state.rows.find(existing => existing.id === row.id);
      if (previous && event.params.item.type === 'commandExecution' && event.params.item.aggregatedOutput === null) row.text = previous.text + (event.params.item.exitCode === null ? '' : `\nExit code: ${event.params.item.exitCode}`);
      upsert(state, row); break;
    }
    case 'item/agentMessage/delta':
    case 'item/plan/delta':
    case 'item/commandExecution/outputDelta':
    case 'item/fileChange/outputDelta': {
      const { turnId, itemId, delta } = event.params;
      const id = `${turnId}/${itemId}`;
      let row = state.rows.find(row => row.id === id);
      if (!row) {
        const assistant = event.method === 'item/agentMessage/delta'||event.method==='item/plan/delta';
        row = { id, turnId, ...(event.method==='item/plan/delta'?{plan:true}:{}), kind: assistant ? 'assistant' : 'tool', title: assistant ? 'Assistant' : 'Tool step', text: '', status: 'running' };
        state.rows.push(row);
      }
      row.text += delta;
      break;
    }
    case 'item/reasoning/summaryTextDelta':
    case 'item/reasoning/textDelta': {
      const { turnId, itemId, delta } = event.params;
      const id = `${turnId}/${itemId}`;
      let row = state.rows.find(row => row.id === id);
      if (!row) { row = { id, turnId, kind: 'reasoning', title: 'Reasoning', text: '', status: 'running', summary: [], content: [] }; state.rows.push(row); }
      const summary = event.method === 'item/reasoning/summaryTextDelta';
      const index = summary ? event.params.summaryIndex : event.params.contentIndex;
      const parts = summary ? (row.summary ??= []) : (row.content ??= []);
      parts[index] = (parts[index] ?? '') + delta;
      row.text = [...(row.summary ?? []), ...(row.content ?? [])].join('\n\n');
      break;
    }
    case 'item/fileChange/patchUpdated': {
      const { turnId, itemId, changes } = event.params;
      upsert(state, rowFromItem(turnId, { id: itemId, type: 'fileChange', changes, status: 'inProgress' }, false));
      break;
    }
    case 'item/mcpToolCall/progress': {
      const { turnId, itemId, message } = event.params;
      const row = state.rows.find(row => row.id === `${turnId}/${itemId}`);
      if (row) row.text += `\n${message}`;
      break;
    }
    case 'serverRequest/resolved': state.approvals = state.approvals.filter(card => card.id !== event.params.requestId); state.elicitations = state.elicitations?.filter(card => card.id !== event.params.requestId); break;
    case 'thread/settings/updated': {
      const settings = event.params.threadSettings;
      Object.assign(state.settings, restoredMode({ sandbox: sandboxMode(settings.sandboxPolicy), approvalPolicy: settings.approvalPolicy, reviewer: settings.approvalsReviewer }));
      state.sandboxPolicy = settings.sandboxPolicy;
      state.settings.model = settings.model;
      if (settings.effort) { if (state.settings.effort !== settings.effort) state.settings.effortFromModelDefault = false; state.settings.effort = settings.effort; }
      break;
    }
    case 'thread/tokenUsage/updated': state.tokenUsage = event.params.tokenUsage; break;
    case 'thread/compacted': if (!state.turnId || state.turnId === event.params.turnId) { state.running=false; state.starting=false; state.turnId=undefined; } break;
    case 'error': {
      // A retry notice ("Reconnecting... 2/5") is not an error yet: Codex keeps trying (0.6.0).
      const message = event.params.error.message ?? '';
      if (event.params.willRetry || /^\s*reconnecting\b/i.test(message)) { state.retrying = /(\d+\s*\/\s*\d+)/.exec(message)?.[1]?.replace(/\s/g, '') ?? ''; break; }
      state.retrying = undefined; state.error = friendlyError(event.params.error).message; break;
    }
  }
}
