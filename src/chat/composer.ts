import type { ChatState } from './state';

export interface ContextInfo { percent: number | null; tooltip: string }
export function contextInfo(state: Pick<ChatState, 'tokenUsage' | 'recordedTokens' | 'cwd' | 'title' | 'firstMessage'>): ContextInfo {
  // Codex 0.173.0 tokens_in_context_window() uses last.totalTokens, including
  // cached input and output. Cache/reasoning counters are subsets, not extras.
  const current = state.tokenUsage?.last.totalTokens;
  const total = state.tokenUsage?.total.totalTokens ?? state.recordedTokens;
  const window = state.tokenUsage?.modelContextWindow;
  const known = current !== undefined && Number.isFinite(current) && current >= 0 && !!window && Number.isFinite(window) && window > 0;
  const percent = known ? Math.max(0, Math.min(100, current / window * 100)) : null;
  const tokens = total === undefined ? 'Chat token usage unavailable' : `${total.toLocaleString('en')} tokens used in this chat`;
  const context = known ? `${current.toLocaleString('en')} / ${window.toLocaleString('en')} tokens in context (${Math.round(percent!)} %)` : 'Current context size unavailable';
  return { percent, tooltip: `${context} · ${tokens}\nWorking folder: ${state.cwd}\n${state.title}${state.firstMessage?'\n'+state.firstMessage:''}` };
}
export function composerAction(running: boolean, keyboard: boolean): 'stop' | 'send' {
  return running && !keyboard ? 'stop' : 'send';
}
