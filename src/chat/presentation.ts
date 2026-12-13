import type { ChatRow, ChatState } from './state';
import { pathInFolder } from './changedFiles';

export type StepsView = 'brief' | 'detailed';
export interface ChatUiPreferences { stepsView?: StepsView; emptyTipIndex?:number; clearAfter?: { id: string; textLength: number } }
export type PresentationEntry = { kind: 'row'; row: ChatRow } | { kind: 'steps'; id: string; turnId: string; rows: ChatRow[]; summary: string; failed: number };

export function clearPreferences(rows: ChatRow[], current: ChatUiPreferences): ChatUiPreferences {
  const last = rows.at(-1);
  return { ...current, clearAfter: last ? { id: last.id, textLength: last.text.length } : undefined };
}

export function visibleRows(rows: ChatRow[], preferences: ChatUiPreferences): ChatRow[] {
  const marker = preferences.clearAfter;
  if (!marker) return rows;
  const index = rows.findIndex(row => row.id === marker.id);
  if (index < 0) return rows; // History may have been compacted by the backend.
  const last = rows[index];
  const tail = last && last.text.length > marker.textLength ? [{ ...last, text: last.text.slice(marker.textLength) }] : [];
  return [...tail, ...rows.slice(index + 1)];
}

function turnId(row: ChatRow): string { return row.turnId ?? row.id.split('/')[0] ?? row.id; }
export function durationLabel(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Brief view of a running answer: short real-state words, never the raw command text. */
export function runningLabel(step?: ChatRow, between = false): string {
  // 0.8.0: "Thinking…" only before the first step or while Codex reasons; between steps the activity is unknown.
  if (!step) return between ? 'Working…' : 'Thinking…';
  if (step.kind === 'reasoning') return 'Thinking…';
  const title = step.title;
  const what = title.startsWith('Agents · Wait') ? 'waiting for agents' : title.startsWith('Agents · Start') ? 'starting agents' : title.startsWith('Agents · ') ? 'working with agents' : title.startsWith('Command') ? 'running a command' : title.startsWith('File changes') ? 'editing files' : title.startsWith('Tool · ') ? `using ${title.slice(7).split(' / ')[0]}` : title.startsWith('Web search') ? 'searching the web' : '';
  return what ? `Working… · ${what}` : 'Working…';
}
export function presentChat(state: ChatState, preferences: ChatUiPreferences, defaultView: StepsView = 'brief'): PresentationEntry[] {
  const rows = visibleRows(state.rows, preferences);
  const view = preferences.stepsView ?? defaultView;
  if (view === 'detailed') return detailedRows(rows).map(row => ({ kind: 'row', row }));
  // 0.6.0 (P2): one pass over the chat (before: a full scan per answer, so the work grew with answers x messages).
  const hiddenByTurn = new Map<string, ChatRow[]>(); const folded = new Set<ChatRow>();
  for (const row of rows) if ((row.kind === 'tool' || row.kind === 'reasoning') && !row.alwaysVisible) {
    const id = turnId(row); const list = hiddenByTurn.get(id) ?? []; list.push(row); hiddenByTurn.set(id, list); folded.add(row);
  }
  const emitted = new Set<string>();
  const result: PresentationEntry[] = [];
  for (const row of rows) {
    const id = turnId(row);
    const hidden = hiddenByTurn.get(id);
    const fold = folded.has(row);
    if (!fold) { result.push({ kind: 'row', row }); continue; }
    if (emitted.has(id) || !hidden) continue;
    emitted.add(id);
    const allSteps = hidden;
    const running = state.running && state.turnId === id;
    const current = [...allSteps].reverse().find(step => step.status === 'running');
    const duration = state.turns?.[id]?.durationMs;
    const files = new Set(allSteps.flatMap(step => step.changes?.map(change => change.path) ?? []));
    const failed = allSteps.filter(step => step.status === 'failed').length;
    const summary = (running ? `${state.approvals.length || state.elicitations?.length ? 'Waiting for your answer' : runningLabel(current, allSteps.length > 0)} · ${allSteps.length} ${allSteps.length === 1 ? 'step' : 'steps'}` : `Worked${duration === undefined || duration === null ? '' : ` for ${durationLabel(duration)}`} · ${allSteps.length} ${allSteps.length === 1 ? 'step' : 'steps'}${files.size ? ` · ${files.size} ${files.size === 1 ? 'file' : 'files'} changed` : ''}`) + (failed ? ` · ${failed} failed` : '');
    result.push({ kind: 'steps', id: `steps:${id}`, turnId: id, rows: hidden, summary, failed });
  }
  return result;
}

/** 0.7.7: what a step line shows - a short bold kind and a detail; files relative to the chat's folder.
 *  Rows without step information (agents, other items) split their title at " · ". */
export interface StepLine { kind: string; detail: string; type: string; added?: number; removed?: number; failed: boolean; result?: string; time?: string }
const STEP_KINDS: Record<string, string> = { run: 'Run', read: 'Read', search: 'Search', list: 'List', edit: 'Edit', tool: 'Tool', web: 'Web search', agent: 'Agent' };
export function stepLine(row: ChatRow, cwd?: string): StepLine {
  const step = row.step, failed = row.status === 'failed';
  if (!step || step.kind === 'other') { const [kind = row.title, ...rest] = row.title.split(' · '); const detail = rest.join(' · '); return { kind, detail: detail.length > 200 ? `${detail.slice(0, 199)}…` : detail, type: 'other', failed }; }
  if (step.kind === 'thought') return { kind: row.status === 'running' ? 'Thinking' : 'Thought', detail: '', type: 'thought', failed };
  const paths = step.kind === 'read' || step.kind === 'edit' || step.kind === 'list';
  const full = paths ? step.detail.split(', ').map(path => pathInFolder(path, cwd)).join(', ') : step.detail;
  // The line shows one row (the rest ends in "…"); a very long command is cut here so the page stays small.
  const detail = full.length > 200 ? `${full.slice(0, 199)}…` : full;
  // 0.8.0: Detailed shows the result and the time on the line (Brief hides them, chat.css).
  const time = step.durationMs === undefined ? undefined : step.durationMs < 1000 ? `${step.durationMs} ms` : durationLabel(step.durationMs);
  return { kind: STEP_KINDS[step.kind] ?? row.title, detail, type: step.kind, ...(step.kind === 'edit' ? { added: step.added ?? 0, removed: step.removed ?? 0 } : {}), failed, ...(step.result ? { result: step.result } : {}), ...(time ? { time } : {}) };
}

export function stepTitle(row: ChatRow): string {
  if (row.status !== 'failed' || row.kind !== 'tool') return row.title;
  const command = row.title.startsWith('Command · ');
  const detail = (command ? row.title.slice('Command · '.length) : row.title).replace(/\s+/g, ' ').trim();
  return `${command ? 'Command failed' : 'Step failed'} · ${detail.slice(0, 60)}${detail.length > 60 ? '…' : ''}`;
}

/** 0.8.0 Detailed: Thought rows that follow each other in one answer fold into one row. */
export function detailedRows(rows: ChatRow[]): ChatRow[] {
  const result: ChatRow[] = [];
  for (const row of rows) {
    const previous = result.at(-1);
    if (row.kind === 'reasoning' && previous?.kind === 'reasoning' && previous.turnId === row.turnId) {
      result[result.length - 1] = { ...previous, id: previous.id, text: [previous.text, row.text].filter(text => text.trim()).join('\n\n'), summary: [...previous.summary ?? [], ...row.summary ?? []], content: [...previous.content ?? [], ...row.content ?? []], status: row.status === 'running' ? 'running' : previous.status };
      continue;
    }
    result.push(row);
  }
  return result;
}
