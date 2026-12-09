import {escapeHtml as e} from './escape';
import {icon} from './icons';
import {PREFERENCE_DEFAULTS,type Preferences} from '../settings/schema';
import {MODES} from '../chat/modes';
import {SOUND_CHOICES} from '../chat/sounds';
import type {ModelChoice} from '../chat/settings';
import type {EffectivePolicy} from '../engine/policy';
export interface SettingsControls {preferences?:Preferences;models?:ModelChoice[];policy?:EffectivePolicy;workspaceOverrides?:string[];soundFiles?:Partial<Record<string,string>>}
export const preferenceId=(key:string):string=>'pref-'+key.replaceAll('.','-');
export const policyNote=(detail=''):string=>`<p class="note policy-note">${icon('lock')}<span>Set by your IT policy${detail?': '+e(detail):''}</span></p>`;
const field=(key:string,label:string,control:string,note='')=>`<div class="setting-field"><label for="${preferenceId(key)}">${label}</label>${control}${note?`<p class="note">${note}</p>`:''}</div>`;
const data=(key:string)=>`id="${preferenceId(key)}" data-setting="${key}"`;
const select=(key:string,value:string,options:readonly (readonly [string,string])[],disabled=false)=>`<select ${data(key)}${disabled?' disabled':''}>${options.map(([v,label])=>`<option value="${e(v)}"${v===value?' selected':''}>${e(label)}</option>`).join('')}</select>`;
const input=(key:string,value:string|number,type='text',extra='')=>`<input ${data(key)} type="${type}" value="${e(String(value))}" ${extra}>`;
const toggle=(key:string,label:string,checked:boolean)=>`<label class="checkbox-row" for="${preferenceId(key)}"><input ${data(key)} type="checkbox" role="switch"${checked?' checked':''}><span>${label}</span></label>`;
const prefs=(d:SettingsControls)=>d.preferences??PREFERENCE_DEFAULTS;
export function chatDefaultControls(d:SettingsControls):string {
 const p=prefs(d),models=d.models??[],allowed=d.policy?.allowedModels;
 const list=models.filter(model=>allowed==null||allowed.includes(model.model));
 const model=allowed!=null&&!allowed.includes(p.defaultModel)?allowed[0]??'':p.defaultModel;
 const options:[string,string][]=[...(allowed==null?[['','Codex default'] as [string,string]]:[]),...list.map(model=>[model.model,model.displayName] as [string,string])];
 if(model&&!options.some(([id])=>id===model))options.push([model,model]);
 const modelControl=models.length||allowed!=null?select('defaultModel',model,options.length?options:[['','No permitted models']],allowed?.length===0||allowed?.length===1):input('defaultModel',model,'text','placeholder="Codex default" spellcheck="false"');
 const selected=models.find(item=>item.model===model)??models[0];const efforts=selected?.supportedReasoningEfforts.map(item=>[item.reasoningEffort,item.reasoningEffort] as [string,string])??['none','minimal','low','medium','high','xhigh'].map(item=>[item,item] as [string,string]);
 efforts.unshift(['Codex default','Codex default']);
 const effort=efforts.some(([value])=>value===p.defaultReasoningEffort)?p.defaultReasoningEffort:selected?.defaultReasoningEffort??'medium';
 const cap=d.policy?.highestMode??'full-access';const modes=MODES.slice(0,MODES.findIndex(mode=>mode.id===cap)+1);const current=modes.some(mode=>mode.id===p.defaultMode)?p.defaultMode:cap;
 return `<p class="description">Changes apply to new chats.</p>${field('defaultModel','Default model',modelControl)}${allowed!=null?policyNote('permitted models only'):''}${field('defaultReasoningEffort','Reasoning effort',select('defaultReasoningEffort',effort,efforts),effort!==p.defaultReasoningEffort?`${e(effort)} (model default)`:'')}${field('defaultMode','Default mode',select('defaultMode',current,modes.map(mode=>[mode.id,mode.label]),cap==='read-only'),'Read only is the safe default. Mode is never inherited.')}${cap!=='full-access'?policyNote('maximum '+(MODES.find(mode=>mode.id===cap)?.label??cap)):''}${field('stepsView','Steps view',select('stepsView',p.stepsView,[['brief','Brief'],['detailed','Detailed']]))}${toggle('autoTitle','Generate automatic short titles',p.autoTitle)}<p class="note">One small extra API request per new chat. Usage appears as Titles.</p>${toggle('autoMemory','Automatic memory',p.autoMemory)}<p class="note">Codex reads your recent chats in the background and gives new chats a short summary. Extra API requests, not counted in Usage. Starts when Codex restarts. /memory shows your rules.</p>${toggle('notifyOnFinish','Notify when a hidden chat finishes',p.notifyOnFinish)}`;
}
export function usagePreferenceControls(d:SettingsControls):string {
 const warning=prefs(d)['usage.warningLimit'];
 return `<div class="setting-field" data-setting-group="usage.warningLimit"><label for="settingsWarning">Token warning</label><div class="warning-controls"><select id="settingsWarning"><option value="off"${!warning?' selected':''}>Off</option><option value="day"${warning?.period==='day'?' selected':''}>Per day</option><option value="week"${warning?.period==='week'?' selected':''}>Per week</option></select><input id="settingsWarningTokens" type="number" min="1" step="1" aria-label="Token warning amount" value="${warning?.tokens??100000}"${warning?'':' disabled'}></div><p class="note">Off by default. Notifications never block a chat.</p></div>`;
}
export function soundPreferenceControls(d:SettingsControls):string {
 const p=prefs(d);return `<p class="description">Sounds play on your PC, including WSL/SSH.</p>${toggle('sound.enabled','Enable sounds',p['sound.enabled'])}<div class="sound-events">${['onFinish','onApproval','onError'].map((event,index)=>{const file=d.soundFiles?.[event],key='sound.'+event,label=['Turn finished','Approval needed','Error'][index]!;return `<div class="sound-setting"><label for="${preferenceId(key)}">${label}</label>${select(key,p[key as 'sound.onFinish'],SOUND_CHOICES.map(choice=>[choice,choice==='custom'?'Custom file…':choice.charAt(0).toUpperCase()+choice.slice(1)]))}<button type="button" data-action="testSound" data-value="${event}" aria-label="Test ${['turn finished','approval','error'][index]} sound">${icon('play')} Test</button>${file?`<p class="note custom-sound-name" data-sound-file="${event}" title="${e(file)}">${e(file.split(/[\\/]/).pop()||file)}</p>`:''}</div>`;}).join('')}</div>${field('sound.volume','Volume (%)',input('sound.volume',p['sound.volume'],'number','min="0" max="100" step="1"'))}${toggle('sound.onlyWhenHidden','Only when the chat tab is not visible',p['sound.onlyWhenHidden'])}<p class="note">Custom file… opens a WAV, MP3 or OGG picker (up to 10 MB). Test works with sounds off.</p>`;
}
