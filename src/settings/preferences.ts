import {isAbsolute} from 'node:path';
import type {ModelChoice} from '../chat/settings';
import {MODES,type Mode} from '../chat/modes';
import {SOUND_CHOICES} from '../chat/sounds';
import {isModelAllowed,isModeAllowed,type EffectivePolicy} from '../engine/policy';
import type {UsageWarningLimit} from '../engine/usage';
import {PREFERENCE_DEFAULTS,type Preferences,type PreferenceKey} from './schema';
export {PREFERENCE_DEFAULTS,type Preferences,type PreferenceKey} from './schema';
export function readPreferences(get:(key:string,fallback:unknown)=>unknown):Preferences {
 const values=Object.fromEntries(Object.entries(PREFERENCE_DEFAULTS).map(([key,fallback])=>{
  let value=get(key,structuredClone(fallback));
  if(typeof fallback==='string'||typeof fallback==='boolean')value=typeof value===typeof fallback?value:fallback;
  if(typeof fallback==='number')value=typeof value==='number'&&Number.isFinite(value)?value:fallback;
  if(key==='costRates')value=value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).filter(([,rate])=>rate&&typeof rate==='object'&&!Array.isArray(rate))):{};
  if(key==='usage.warningLimit'){const warning=value as UsageWarningLimit|null;value=warning&&['day','week'].includes(warning.period)&&Number.isSafeInteger(warning.tokens)&&warning.tokens>0?warning:null;}
  return [key,value];
 }));return values as Preferences;
}
/** The page can edit user preferences, never policy or authentication. Revalidate every packet on the host. */
export function preferenceUpdates(key:string,value:unknown,current:Preferences,models:ModelChoice[],policy:EffectivePolicy):Partial<Preferences> {
 if(['home','showReasoning','costRates'].includes(key))throw new Error('This administrator setting is available only in VS Code settings.');
 if(!Object.hasOwn(PREFERENCE_DEFAULTS,key))throw new Error('This setting cannot be changed from this page.');
 const fail=(message:string):never=>{throw new Error(message);};
 const integer=(min:number,max=Number.MAX_SAFE_INTEGER)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=min&&value<=max||fail(`Enter a whole number from ${min} to ${max===Number.MAX_SAFE_INTEGER?'the supported maximum':max}.`);
 const choices=(options:readonly string[])=>typeof value==='string'&&options.includes(value)||fail('Choose one of the available values.');
 if(typeof PREFERENCE_DEFAULTS[key as PreferenceKey]==='boolean'&&typeof value!=='boolean')fail('Choose on or off.');
 if(['home','codexPath','sound.customFile'].includes(key)){
  if(typeof value!=='string'||value.includes('\0')||value!==value.trim())fail('Enter a path without leading or trailing spaces.');
  if(value&&!isAbsolute(value as string))fail('Enter an absolute path on the workspace host, or leave it empty.');
  if(key==='sound.customFile'&&value&&!/\.(wav|mp3|ogg)$/i.test(value as string))fail('Choose a .wav, .mp3 or .ogg sound file.');
 }
 if(key==='defaultMode'){choices(MODES.map(mode=>mode.id));if(!isModeAllowed(policy,value as Mode))fail('Set by your IT policy: choose a permitted mode.');}
 if(key==='defaultModel'){
  if(typeof value!=='string'||value!==value.trim())fail('Enter a model identifier.');
  if(!isModelAllowed(policy,value as string))fail('Set by your IT policy: choose a permitted model.');
  const selected=models.find(model=>model.model===value)||(!value?models[0]:undefined);
  if(value&&models.length&&!selected)fail('Choose a model available in the Codex catalog.');
  const effort=current.defaultReasoningEffort!=='Codex default'&&selected&&!selected.supportedReasoningEfforts.some(item=>item.reasoningEffort===current.defaultReasoningEffort)?selected.defaultReasoningEffort:current.defaultReasoningEffort;
  return {defaultModel:value as string,defaultReasoningEffort:effort};
 }
 if(key==='defaultReasoningEffort'){
  const selected=models.find(model=>model.model===current.defaultModel)||models[0];
  choices(['Codex default',...selected?.supportedReasoningEfforts.map(item=>item.reasoningEffort)??['none','minimal','low','medium','high','xhigh']]);
 }
 if(key==='stepsView')choices(['brief','detailed']);
 if(key==='sound.volume')integer(0,100);
 if(['sound.onFinish','sound.onApproval','sound.onError'].includes(key))choices(SOUND_CHOICES);
 if(key==='costRates'){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>100)fail('Enter prices for up to 100 models.');
  for(const [model,rate]of Object.entries(value as object)){
   if(!model.trim()||model!==model.trim()||!rate||typeof rate!=='object'||Array.isArray(rate))fail('Each price needs a model id and input/output rates.');
   const entry=rate as Record<string,unknown>;
   if(!Object.hasOwn(entry,'input')||!Object.hasOwn(entry,'output')||Object.entries(entry).some(([field,n])=>!['input','output','cachedInput','cacheWriteInput'].includes(field)||typeof n!=='number'||!Number.isFinite(n)||n<0))fail('Prices must be nonnegative numbers; input and output are required.');
  }
 }
 if(key==='usage.warningLimit'&&value!==null){const warning=value as UsageWarningLimit;if(!warning||typeof warning!=='object'||!['day','week'].includes(warning.period)||!Number.isSafeInteger(warning.tokens)||warning.tokens<1||Object.keys(warning).some(key=>!['period','tokens'].includes(key)))fail('Choose Off, or a positive whole day/week token amount.');}
 return {[key]:value};
}
