import { BackendError, friendlyError } from '../backend/errors';

export interface SidebarFailure {
  kind: 'backend' | 'operation'; message: string; detail: string; pathProblem: boolean;
  retry?: () => Promise<unknown>;
}
export interface SidebarAction { action: 'retry' | 'setPath' | 'dismiss'; label: string; command: string; arguments?: string[] }
export function sidebarFailure(error: unknown, retry?: () => Promise<unknown>, backend = false): SidebarFailure {
  const detail = friendlyError(error);
  const kind = backend || error instanceof BackendError ? 'backend' : 'operation';
  return { kind, message: kind === 'operation' && detail.pathProblem ? detail.detail : detail.message, detail: detail.detail, pathProblem: detail.pathProblem, retry };
}
export function sidebarActions(error: SidebarFailure): SidebarAction[] {
  if (error.kind === 'backend') return [
    { action: 'retry', label: 'Try again', command: 'xedoc.restart' },
    ...(error.pathProblem ? [{ action: 'setPath' as const, label: 'Set Codex path…', command: 'xedoc.setCodexPath' }] : []),
  ];
  return [
    ...(error.retry ? [{ action: 'retry' as const, label: 'Try again', command: 'xedoc.refresh', arguments: ['retrySidebarError'] }] : []),
    { action: 'dismiss', label: 'Dismiss', command: 'xedoc.refresh', arguments: ['dismissSidebarError'] },
  ];
}
