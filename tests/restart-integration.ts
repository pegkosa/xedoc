// Real server + a held loopback SSE stream. No hosted model or inference.
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {AppServerClient,type Responses} from '../src/backend/rpc';
import {ChatCatalog} from '../src/chat/catalog';
import {discoverCodex} from '../src/backend/discovery';
import {PRIVACY_OVERRIDES} from '../src/backend/home';
async function main():Promise<void>{
const root=await mkdtemp(resolve('.test-build/restart-real-')),home=join(root,'home'),cwd=join(root,'work');await mkdir(home);await mkdir(cwd);let posts=0;
const server=createServer((request,response)=>{if(request.method!=='POST'){response.writeHead(200,{'Content-Type':'application/json'});response.end('{"data":[]}');return;}request.resume();request.on('end',()=>{posts++;response.writeHead(200,{'Content-Type':'text/event-stream'});response.write('event: response.created\ndata: {"type":"response.created","response":{"id":"local-wait"}}\n\n');});});await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const address=server.address();assert.ok(address&&typeof address!=='string');
await writeFile(join(home,'config.toml'),`model_provider = "xedoc_fixture"\n[model_providers.xedoc_fixture]\nname = "Local fixture"\nbase_url = "http://127.0.0.1:${address.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\nsupports_websockets = false\n[features]\napps = false\nplugins = false\n`);
const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('CODEX_')||key==='OPENAI_API_KEY')delete env[key];env.CODEX_HOME=home;const executable=await discoverCodex();const make=()=>new AppServerClient({executable,env,cwd,args:['app-server',...PRIVACY_OVERRIDES.flatMap(v=>['-c',v])],timeoutMs:10000});let client=make();
try{const config=(await client.request('config/read',{includeLayers:false})).config;assert.equal((config.model_providers as Record<string,{base_url:string}>).xedoc_fixture!.base_url,`http://127.0.0.1:${address.port}/v1`);const thread=await client.request('thread/start',{cwd,model:'gpt-5.1-codex',modelProvider:'xedoc_fixture',sandbox:'read-only',approvalPolicy:'never',approvalsReviewer:'user',ephemeral:false});await client.request('turn/start',{threadId:thread.thread.id,model:'gpt-5.1-codex',effort:'medium',input:[{type:'text',text:'Wait in the loopback fixture.',text_elements:[]}],approvalPolicy:'never',approvalsReviewer:'user',sandboxPolicy:{type:'readOnly',networkAccess:false}});for(let i=0;i<100&&posts===0;i++)await new Promise(done=>setTimeout(done,50));assert.ok(posts);client.dispose();await client.shutdown();client=make();
const metadataCalls:string[]=[],request=client.request.bind(client),beforeMetadata=posts;
client.request=(method,params,response)=>{metadataCalls.push(method);return request(method,params,response).then(result=>{if(method==='thread/list')for(const item of (result as Responses['thread/list']).data)item.preview='';return result;});};
const catalog=new ChatCatalog(client,new Map(),new Map());await catalog.refresh();const saved=catalog.threads.get(thread.thread.id);assert.ok(saved);assert.equal(catalog.isUsed(saved),true,'A cold saved conversation with no preview is verified from its actual user message');assert.ok(metadataCalls.includes('thread/read'));assert.ok(metadataCalls.includes('thread/turns/list'));assert.ok(!metadataCalls.includes('thread/resume'));assert.equal(posts,beforeMetadata,'History verification must not create a provider request');client.request=request;
console.log('PASS real CLI cold history classification: metadata read + saved user items, no resume, extra turn or provider request.');
const resumed=await client.request('thread/resume',{threadId:thread.thread.id,excludeTurns:false});assert.ok(resumed.thread.turns.length);assert.ok(resumed.thread.turns.every(turn=>turn.status==='interrupted'));console.log('PASS real CLI shutdown/resume marks the pending loopback turn interrupted; no OpenAI endpoint, inference or paid call.');}finally{await client.shutdown();server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));await rm(root,{recursive:true,force:true});}

}
main().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
