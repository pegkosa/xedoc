export const SOUND_CHOICES = ['none', 'chime', 'bell', 'soft', 'pulse', 'alert', 'custom'] as const;
export type SoundChoice = typeof SOUND_CHOICES[number];
export type SoundEvent = 'finish' | 'approval' | 'error';
export interface SoundSettings { enabled: boolean; onFinish: SoundChoice; onApproval: SoundChoice; onError: SoundChoice; customFile: string; volume: number; onlyWhenHidden: boolean }
export function soundSettings(value: Partial<SoundSettings>): SoundSettings {
  const choice = (candidate: unknown, fallback: SoundChoice): SoundChoice => SOUND_CHOICES.includes(candidate as SoundChoice) ? candidate as SoundChoice : fallback;
  return { enabled: value.enabled === true, onFinish: choice(value.onFinish, 'chime'), onApproval: choice(value.onApproval, 'bell'), onError: choice(value.onError, 'alert'), customFile: typeof value.customFile === 'string' ? value.customFile : '', volume: Math.max(0, Math.min(100, typeof value.volume === 'number' && Number.isFinite(value.volume) ? value.volume : 50)), onlyWhenHidden: value.onlyWhenHidden !== false };
}
export function soundFor(settings: SoundSettings, event: SoundEvent, visible: boolean): SoundChoice {
  if (!settings.enabled || (settings.onlyWhenHidden && visible)) return 'none';
  return event === 'finish' ? settings.onFinish : event === 'approval' ? settings.onApproval : settings.onError;
}
