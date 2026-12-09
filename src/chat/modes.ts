import type { ApprovalsReviewer } from '../protocol/v2/ApprovalsReviewer';
import type { AskForApproval } from '../protocol/v2/AskForApproval';
import type { SandboxMode } from '../protocol/v2/SandboxMode';

export type Mode = 'read-only' | 'write' | 'auto' | 'full-access';
export interface ModeSettings { sandbox: SandboxMode; approvalPolicy: AskForApproval; reviewer: ApprovalsReviewer }
export const MODES: { id: Mode; label: string; description: string; sandbox: SandboxMode; approvalPolicy: AskForApproval; reviewer: ApprovalsReviewer }[] = [
  { id: 'read-only', label: 'Read only', description: 'Read files; ask before additional access', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' },
  { id: 'write', label: 'Write', description: 'Write in this folder; ask you before additional access', sandbox: 'workspace-write', approvalPolicy: 'on-request', reviewer: 'user' },
  { id: 'auto', label: 'Auto', description: 'Write in this folder; Codex AI reviews requests for additional access', sandbox: 'workspace-write', approvalPolicy: 'on-request', reviewer: 'auto_review' },
  { id: 'full-access', label: 'Full access', description: 'Unrestricted filesystem and network access, without asking', sandbox: 'danger-full-access', approvalPolicy: 'never', reviewer: 'user' },
];
export function modePreset(mode: Mode): typeof MODES[number] {
  const preset = MODES.find(preset => preset.id === mode);
  if (!preset) throw new Error('Unknown execution mode.');
  return preset;
}
export function inferMode(sandbox: SandboxMode, approvalPolicy: AskForApproval, reviewer: ApprovalsReviewer): Mode | undefined {
  return MODES.find(preset => preset.sandbox === sandbox && preset.approvalPolicy === approvalPolicy && preset.reviewer === reviewer)?.id;
}
export function modeSettings(mode: Mode): ModeSettings {
  const { sandbox, approvalPolicy, reviewer } = modePreset(mode);
  return { sandbox, approvalPolicy, reviewer };
}
/** Restore this thread's entire mode, without mixing in another chat's defaults. A mix Codex reports (for example
 * read-only + AI review) is never shown or kept (0.5.7): it becomes the mode of its sandbox, and never a more permissive
 * one. The next message sends the complete mode to Codex again. */
export function safeMode(settings: ModeSettings): Mode {
  const exact = inferMode(settings.sandbox, settings.approvalPolicy, settings.reviewer); if (exact) return exact;
  if (settings.sandbox === 'read-only') return 'read-only';
  if (settings.sandbox === 'workspace-write') return settings.reviewer === 'auto_review' ? 'auto' : 'write';
  return settings.approvalPolicy === 'never' ? 'full-access' : 'write';
}
export function restoredMode(settings: ModeSettings): ModeSettings { return modeSettings(safeMode(settings)); }
export function describeMode(settings: ModeSettings, externalSandbox = false): { label: string; tooltip: string } {
  const mode = externalSandbox ? undefined : inferMode(settings.sandbox, settings.approvalPolicy, settings.reviewer);
  const sandbox = externalSandbox ? 'External sandbox' : settings.sandbox === 'read-only' ? 'Read only' : settings.sandbox === 'workspace-write' ? 'Write' : 'Full access';
  const approval = typeof settings.approvalPolicy !== 'string' ? 'Custom approval rules' : ({ 'on-request':'Ask when needed', untrusted:'Ask for untrusted commands', never:'Never ask' } as const)[settings.approvalPolicy];
  const reviewer = settings.reviewer === 'auto_review' ? 'AI review' : 'User review';
  const expectedApproval = settings.sandbox === 'danger-full-access' ? 'never' : 'on-request';
  const extraApproval = settings.approvalPolicy === expectedApproval ? '' : ` + ${approval.toLowerCase()}`;
  const label = mode ? modePreset(mode).label : `${sandbox}${settings.reviewer === 'auto_review' ? ' + AI review' : ''}${extraApproval}`;
  return { label, tooltip: `${label}\nSandbox: ${sandbox}\nApprovals: ${approval}\nReviewer: ${reviewer}${mode ? '' : '\nChoose a mode preset to reset all three settings.'}` };
}
