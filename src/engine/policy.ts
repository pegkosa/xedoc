import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { CODEX_DEFAULT_SUB_AGENTS, maxSubAgents, type MaxSubAgents } from '../backend/subAgents';
import { MODES, inferMode, type Mode, type ModeSettings } from '../chat/modes';
import type { SandboxPolicy } from '../protocol/v2/SandboxPolicy';

/** Flat JSON shape accepted from an administrator-owned policy source. */
export interface AdministratorPolicy {
  /** null means unrestricted; [] deliberately permits no models. Exact ids, no globs. */
  allowedModels?: readonly string[] | null;
  highestMode?: Mode;
  /** null means no policy cap; numeric limits match the verified CLI range. */
  maxSubAgents?: number | null;
  disableExport?: boolean;
  lockAnalyticsOff?: boolean;
  lockFeedbackOff?: boolean;
}

export interface EffectivePolicy {
  allowedModels: readonly string[] | null;
  highestMode: Mode;
  maxSubAgents: number | null;
  disableExport: boolean;
  lockAnalyticsOff: boolean;
  lockFeedbackOff: boolean;
}

const fields = ['allowedModels', 'highestMode', 'maxSubAgents', 'disableExport', 'lockAnalyticsOff', 'lockFeedbackOff'] as const;
const modeRank = (mode: Mode): number => MODES.findIndex(item => item.id === mode);

/** Invalid policy stops startup; silently ignoring a misspelled restriction would relax it. */
export function parseAdministratorPolicy(value: unknown): AdministratorPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Xedoc policy must be a JSON object.');
  const input = value as Record<string, unknown>;
  for (const key of Object.keys(input)) if (!(fields as readonly string[]).includes(key)) throw new Error(`Unknown Xedoc policy field: ${key}`);
  const result: AdministratorPolicy = {};
  if (input.allowedModels !== undefined) {
    const models = input.allowedModels;
    if (models !== null && (!Array.isArray(models) || models.some(item => typeof item !== 'string' || !item.trim() || item !== item.trim()))) throw new Error('Xedoc policy allowedModels must be null or an array of nonempty model ids.');
    result.allowedModels = models === null ? null : Object.freeze([...new Set(models as string[])]);
  }
  if (input.highestMode !== undefined) {
    if (!MODES.some(mode => mode.id === input.highestMode)) throw new Error('Xedoc policy highestMode is invalid.');
    result.highestMode = input.highestMode as Mode;
  }
  if (input.maxSubAgents !== undefined) {
    const limit = input.maxSubAgents;
    if (limit !== null && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 12)) throw new Error('Xedoc policy maxSubAgents must be null or an integer from 1 to 12.');
    result.maxSubAgents = limit as number | null;
  }
  for (const key of ['disableExport', 'lockAnalyticsOff', 'lockFeedbackOff'] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'boolean') throw new Error(`Xedoc policy ${key} must be a boolean.`);
    result[key] = input[key];
  }
  return Object.freeze(result);
}

/**
 * The host supplies an absolute IT-owned path, never a workspace/user setting.
 * The deployment must protect the file AND its parent directory with OS permissions.
 * Missing, unreadable or malformed managed policy throws and must block use.
 * Only optional discovery may treat a missing file as no managed policy.
 * This loader does not claim to validate Windows ACLs or ownership.
 */
export async function loadAdministratorPolicy(policyPath: string, options: { optional?: boolean } = {}): Promise<AdministratorPolicy | undefined> {
  if (!isAbsolute(policyPath)) throw new Error('Xedoc administrator policy path must be absolute.');
  let content: string;
  try { content = await readFile(policyPath, 'utf8'); }
  catch (error) {
    if (options.optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('Cannot read Xedoc administrator policy.', { cause: error });
  }
  try { return parseAdministratorPolicy(JSON.parse(content)); }
  catch (error) { throw new Error('Invalid Xedoc administrator policy.', { cause: error }); }
}

export interface MachineConfiguration {
  inspect<T>(section: string): { defaultValue?: T; globalValue?: T; workspaceValue?: T; workspaceFolderValue?: T } | undefined;
}

/**
 * Pass workspace.getConfiguration('xedoc'). Machine settings are editable by the user;
 * they prevent workspace overrides, not user overrides. Use loadAdministratorPolicy
 * for immutable IT restrictions. VS Code does not let extensions declare native policies.
 */
export function readMachinePolicy(configuration: MachineConfiguration): AdministratorPolicy {
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    const inspected = configuration.inspect<unknown>(`policy.${field}`);
    const value = inspected?.globalValue !== undefined ? inspected.globalValue : inspected?.defaultValue;
    if (value !== undefined) values[field] = value;
  }
  return parseAdministratorPolicy(values);
}

export interface UserEngineSettings {
  model?: string;
  mode?: Mode;
  maxSubAgents?: MaxSubAgents;
  exportEnabled?: boolean;
  analyticsEnabled?: boolean;
  feedbackEnabled?: boolean;
}

export interface ResolvedEngineSettings {
  /** null means no permitted model; starting a turn must be blocked. */
  model: string | null;
  mode: Mode;
  maxSubAgents: MaxSubAgents;
  exportEnabled: boolean;
  analyticsEnabled: boolean;
  feedbackEnabled: boolean;
  forcedLoginMethod: 'api';
  policy: EffectivePolicy;
  locks: { model: boolean; mode: boolean; maxSubAgents: boolean; export: boolean; analytics: boolean; feedback: boolean };
}

/** Trusted policy overrides machine preferences, then constrains user preferences. */
export function resolvePolicy(user: UserEngineSettings = {}, administrator: AdministratorPolicy = {}, machine: AdministratorPolicy = {}): ResolvedEngineSettings {
  const supplied = { ...parseAdministratorPolicy(machine), ...parseAdministratorPolicy(administrator) };
  const policy: EffectivePolicy = Object.freeze({ allowedModels: null, highestMode: 'full-access', maxSubAgents: null, disableExport: false, lockAnalyticsOff: false, lockFeedbackOff: false, ...supplied });
  const requestedModel = user.model ?? '';
  const model = isModelAllowed(policy, requestedModel) ? requestedModel : policy.allowedModels?.[0] ?? null;
  const requestedMode = user.mode ?? 'read-only';
  if (modeRank(requestedMode) < 0) throw new Error('Unknown Xedoc mode.');
  const requestedLimit = maxSubAgents(user.maxSubAgents);
  const limit = policy.maxSubAgents === null ? requestedLimit : requestedLimit === CODEX_DEFAULT_SUB_AGENTS ? policy.maxSubAgents : Math.min(requestedLimit, policy.maxSubAgents);
  return {
    model, mode: isModeAllowed(policy, requestedMode) ? requestedMode : policy.highestMode,
    maxSubAgents: limit, exportEnabled: !policy.disableExport && user.exportEnabled !== false,
    analyticsEnabled: !policy.lockAnalyticsOff && user.analyticsEnabled === true,
    feedbackEnabled: !policy.lockFeedbackOff && user.feedbackEnabled === true,
    forcedLoginMethod: 'api', policy,
    locks: { model: policy.allowedModels !== null, mode: policy.highestMode !== 'full-access', maxSubAgents: policy.maxSubAgents !== null, export: policy.disableExport, analytics: policy.lockAnalyticsOff, feedback: policy.lockFeedbackOff },
  };
}

export function isModelAllowed(policy: EffectivePolicy, model: string): boolean {
  // An empty model means backend default, which must never bypass a model allowlist.
  return policy.allowedModels === null || policy.allowedModels.includes(model);
}
export function isModeAllowed(policy: EffectivePolicy, mode: Mode): boolean {
  return modeRank(mode) >= 0 && modeRank(mode) <= modeRank(policy.highestMode);
}
/** Custom backend sandbox/approval combinations must be explicitly reset under a mode cap. */
export function areModeSettingsAllowed(policy: EffectivePolicy, settings: ModeSettings): boolean {
  const preset = inferMode(settings.sandbox, settings.approvalPolicy, settings.reviewer);
  return policy.highestMode === 'full-access' || preset !== undefined && isModeAllowed(policy, preset);
}

/**
 * Paths are on the workspace host. The host must resolve symlinks with realpath
 * before supplying this scope AND before checking existing backend writableRoots.
 * Thread cwd is writable implicitly in Codex, so it must be checked with explicit roots.
 */
export interface ApprovedWorkspaceScope { cwd: string; workspaceRoots: readonly string[] }

function normalizedScope(scope: ApprovedWorkspaceScope): ApprovedWorkspaceScope {
  if (!isAbsolute(scope.cwd) || !scope.workspaceRoots.length || scope.workspaceRoots.some(root => !isAbsolute(root))) throw new Error('Xedoc policy requires absolute approved workspace roots and cwd.');
  return { cwd: resolve(scope.cwd), workspaceRoots: [...new Set(scope.workspaceRoots.map(root => resolve(root)))] };
}
function within(root: string, path: string): boolean {
  const suffix = relative(root, path);
  return suffix === '' || suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix);
}

/**
 * Build the actual wire sandbox from approved roots instead of retaining restored
 * backend roots/network/tmp allowances. Pair this with the full mode preset.
 * No network access or implicit temporary-directory writes are granted by capped modes.
 */
export function buildPolicySandbox(settings: ResolvedEngineSettings, mode: Mode, scope: ApprovedWorkspaceScope): SandboxPolicy {
  assertPolicyAllows(settings, { type: 'mode', mode });
  const approved = normalizedScope(scope);
  if (!approved.workspaceRoots.some(root => within(root, approved.cwd))) throw new Error('Xedoc working folder is outside the approved workspace roots.');
  if (mode === 'full-access') return { type: 'dangerFullAccess' };
  if (mode === 'read-only') return { type: 'readOnly', networkAccess: false };
  return { type: 'workspaceWrite', writableRoots: [...approved.workspaceRoots], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true };
}

/** Inspect actual backend policy as well as the mode triple before resuming/starting a turn. */
export function isSandboxPolicyAllowed(policy: EffectivePolicy, sandbox: SandboxPolicy, scope: ApprovedWorkspaceScope): boolean {
  if (policy.highestMode === 'full-access') return true;
  let approved: ApprovedWorkspaceScope;
  try { approved = normalizedScope(scope); } catch { return false; }
  if (!approved.workspaceRoots.some(root => within(root, approved.cwd))) return false;
  if (sandbox.type === 'readOnly') return !sandbox.networkAccess;
  if (sandbox.type !== 'workspaceWrite' || modeRank(policy.highestMode) < modeRank('write')) return false;
  return !sandbox.networkAccess && sandbox.excludeTmpdirEnvVar && sandbox.excludeSlashTmp
    && sandbox.writableRoots.every(root => isAbsolute(root) && approved.workspaceRoots.some(allowed => within(allowed, resolve(root))));
}

export function canSpawnSubAgent(settings: ResolvedEngineSettings, activeCount: number): boolean {
  if (!Number.isSafeInteger(activeCount) || activeCount < 0) return false;
  return settings.maxSubAgents === CODEX_DEFAULT_SUB_AGENTS || activeCount < settings.maxSubAgents;
}

export type PolicyAction =
  | { type: 'model'; model: string }
  | { type: 'mode'; mode: Mode }
  | { type: 'modeSettings'; settings: ModeSettings }
  | { type: 'sandboxPolicy'; sandbox: SandboxPolicy; scope: ApprovedWorkspaceScope }
  | { type: 'turn'; model: string; settings: ModeSettings; sandbox: SandboxPolicy; scope: ApprovedWorkspaceScope }
  | { type: 'spawnSubAgent'; activeCount: number }
  | { type: 'export' }
  | { type: 'analytics' | 'feedback'; enabled: boolean };

/** Check again in command handlers/turn startup; disabled UI controls are not enforcement. */
export function policyViolation(settings: ResolvedEngineSettings, action: PolicyAction): string | undefined {
  let allowed: boolean;
  switch (action.type) {
    case 'model': allowed = isModelAllowed(settings.policy, action.model); break;
    case 'mode': allowed = isModeAllowed(settings.policy, action.mode); break;
    case 'modeSettings': allowed = areModeSettingsAllowed(settings.policy, action.settings); break;
    case 'sandboxPolicy': allowed = isSandboxPolicyAllowed(settings.policy, action.sandbox, action.scope); break;
    case 'turn': {
      const matchingSandbox = action.settings.sandbox === 'read-only' ? action.sandbox.type === 'readOnly' : action.settings.sandbox === 'workspace-write' ? action.sandbox.type === 'workspaceWrite' : action.sandbox.type === 'dangerFullAccess';
      allowed = matchingSandbox && isModelAllowed(settings.policy, action.model) && areModeSettingsAllowed(settings.policy, action.settings) && isSandboxPolicyAllowed(settings.policy, action.sandbox, action.scope);
      break;
    }
    case 'spawnSubAgent': allowed = canSpawnSubAgent(settings, action.activeCount); break;
    case 'export': allowed = settings.exportEnabled; break;
    case 'analytics': allowed = !action.enabled || !settings.policy.lockAnalyticsOff; break;
    case 'feedback': allowed = !action.enabled || !settings.policy.lockFeedbackOff; break;
  }
  return allowed ? undefined : 'Locked by your IT policy or effective Xedoc settings.';
}

export function assertPolicyAllows(settings: ResolvedEngineSettings, action: PolicyAction): void {
  const violation = policyViolation(settings, action);
  if (violation) throw new Error(violation);
}
