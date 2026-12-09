import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {EventEmitter} from 'node:events';
import {AppServerClient} from '../src/backend/rpc';
import {ChatService} from '../src/chat/service';
import {isUsedChat,isXedocThread} from '../src/chat/visibility';
import {McpService} from '../src/backend/mcp';
import {ChatCatalog} from '../src/chat/catalog';
import type {McpServerStatus} from '../src/protocol/v2/McpServerStatus';

const defaults=()=>({model:'',effort:'medium',sandbox:'read-only' as const,approvalPolicy:'on-request' as const,reviewer:'user' as const});
test('only Xedoc user conversations qualify; names, empty drafts, exec, subagents and title helpers do not',async()=>{
 const rpc=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow']});const service=new ChatService(rpc,defaults);
 try{const chat=await service.newChat('/workspace'),thread=service.threads.get(chat.id)!;
  assert.equal(isXedocThread(thread),true);assert.equal(isUsedChat(thread,chat),false);assert.equal(isUsedChat({...thread,name:'An explicit empty name'},chat),false);
  const used={...thread,preview:'First user request'};assert.equal(isUsedChat(used),true);
  assert.equal(isUsedChat({...used,source:{custom:'xedoc'}}),true,'A custom interactive source still belongs to its recorded Xedoc originator');
  assert.equal(isUsedChat({...used,originator:null,threadSource:null,source:{custom:'xedoc'}}),true,'An explicit Xedoc source is ownership evidence even when the legacy originator is unavailable');
  for(const forbidden of [{...used,source:'exec' as const},{...used,originator:'codex_exec'},{...used,originator:'another-client'},{...used,originator:null,threadSource:null},{...used,ephemeral:true},{...used,parentThreadId:'parent'},{...used,source:{subAgent:'review' as const}}])assert.equal(isUsedChat(forbidden),false);
  assert.equal(isUsedChat({...thread,originator:null,threadSource:'xedoc',preview:'Used'}),true);
  await service.send(chat.id,'wait');assert.equal(isUsedChat(thread,chat),true,'A real user-message item is sufficient before list preview catches up');assert.equal(await service.discardUnused(chat.id),false,'Do not discard an active/used chat');
 }finally{service.dispose();}
});
test('closing an unused chat deletes its backend record and is idempotent',async()=>{
 const rpc=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow']});const service=new ChatService(rpc,defaults);
 try{const chat=await service.newChat('/workspace');assert.equal(await service.discardUnused(chat.id),true);assert.equal(service.chats.has(chat.id),false);assert.equal(service.threads.has(chat.id),false);assert.equal((await rpc.request('thread/list',{limit:100})).data.some(t=>t.id===chat.id),false);assert.equal(await service.discardUnused(chat.id),false);
 }finally{service.dispose();}
});
test('cold history preserves an image-only user request even with an empty preview, without resuming a thread',async()=>{
 const rpc=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow']});const service=new ChatService(rpc,defaults);
 try{
  const draft=await service.newChat('/workspace'),sample=service.threads.get(draft.id)!;
  const image={...sample,id:'image',preview:'',name:'My photo'},empty={...sample,id:'empty',preview:'',name:'Named draft'},pipeline={...sample,id:'pipeline',source:'exec' as const,preview:'Background input'};const calls:{method:string;id?:string}[]=[];
  const reader=Object.assign(new EventEmitter(),{request:async(method:string,params:{threadId?:string;archived?:boolean})=>{calls.push({method,id:params.threadId});if(method==='threadSection/list')return {data:[],nextCursor:null};if(method==='thread/list')return {data:params.archived?[]:[image,empty,pipeline],nextCursor:null};if(method==='thread/read')return {thread:params.threadId==='image'?image:empty};if(method==='thread/turns/list')return {data:params.threadId==='image'?[{id:'photo-turn',itemsView:'full',items:[{type:'userMessage',id:'photo',clientId:null,content:[{type:'localImage',path:'/fixture/photo.png'}]}]}]:[],nextCursor:null};throw Error('Unexpected call: '+method);}}) as unknown as AppServerClient;
  const catalog=new ChatCatalog(reader,new Map(),new Map());await catalog.refresh();assert.equal(catalog.isUsed(image),true);assert.equal(catalog.isUsed(empty),false);assert.equal(catalog.threads.has(pipeline.id),false);assert.equal(calls.some(call=>call.id==='pipeline'),false);
  const reads=calls.filter(call=>call.method==='thread/read').length;await catalog.refresh();assert.equal(calls.filter(call=>call.method==='thread/read').length,reads,'Confirmed history evidence is cached');assert.ok(calls.every(call=>['threadSection/list','thread/list','thread/read','thread/turns/list'].includes(call.method)));
 }finally{service.dispose();}
});
test('MCP targeted probe preserves every peer and ignores its threadless startup noise',async()=>{
 const row=(name:string):McpServerStatus=>({name,environmentId:null,runtimeStatus:'connected',pluginId:null,httpOrigin:null,serverInfo:{name,version:'1',title:null,description:null,icons:null,websiteUrl:null},serverCapabilities:null,toolListMeta:null,tools:{},toolsError:null,resources:[],resourceTemplates:[],authStatus:'unsupported'});
 const items=[row('alpha'),row('bravo'),row('charlie')];let observed:Record<string,unknown>|undefined;
 const emitter=new EventEmitter();const rpc=Object.assign(emitter,{request:async(_method:string,params:Record<string,unknown>)=>{
  if(params.serverName){observed=params;for(const server of items)emitter.emit('notification',{method:'mcpServer/startupStatus/updated',params:{threadId:null,name:server.name,environmentId:null,status:'starting',error:null,failureReason:null}});return {data:[{...items[0],runtimeStatus:null}],nextCursor:null};}return {data:structuredClone(items),nextCursor:null};
 }}) as unknown as AppServerClient;
 const service=new McpService(rpc);await service.refresh();const before=JSON.stringify([...service.servers.values()].slice(1)),target=[...service.servers.values()][0]!;await service.testServer(target.id);
 assert.equal(JSON.stringify([...service.servers.values()].slice(1)),before);assert.equal(target.status,'connected');assert.equal(target.test?.state,'ok');assert.equal(target.test?.tools,0);assert.equal(typeof target.test?.at,'number');assert.equal(observed?.serverName,'alpha');assert.equal(observed?.detail,'toolsAndAuthOnly');assert.equal(observed?.threadId,undefined);
 for(const server of items)emitter.emit('notification',{method:'mcpServer/startupStatus/updated',params:{threadId:null,name:server.name,environmentId:null,status:'starting',error:null,failureReason:null}});
 assert.equal(JSON.stringify([...service.servers.values()].slice(1)),before,'Late discovery events cannot change peers after a probe completes');assert.equal(target.status,'connected');
 emitter.emit('notification',{method:'mcpServer/startupStatus/updated',params:{threadId:'live-chat',name:target.name,environmentId:null,status:'failed',error:'Live chat startup failed',failureReason:null}});
 await service.testServer(target.id);assert.equal(target.status,'failed');assert.equal(target.error,'Live chat startup failed','A successful temporary probe must preserve the live chat error');assert.equal(target.test?.state,'ok');assert.equal(JSON.stringify([...service.servers.values()].slice(1)),before);
});
