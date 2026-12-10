import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PREFERENCE_DEFAULTS,readPreferences,preferenceUpdates,type Preferences} from '../src/settings/preferences';
import {resolvePolicy} from '../src/engine/policy';
import {accountContent} from '../src/ui/accountContent';
import {designModels} from './designFixtures';
const open=resolvePolicy().policy;
const defaults=():Preferences=>structuredClone(PREFERENCE_DEFAULTS);
test('every ordinary manifest setting has an inline preference or an existing policy/auth/sub-agent control',()=>{
 const manifest=JSON.parse(readFileSync('package.json','utf8'));const editable=Object.keys(PREFERENCE_DEFAULTS);
 for(const key of Object.keys(manifest.contributes.configuration.properties)){const name=key.slice(6);assert.ok(editable.includes(name)||name==='maxSubAgents'||name==='forcedLoginMethod'||name.startsWith('policy.'),name);}
 assert.equal(manifest.version,'0.7.7');assert.equal(manifest.contributes.commands.find((entry:{command:string})=>entry.command==='xedoc.account').title,'Xedoc Settings');
});
test('all ordinary preferences accept valid values, including off warnings, optional costs, sounds and paths',()=>{
 const examples:Preferences={...defaults(),codexPath:'/custom/codex',home:'/custom/profile',defaultModel:'gpt-6.2-sol',defaultReasoningEffort:'high',defaultMode:'write',stepsView:'detailed',autoTitle:false,showReasoning:true,notifyOnFinish:false,costRates:{model:{input:1,output:2,cachedInput:0,cacheWriteInput:1}},'usage.warningLimit':{period:'week',tokens:50000},'sound.enabled':true,'sound.onlyWhenHidden':false,'sound.onFinish':'none','sound.onApproval':'custom','sound.onError':'pulse','sound.volume':0};
 for(const [key,value]of Object.entries(examples).filter(([key])=>!['home','showReasoning','costRates'].includes(key)))assert.deepEqual(preferenceUpdates(key,value,defaults(),designModels,open)[key as keyof Preferences],value,key);
 assert.deepEqual(preferenceUpdates('usage.warningLimit',null,defaults(),[],open),{'usage.warningLimit':null});
});
test('invalid and forged values cannot write settings, policy or authentication',()=>{
 for(const [key,value]of [['policy.highestMode','full-access'],['forcedLoginMethod','chatgpt'],['apiKey','secret'],['__proto__',{}],['defaultMode','other'],['attachmentMaxSizeMB',51],['attachmentMaxSizeMB',1.2],['checkpoints.retentionDays',0],['sound.volume',101],['sound.onFinish','unknown'],['autoTitle','false'],['home','relative/path'],['home','/tmp\0bad'],['sound.customFile','/tmp/track.exe'],['secrets.patterns',['[broken']],['costRates',{model:{input:-1,output:2}}],['costRates',{model:{input:2}}],['usage.warningLimit',{period:'day',tokens:0}],['defaultModel','unavailable'],['defaultReasoningEffort','ultra']])assert.throws(()=>preferenceUpdates(key as string,value,defaults(),designModels,open),String(key));
});
test('model and mode defaults respect current IT policy and choose a supported effort when switching models',()=>{
 const policy=resolvePolicy({}, {allowedModels:['gpt-6.2-astra'],highestMode:'read-only'}).policy;
 assert.throws(()=>preferenceUpdates('defaultModel','gpt-6.2-sol',defaults(),designModels,policy),/IT policy/);assert.throws(()=>preferenceUpdates('defaultMode','auto',defaults(),designModels,policy),/IT policy/);
 assert.deepEqual(preferenceUpdates('defaultModel','gpt-6.2-astra',defaults(),designModels,policy),{defaultModel:'gpt-6.2-astra',defaultReasoningEffort:'xhigh'});
});
test('settings render six balanced cards plus the full-width Voice card, with approved controls and plain privacy',()=>{
 const preferences={...defaults(),costRates:{'model"><img src=x>':{input:1,output:2}},'secrets.patterns':['SECRET_[A-Z]+']};
 const html=accountContent({signedIn:false,program:{source:'setting',path:'/long/<codex>'}},{home:'/profile/<xedoc>',configured:0,running:0,preferences,models:designModels,policy:resolvePolicy({}, {allowedModels:['gpt-6.2-astra'],highestMode:'read-only',maxSubAgents:2}).policy});
 assert.equal((html.match(/class="account-card xedoc-card/g)??[]).length,7);assert.ok(html.includes('id="section-voice"'));assert.ok(html.includes('data-action="installVoice"'),'without Xedoc Voice the card offers it');assert.ok(!html.includes('account-nav'));assert.ok(!html.includes('View details'));assert.ok(!html.includes('<img'));assert.ok(html.includes('Set by your IT policy'));assert.ok(!html.includes('data-copy-target="programPath"'));assert.ok(!html.includes('data-copy-target="homePath"'));assert.ok(html.includes('title="/profile/&lt;xedoc&gt;"'));assert.ok(!html.includes('data-add-pattern'));assert.ok(!html.includes('data-add-rate'));assert.ok(!html.includes('section-advanced'));assert.ok(html.includes('No MCP servers configured'));
 for(const key of Object.keys(defaults()).filter(key=>!['costRates','home','showReasoning','usage.warningLimit'].includes(key)))assert.ok(html.includes(`data-setting="${key}"`),key);
});
test('malformed settings remain reviewable and no normalization writes to configuration',()=>{
 let reads=0;const p=readPreferences((key,fallback)=>{reads++;return key==='costRates'?{bad:null}:key==='secrets.patterns'?null:key==='autoTitle'?'no':fallback;});assert.equal(p.autoTitle,true);assert.ok(!Object.hasOwn(p,'secrets.patterns'));assert.deepEqual(p.costRates,{});assert.equal(reads,Object.keys(PREFERENCE_DEFAULTS).length);
 assert.doesNotThrow(()=>accountContent({}, {home:'~/.xedoc',configured:0,running:0,preferences:p}));
});
