import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {AppServerClient} from '../src/backend/rpc';
import {AutoTitles,TITLE_STORAGE_KEY,type AutoTitleActions,type TitleRecord} from '../src/chat/autoTitles';
import {cleanTitle,shortenTitle,firstMessageText,titleModel,TITLE_INSTRUCTION,TITLES_USAGE_ID} from '../src/chat/titles';
import {titleCatalog,titleClientArgs,titleThreadParams,titleTurnParams,TITLE_DISABLED_FEATURES} from '../src/chat/titleClient';
import {ChatService} from '../src/chat/service';
import {ChatRuntime} from '../src/chat/runtime';
import {UsageStore} from '../src/engine/usage';
import {createSecretMasker} from '../src/engine/secrets';
import type {Model} from '../src/protocol/v2/Model';
import {designModels} from './designFixtures';
const models:Model[]=designModels.map((value,index)=>({...value,id:value.model,upgrade:null,upgradeInfo:null,availabilityNux:null,modelSpecialty:null,hidden:false,inputModalities:['text'],supportsPersonality:false,multiAgentVersion:null,additionalSpeedTiers:[],serviceTiers:[],defaultServiceTier:null,availableAccessPrograms:null,isDefault:index===0}));
const model=models[0]!;
function memento(){const values=new Map<string,unknown>();return {values,get:<T>(key:string):T|undefined=>values.get(key) as T|undefined,update:async(key:string,value:unknown)=>{values.set(key,structuredClone(value));}};}
async function until(check:()=>boolean){for(let i=0;i<200&&!check();i++)await delay(5);assert.ok(check(),'expected asynchronous title state');}
function fixture(mode='success'){
 const storage=memento();let enabled=true;let name:string|null=null;let helperCalls=0;let failures=0;let changed=0;let cleaned=0;let authorized=0;
 const calls:{method:string;params:unknown}[]=[];const applied:string[]=[];const usage:{threadId:string;total:number}[]=[];
 const actions:AutoTitleActions={enabled:()=>enabled,authorize:async()=>{authorized++;},models:async()=>models,rates:()=>({}),mask:text=>createSecretMasker(['SECRET_[A-Z]+']).mask(text),
  helper:async()=>{helperCalls++;const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-title-server.mjs'),mode]});const request=client.request.bind(client);client.request=(method,params,response)=>{calls.push({method,params});return request(method,params,response);};return {client,cwd:'/neutral',cleanup:async()=>{cleaned++;}};},
  name:()=>name,apply:async(_id,value)=>{applied.push(value);name=value;},usage:async event=>{usage.push({threadId:event.threadId,total:event.tokenUsage.total.totalTokens});},changed:()=>{changed++;},failure:()=>{failures++;}};
 const titles=new AutoTitles(storage,actions);return {titles,storage,calls,applied,usage,actions,setName:(s:string|null)=>{name=s;},setEnabled:(s:boolean)=>{enabled=s;},counts:()=>({helperCalls,failures,changed,cleaned,authorized})};
}
test('first-line titles collapse whitespace, cut at a word boundary, handle Unicode and keep input sources out of the title',()=>{
 assert.equal(shortenTitle('  Fix   sidebar tabs\nFull second paragraph'),'Fix sidebar tabs');
 const title=shortenTitle('Please implement a better sidebar with feedback for every single chat');assert.equal(title,'Please implement a better sidebar with…');assert.ok(Array.from(title).length<=40);
 assert.equal(shortenTitle('😀'.repeat(50)), '😀'.repeat(39)+'…');assert.equal(shortenTitle(' \n '),'New chat');
 assert.equal(firstMessageText([{type:'text',text:'First request',text_elements:[]},{type:'text',text:'/private/path',text_elements:[{byteRange:{start:0,end:1},placeholder:'File references'}]},{type:'mention',name:'notes.md',path:'/private/notes.md'}]),'First request');
 assert.equal(cleanTitle('"Fix sidebar title feedback."'),'Fix sidebar title feedback');assert.equal(cleanTitle('Title: “Fix the sidebar.”'),'Fix the sidebar');assert.equal(cleanTitle('[REDACTED]'),undefined);assert.ok(cleanTitle('word '.repeat(20))!.length<=50);
});
test('title selection uses configured prices, otherwise the smallest named text model, and its lowest supported effort',()=>{
 const mini={...model,id:'mini',model:'small-mini',hidden:false};const nano={...model,id:'nano',model:'small-nano',hidden:false};
 assert.equal(titleModel([model,mini,nano])!.model.model,'small-nano');
 assert.equal(titleModel([model,mini,nano],{[model.model]:{input:1,output:1},'small-mini':{input:2,output:2}})!.model.model,model.model);
 assert.equal(titleModel([{...mini,hidden:true}]),undefined);assert.equal(titleModel([{...model,inputModalities:['image']}]),undefined);
 assert.equal(titleModel([model])!.effort,'low');
});
test('tool-free helper catalog and CLI overrides use checked-in Codex settings and explicit readonly protocol fields',async()=>{
 const schema=JSON.parse(await readFile('docs/codex-config-0.173.0.schema.json','utf8'));
 const text=JSON.stringify(schema);for(const flag of TITLE_DISABLED_FEATURES)assert.ok(text.includes('"'+flag+'"'),flag);
 const args=titleClientArgs('/neutral/catalog.json',['company.mcp']);assert.ok(args.includes('mcp_servers={"company.mcp"={enabled=false}}'));assert.ok(args.includes('model_catalog_json="/neutral/catalog.json"'));
 const catalog=titleCatalog(model,'low') as {models:Record<string,unknown>[]};assert.equal(catalog.models[0]!.shell_type,'disabled');assert.equal(catalog.models[0]!.apply_patch_tool_type,null);assert.deepEqual(catalog.models[0]!.experimental_supported_tools,[]);
 assert.equal(titleThreadParams(model.model,'low','/neutral').ephemeral,true);assert.equal(titleTurnParams('hidden',model.model,'low','request').effort,'low');
});
test('one hidden helper request masks and limits the prompt, stores its cleaned title, and records only Titles usage',async()=>{
 const f=fixture();try{
  await f.titles.first('chat','SECRET_PASSWORD '+ 'words '.repeat(300));await f.titles.first('chat','Do not retry');
  assert.deepEqual(f.applied,['Fix sidebar title feedback']);assert.equal(f.counts().helperCalls,1);assert.equal(f.counts().authorized,2);assert.equal(f.counts().cleaned,1);
  const start=f.calls.find(call=>call.method==='turn/start')!.params as {input:{text:string}[];effort:string};const input=start.input[0]!.text;
  assert.ok(input.startsWith(TITLE_INSTRUCTION));assert.ok(!input.includes('SECRET_PASSWORD'));assert.ok(input.includes('[REDACTED]'));assert.ok(input.length<=TITLE_INSTRUCTION.length+1030);
  assert.deepEqual(f.usage,[{threadId:TITLES_USAGE_ID,total:32}]);assert.equal(f.calls.filter(call=>call.method==='turn/start').length,1);
  const stored=JSON.stringify(f.storage.values.get(TITLE_STORAGE_KEY));assert.ok(!stored.includes('words '));assert.ok(!stored.includes('SECRET_PASSWORD'));
  const reopened=new AutoTitles(f.storage,f.actions);await reopened.first('chat','No repeat');assert.equal(f.counts().helperCalls,1);reopened.dispose();
 }finally{f.titles.dispose();}
});
test('autoTitle off and pre-existing custom names never create title requests',async()=>{
 const f=fixture();try{f.setEnabled(false);await f.titles.first('chat','Request');assert.equal(f.counts().helperCalls,0);f.setEnabled(true);f.setName('My exact name');await f.titles.first('other','Request');assert.equal(f.counts().helperCalls,0);}finally{f.titles.dispose();}
});
test('user rename while the helper is running wins, including an external name change',async()=>{
 for(const external of [false,true]){const f=fixture('delay');try{
  const pending=f.titles.first('chat','Improve sidebar');await until(()=>f.calls.some(call=>call.method==='turn/start'));
  if(external){f.setName('External name');f.titles.observeName('chat','External name');}else await f.titles.rename('chat','My chosen name',async()=>{f.setName('My chosen name');});
  await pending;assert.deepEqual(f.applied,[]);assert.equal((f.storage.get<Record<string,TitleRecord>>(TITLE_STORAGE_KEY))!.chat!.source,'user');
 }finally{f.titles.dispose();}}
});
test('rename serialized after an already-dispatched automatic name remains the final backend name',async()=>{
 const f=fixture();let applied=false;let release=()=>{};const gate=new Promise<void>(r=>{release=r;});const names:string[]=[];
 f.actions.apply=async(_id,name)=>{applied=true;await gate;names.push(name);f.setName(name);};
 try{const pending=f.titles.first('chat','Improve sidebar');await until(()=>applied);const rename=f.titles.rename('chat','User final name',async()=>{names.push('User final name');f.setName('User final name');});release();await Promise.all([pending,rename]);assert.deepEqual(names,['Fix sidebar title feedback','User final name']);}finally{f.titles.dispose();}
});
test('helper failures and unexpected tools retain the fallback and never retry',async()=>{
 for(const mode of ['error','tool']){const f=fixture(mode);try{await f.titles.first('chat','Request');await f.titles.first('chat','Request');assert.deepEqual(f.applied,[]);assert.equal(f.counts().helperCalls,1);assert.equal(f.counts().failures,1);assert.equal(f.counts().cleaned,1);}finally{f.titles.dispose();}}
});
test('deletion or disabling titles during a request prevents its name from being applied',async()=>{
 for(const remove of [true,false]){const f=fixture('delay');try{const pending=f.titles.first('chat','Request');await until(()=>f.calls.some(call=>call.method==='turn/start'));if(remove)f.titles.forget('chat');else f.setEnabled(false);await pending;assert.deepEqual(f.applied,[]);}finally{f.titles.dispose();}}
});
test('existing-chat hover metadata is read without generating titles or persisting the first message',async()=>{
 const f=fixture();try{let calls=0;f.titles.prime(['old','old2'],async id=>{calls++;return 'Full first message for '+id;});await until(()=>f.titles.firstMessages.size===2);f.titles.prime(['old'],async()=>{throw new Error('must be cached');});assert.equal(calls,2);assert.equal(f.counts().helperCalls,0);assert.equal(f.storage.values.size,0);}finally{f.titles.dispose();}
});
test('first accepted user input immediately supplies a short name once; user names remain untouched on later turns',async()=>{
 const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow-m3']});const service=new ChatService(client,()=>({model:'',effort:'medium',sandbox:'read-only',approvalPolicy:'on-request',reviewer:'user'}));
 try{const state=await service.newChat('/workspace');const first:string[]=[];service.on('firstMessage',(_id:string,text:string)=>first.push(text));const request='Implement a much shorter and clearer sidebar title for every chat\nFull details';await service.send(state.id,request);await service.waitIdle(state.id);assert.equal(state.title,shortenTitle(request));assert.equal(state.firstMessage,request);assert.deepEqual(first,[request]);await client.request('thread/name/set',{threadId:state.id,name:'User name'});await service.send(state.id,'Second message');await service.waitIdle(state.id);assert.equal(state.title,'User name');assert.equal(first.length,1);assert.equal(service.chats.size,1);}finally{service.dispose();}
});
test('title usage is durable and included in totals but excluded from a user chat',async()=>{
 const folder=await mkdtemp(resolve('.test-build/title-usage-'));const storage=memento();const usage=new UsageStore(storage);const runtime=new ChatRuntime(folder,usage,()=>30,()=>{},()=>{},async()=>{});
 try{const event={threadId:'hidden',turnId:'title-turn',tokenUsage:{total:{totalTokens:32,inputTokens:24,outputTokens:8,cachedInputTokens:0,cacheWriteInputTokens:0,reasoningOutputTokens:0},last:{totalTokens:32,inputTokens:24,outputTokens:8,cachedInputTokens:0,cacheWriteInputTokens:0,reasoningOutputTokens:0},modelContextWindow:1000}};await runtime.externalUsage(TITLES_USAGE_ID,event,model.model);await runtime.externalUsage(TITLES_USAGE_ID,event,model.model);assert.equal(usage.summary().all.totalTokens,32);assert.equal(usage.summary({threadId:'user-chat'}).all.totalTokens,0);assert.equal(usage.summary({threadId:TITLES_USAGE_ID}).all.totalTokens,32);assert.equal(new UsageStore(storage).summary().all.totalTokens,32);}finally{runtime.abort();await rm(folder,{recursive:true,force:true});}
});

test('a changed IT policy fails before either helper thread or turn starts',async()=>{
 const f=fixture();f.actions.authorize=async()=>{throw new Error('Blocked by IT policy');};
 try{await f.titles.first('chat','Request');assert.deepEqual(f.calls,[]);assert.deepEqual(f.applied,[]);assert.equal(f.counts().failures,1);assert.equal(f.counts().cleaned,1);}finally{f.titles.dispose();}
});
