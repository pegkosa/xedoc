import type { Model } from '../protocol/v2/Model';
import type { ChatSettings } from './state';
import { inferMode, modeSettings, type Mode } from './modes';

export type ModelChoice = Pick<Model, 'model' | 'displayName' | 'description' | 'supportedReasoningEfforts' | 'defaultReasoningEffort'>;
export function effectiveSettings(settings: ChatSettings, models: Model[]): ChatSettings {
  const selected = settings.model ? models.find(model => model.model === settings.model || model.id === settings.model) : models.find(model => model.isDefault) ?? models[0];
  if (!selected) throw new Error('The selected model is not available. Choose a model from the model menu or update xedoc.defaultModel.');
  const supported = selected.supportedReasoningEfforts.some(option => option.reasoningEffort === settings.effort);
  const effort = supported ? settings.effort : selected.defaultReasoningEffort;
  if (!effort?.trim()) throw new Error('Codex did not report an explicit reasoning effort for this model. Refresh the backend model list.');
  return { ...settings, model: selected.model, effort, effortFromModelDefault: !supported || !!settings.effortFromModelDefault && effort === selected.defaultReasoningEffort };
}
export function newChatSettings(defaults: ChatSettings, mode: Mode = inferMode(defaults.sandbox, defaults.approvalPolicy, defaults.reviewer) ?? 'read-only'): ChatSettings {
  return { ...defaults, model: defaults.model, effort: defaults.effort || 'Codex default', effortFromModelDefault: !!defaults.effortFromModelDefault, ...modeSettings(mode) };
}
export function effortLabel(settings: Pick<ChatSettings, 'effort' | 'effortFromModelDefault'>): string {
  return `${settings.effort || 'Resolving effort…'}${settings.effortFromModelDefault ? ' (model default)' : ''}`;
}
