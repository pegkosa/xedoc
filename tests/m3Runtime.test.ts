import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile,rm } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import type { ChatState } from '../src/chat/state';
import type { SandboxPolicy } from '../src/protocol/v2/SandboxPolicy';
import { ChatService } from '../src/chat/service';
import { ChatRuntime } from '../src/chat/runtime';
import { UsageStore,emptyTokenUsage } from '../src/engine/usage';
import { HostPolicy } from '../src/engine/hostPolicy';
import { createSecretMasker } from '../src/engine/secrets';
import { maskDisplay } from '../src/engine/display';
import { designChat } from './designFixtures';
import { exportChatMarkdown } from '../src/engine/export';
import type { UserInput } from '../src/protocol/v2/UserInput';
// Keep disposable non-Git folders from discovering the containing checkout.
process.env.GIT_CEILING_DIRECTORIES=resolve('.test-build');
function usage(){const saved=new Map<string,unknown>();return new UsageStore({get:<T>(key:string)=>saved.get(key) as T|undefined,update:async(key,value)=>{saved.set(key,structuredClone(value));}});}
async function root(){const folder=await mkdtemp(resolve('.test-build/m3-ui-'));const work=join(folder,'work');await mkdir(work);return {folder,work,storage:join(folder,'storage')};}
const defaults=()=>({model:'',effort:'medium',sandbox:'read-only' as const,approvalPolicy:'on-request' as const,reviewer:'user' as const});
const delay=(ms:number)=>new Promise(done=>setTimeout(done,ms));
async function until(condition:()=>boolean){const deadline=Date.now()+4000;while(!condition()){if(Date.now()>deadline)throw new Error('Timed out waiting for fixture');await delay(10);}}

test('actual turns and queued messages register usage and finish in order; no folder snapshot is made (0.5.4)',async()=>{
  const f=await root();const ledger=usage();const logs:string[]=[];const runtime=new ChatRuntime(f.storage,ledger,()=>30,()=>{},()=>{},async()=>{});
  const originalFinish=runtime.finish.bind(runtime);runtime.finish=async(state,turn)=>{logs.push('finishing');await delay(30);await originalFinish(state,turn);logs.push('finished');};
  const originalBefore=runtime.before.bind(runtime);runtime.before=async state=>{logs.push('capture');await originalBefore(state);};
  const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow-m3']});
  const service=new ChatService(client,defaults,runtime);let requests=0;const request=client.request.bind(client);client.request=async(method,params,response)=>{if(method==='turn/start'){logs.push('rpc');await writeFile(join(f.work,'code.txt'),`after ${++requests}\n`);}return request(method,params,response);};
  try{
    await writeFile(join(f.work,'code.txt'),'before\n');const state=await service.newChat(f.work);let complete=0;service.on('turnFinished',()=>complete++);
    await service.send(state.id,'first');await service.send(state.id,'second');await until(()=>complete===2);
    assert.deepEqual(logs,['capture','rpc','finishing','finished','capture','rpc','finishing','finished']);
    const store=await runtime.store(f.work);assert.equal((await store.list(state.id)).length,0,'no snapshot: Edit and undo changes uses Codex file-change reports');
    assert.equal(ledger.summary().all.totalTokens,200);assert.equal(ledger.snapshot().turns.length,2);assert.equal(state.changedFiles?.['turn-1'],undefined,'the chat shows Codex file-change rows instead');
    assert.equal(await readFile(join(f.work,'code.txt'),'utf8'),'after 2\n');
  }finally{service.dispose();await rm(f.folder,{recursive:true,force:true});}
});

test('0.8.0: two chats in one folder send at the same time; a failing start still prevents the RPC',async()=>{
  const f=await root();const runtime=new ChatRuntime(f.storage,usage(),()=>30,()=>{},()=>{},async()=>{});
  const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow-m3']});const service=new ChatService(client,defaults,runtime);
  let calls=0;const request=client.request.bind(client);client.request=(method,params,response)=>{if(method==='turn/start')calls++;return request(method,params,response);};
  try{
    const a=await service.newChat(f.work),b=await service.newChat(f.work);await service.send(a.id,'slow');const pending=service.send(b.id,'second');await delay(15);assert.equal(calls,2,'the second chat does not wait for the first');await pending;await service.waitIdle(b.id);assert.equal(calls,2);
    runtime.before=async()=>{throw new Error('Checkpoint storage is full.');};await assert.rejects(service.send(b.id,'must not send'),/storage is full/);assert.equal(calls,2);assert.equal(b.queuePaused,true);
  }finally{service.dispose();await rm(f.folder,{recursive:true,force:true});}
});

test('unknown historical usage is not charged with an invented empty baseline',async()=>{
  const f=await root();const ledger=usage();const notices:string[]=[];const runtime=new ChatRuntime(f.storage,ledger,()=>30,()=>{},text=>notices.push(text),async()=>{});
  try{const state={...designChat(),cwd:f.work,tokenUsage:undefined};await runtime.before(state);await runtime.started(state,'future');await runtime.usage(state,{threadId:state.id,turnId:'future',tokenUsage:{total:{...emptyTokenUsage(),totalTokens:200,inputTokens:200},last:emptyTokenUsage(),modelContextWindow:1000}});await runtime.finish(state,{id:'future',status:'completed',items:[],itemsView:'full',error:null,startedAt:1,completedAt:2,durationMs:1,rootTurnId:null});assert.equal(ledger.summary().all.totalTokens,0);assert.match(notices[0]!,/baseline/);}finally{runtime.abort();await rm(f.folder,{recursive:true,force:true});}
});

test('protected policy wins over user/workspace choices, checks real scope, and fails closed if removed or malformed',async()=>{
  const f=await root();const path=join(f.folder,'managed.json');
  const config={get:<T>(_key:string,fallback:T):T=>fallback,inspect:<T>(key:string)=>({globalValue:(key==='policy.highestMode'?'full-access':undefined) as T|undefined,workspaceValue:['blocked'] as T})};
  const policy=new HostPolicy(()=>config,()=>[f.work],path);
  try{
    await writeFile(path,JSON.stringify({allowedModels:['approved'],highestMode:'write',maxSubAgents:2,disableExport:true,lockAnalyticsOff:true}));
    const resolved=await policy.refresh({model:'blocked',mode:'full-access',maxSubAgents:12});assert.equal(resolved.model,'approved');assert.equal(resolved.mode,'write');assert.equal(resolved.maxSubAgents,2);assert.equal(resolved.exportEnabled,false);
    const state:ChatState={...designChat(),cwd:f.work,settings:{...defaults(),model:'blocked'}};await assert.rejects(policy.authorize(state,'turn'),/IT policy/);
    state.settings.model='approved';await policy.authorize(state,'new');assert.equal(state.sandboxPolicy.type,'readOnly');
    state.settings={...state.settings,sandbox:'workspace-write'};await policy.authorize(state,'turn');const sandbox=state.sandboxPolicy as SandboxPolicy;assert.equal(sandbox.type,'workspaceWrite');if(sandbox.type==='workspaceWrite'){assert.deepEqual(sandbox.writableRoots,[f.work]);assert.equal(sandbox.excludeSlashTmp,true);}
    state.cwd=f.folder;await assert.rejects(policy.authorize(state,'turn'),/outside|IT policy/);
    await writeFile(path,'{bad json');await assert.rejects(policy.refresh(),/Invalid/);await rm(path);await assert.rejects(policy.refresh(),/Cannot read/);
  }finally{await rm(f.folder,{recursive:true,force:true});}
});

test('display copies mask accumulated output, filenames, errors and previews without changing history; exports omit generated reference paths',()=>{
  const masker=createSecretMasker(['COMPANY_[A-Z]+']);const raw={title:'COMPANY_TITLE',rows:[{text:'password="hidden password"\nBearer abcdefghijklmnop\nsk-proj-abcdefghijklmnopqrstuvwxyz',title:'COMPANY_TOOL'}],error:'COMPANY_ERROR'};
  const display=maskDisplay(raw,masker);assert.ok(!JSON.stringify(display).includes('abcdefghijkl'));assert.ok(!JSON.stringify(display).includes('COMPANY_'));assert.equal(raw.title,'COMPANY_TITLE');
  const input:UserInput={type:'text',text:'Attached references: /private/secret-directory/file.txt',text_elements:[{byteRange:{start:0,end:1},placeholder:'File references'}]};
  const markdown=exportChatMarkdown({title:'Example',turns:[{items:[{type:'userMessage',id:'user',clientId:null,content:[input,{type:'mention',name:'file.txt',path:'/private/secret-directory/file.txt'}]}]}]});assert.ok(!markdown.includes('/private/'));assert.match(markdown,/file.txt/);
});

test('Plan dispatch uses the official collaboration mode and read-only preset; Do it restores the own previous mode',async()=>{
  const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow-m3']});const service=new ChatService(client,defaults);const inputs:unknown[]=[];
  const request=client.request.bind(client);client.request=(method,params,response)=>{if(method==='turn/start')inputs.push(params);return request(method,params,response);};
  try{const state=await service.newChat('/workspace');service.setMode(state.id,'write');service.setPlan(state.id);await service.send(state.id,'Make a plan');assert.equal(state.settings.sandbox,'read-only');const first=inputs[0] as {collaborationMode:{mode:string};sandboxPolicy:{type:string}};assert.equal(first.collaborationMode.mode,'plan');assert.equal(first.sandboxPolicy.type,'readOnly');await service.doPlan(state.id);assert.equal(state.settings.sandbox,'workspace-write');assert.equal((inputs[1] as {collaborationMode:{mode:string}}).collaborationMode.mode,'default');assert.equal(state.plan,undefined);}finally{service.dispose();}
});

test('failed usage writes keep a private retry journal, finish the turn, and recover without counting twice',async()=>{
  const f=await root();let fail=true;const saved=new Map<string,unknown>();const ledger=new UsageStore({get:<T>(key:string)=>saved.get(key) as T|undefined,update:async(key,value)=>{if(fail)throw new Error('Memento write failed');saved.set(key,structuredClone(value));}});
  const runtime=new ChatRuntime(f.storage,ledger,()=>30,()=>{},()=>{},async()=>{});const state:ChatState={...designChat(),cwd:f.work,rows:[],newThread:true,tokenUsage:undefined};
  const total={...emptyTokenUsage(),totalTokens:100,inputTokens:80,outputTokens:20};
  try{
    await runtime.before(state);await assert.rejects(runtime.started(state,'turn'),/Memento/);await assert.rejects(runtime.usage(state,{threadId:state.id,turnId:'turn',tokenUsage:{total,last:total,modelContextWindow:1000}}),/Memento/);
    await assert.rejects(runtime.finish(state,{id:'turn',status:'completed',items:[],itemsView:'full',error:null,startedAt:1,completedAt:2,durationMs:1,rootTurnId:null}),/Retry saving usage/);
    assert.equal(runtime.hasPendingUsage,true);
    fail=false;await runtime.retryUsage();assert.equal(ledger.summary().all.totalTokens,100);assert.equal(runtime.hasPendingUsage,false);await runtime.retryUsage();assert.equal(ledger.summary().all.totalTokens,100);
  }finally{runtime.abort();await rm(f.folder,{recursive:true,force:true});}
});

test('Usage renders engine amounts, optional warning off and real price gaps',async()=>{
  const {usagePageContent}=await import('../src/ui/m3Pages');const ledger=usage();const totals={...emptyTokenUsage(),inputTokens:80,outputTokens:20,totalTokens:100};const now=new Date();
  await ledger.beginTurn('chat','turn',{baseline:emptyTokenUsage(),model:'unpriced',at:now});await ledger.record({threadId:'chat',turnId:'turn',tokenUsage:{total:totals,last:totals,modelContextWindow:1000}},{source:'live',at:now});
  const html=usagePageContent({summary:ledger.summary({now,threadId:'chat'}),zone:'local',threadId:'chat',chats:[{id:'chat',title:'<Private chat>'}],warning:null});
  for(const period of ['today','week','month']){
    const content=html.match(new RegExp(`id="period-${period}">([\\s\\S]*?)</dl>`))?.[1];assert.ok(content,period);
    assert.match(content,/<strong class="metric-amount">100<\/strong>/);assert.match(content,/<dt>Input<\/dt><dd>80<\/dd>/);assert.match(content,/<dt>Output<\/dt><dd>20<\/dd>/);assert.doesNotMatch(content,/Estimated cost/);
  }
  assert.match(html,/value="off" selected/);assert.ok(!/progressbar|<progress|<meter/.test(html));assert.ok(html.includes('&lt;Private chat&gt;'));assert.ok(html.includes('Workspace host time'));
});

test('historical sends establish the real warm-resume usage baseline before capture instead of charging accumulated totals',async()=>{
  const f=await root();const ledger=usage();const runtime=new ChatRuntime(f.storage,ledger,()=>30,()=>{},()=>{},async()=>{});const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow-m3']});const service=new ChatService(client,defaults,runtime);
  const methods:{method:string;params:unknown}[]=[];const request=client.request.bind(client);client.request=(method,params,response)=>{methods.push({method,params});return request(method,params,response);};
  try{const state=await service.newChat(f.work);await service.send(state.id,'first');await service.waitIdle(state.id);state.tokenUsage=undefined;state.newThread=false;methods.length=0;
    await service.send(state.id,'after reopening');await service.waitIdle(state.id);const resume=methods.findIndex(item=>item.method==='thread/resume'&&(item.params as {excludeTurns:boolean}).excludeTurns===false);assert.ok(resume>=0);assert.ok(resume<methods.findIndex(item=>item.method==='turn/start'));assert.equal(ledger.summary().all.totalTokens,200);
    client.emit('notification',{method:'thread/tokenUsage/updated',params:{threadId:state.id,turnId:'turn-1',tokenUsage:{total:{...emptyTokenUsage(),totalTokens:9999,inputTokens:9999},last:emptyTokenUsage(),modelContextWindow:10000}}});assert.equal(service.chats.get(state.id)?.tokenUsage?.total.totalTokens,200);assert.equal(ledger.summary().all.totalTokens,200);
  }finally{service.dispose();await rm(f.folder,{recursive:true,force:true});}
});

test('changing retention prunes cached stores and diff snapshots only after active folder work releases its lease',async()=>{
 const f=await root();let days=30;const runtime=new ChatRuntime(f.storage,usage(),()=>days,()=>{},()=>{},async()=>{});
 try{const store=await runtime.store(f.work);await writeFile(join(f.work,'old.txt'),'old');const old=await store.create({threadId:'chat',turnId:'old',now:new Date(Date.now()-10*86400000)});const recent=await store.create({threadId:'chat',turnId:'recent'});const diffDir=join(f.storage,'checkpoints','.runtime','turn-diffs');await mkdir(diffDir,{recursive:true});await writeFile(join(diffDir,old.id+'.json'),'[]');
  const release=await runtime.lock(f.work);days=1;let done=false;const pruning=runtime.applyRetention().then(()=>{done=true;});await delay(15);assert.equal(done,false);assert.equal((await store.list('chat')).length,2);release();await pruning;
  assert.deepEqual((await store.list('chat')).map(item=>item.id),[recent.id]);await assert.rejects(readFile(join(diffDir,old.id+'.json')),{code:'ENOENT'});assert.equal(await runtime.store(f.work),store);
 }finally{runtime.abort();await rm(f.folder,{recursive:true,force:true});}
});

test('0.5.4: a huge folder costs nothing before a message: no snapshot, no notice, no copy, the turn starts',async()=>{
  const f=await root();const errors:string[]=[];const runtime=new ChatRuntime(f.storage,usage(),()=>30,()=>{},text=>errors.push(text),async()=>{});
  const {open}=await import('node:fs/promises');const h=await open(join(f.work,'firmware.bin'),'w');await h.truncate(3_000_000_000);await h.close();
  const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow-m3']});const service=new ChatService(client,defaults,runtime);
  let calls=0;const request=client.request.bind(client);client.request=(method,params,response)=>{if(method==='turn/start')calls++;return request(method,params,response);};
  try{
    const state=await service.newChat(f.work);let complete=0;service.on('turnFinished',()=>complete++);
    const started=Date.now();await service.send(state.id,'first');await until(()=>complete===1);await service.send(state.id,'second');await until(()=>complete===2);
    assert.equal(calls,2);assert.ok(Date.now()-started<4000);assert.equal(errors.length,0);
    assert.equal((await (await runtime.store(f.work)).list(state.id)).length,0);
  }finally{service.dispose();await rm(f.folder,{recursive:true,force:true});}
});

test('0.8.0: no folder lock: a second chat in the same folder starts while the first one is still answering',async()=>{
  const f=await root();const runtime=new ChatRuntime(f.storage,usage(),()=>30,()=>{},()=>{},async()=>{});
  try{
    const chat=(id:string)=>({...designChat(),id,cwd:f.work,newThread:true,tokenUsage:undefined}) as ChatState;
    const first=chat('first'),second=chat('second');
    await runtime.before(first);
    let started=false;const next=runtime.before(second).then(()=>{started=true;});await delay(30);
    assert.equal(started,true,'the second chat does not wait for the first one');await next;
  }finally{runtime.abort();await rm(f.folder,{recursive:true,force:true});}
});
