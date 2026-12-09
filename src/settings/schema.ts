import type {CostRates,UsageWarningLimit} from '../engine/usage';
export const PREFERENCE_DEFAULTS={
 codexPath:'',home:'',defaultModel:'',defaultReasoningEffort:'medium',defaultMode:'read-only',stepsView:'brief',autoTitle:true,autoMemory:false,showReasoning:false,notifyOnFinish:true,
 costRates:{} as CostRates,'usage.warningLimit':null as UsageWarningLimit|null,
 'sound.enabled':false,'sound.onlyWhenHidden':true,'sound.onFinish':'chime','sound.onApproval':'bell','sound.onError':'alert','sound.volume':50,
};
export type Preferences=typeof PREFERENCE_DEFAULTS;
export type PreferenceKey=keyof Preferences;
