export const CODEX_DEFAULT_SUB_AGENTS = 'Codex default';
export const SUB_AGENT_LIMIT_KEY = 'agents.max_concurrent_threads_per_session';
export const RESTART_CODEX_NOW = 'Restart Codex now';
export type MaxSubAgents = typeof CODEX_DEFAULT_SUB_AGENTS | number;

export function maxSubAgents(value: unknown = CODEX_DEFAULT_SUB_AGENTS): MaxSubAgents {
  if (value === CODEX_DEFAULT_SUB_AGENTS || typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 12) return value;
  throw new Error('Choose Codex default or a whole number from 1 to 12 for xedoc.maxSubAgents.');
}
/** CLI 0.173.0 accepts the legacy max_threads alias, but reports this canonical key. */
export function subAgentArgs(value: MaxSubAgents): string[] {
  const selected = maxSubAgents(value);
  return selected === CODEX_DEFAULT_SUB_AGENTS ? [] : ['-c', `${SUB_AGENT_LIMIT_KEY}=${selected}`];
}
export function effectiveSubAgentLimit(config: Record<string, unknown>): number | null {
  const agents = config.agents;
  if (!agents || typeof agents !== 'object' || Array.isArray(agents)) return null;
  const fields = agents as Record<string, unknown>;
  const value = fields.max_concurrent_threads_per_session ?? fields.max_threads;
  if (value == null) return null; // Codex does not report the numeric built-in default.
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  throw new Error('Codex did not report a valid sub-agent limit.');
}

export interface SubAgentRestartActions {
  running(): boolean;
  confirm(): Promise<boolean>;
  restart(): Promise<void>;
}
export async function restartForSubAgents(actions: SubAgentRestartActions): Promise<void> {
  if (actions.running() && !await actions.confirm()) return;
  await actions.restart();
}
export async function offerSubAgentRestart(actions: SubAgentRestartActions & { offer(): Promise<string | undefined> }): Promise<void> {
  if (await actions.offer() === RESTART_CODEX_NOW) await restartForSubAgents(actions);
}
