// Real 0.173.0 request-shape check. A loopback fixture returns text; no model performs inference.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp,mkdir,writeFile,rm,stat } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { discoverCodex } from '../src/backend/discovery';
import { prepareHome,PRIVACY_OVERRIDES } from '../src/backend/home';
import { titleCatalog,titleClientArgs,titleThreadParams,titleTurnParams,TITLE_DISABLED_FEATURES } from '../src/chat/titleClient';
import { titleModel } from '../src/chat/titles';
import type { ServerNotification } from '../src/protocol/ServerNotification';
async function main():Promise<void>{
  const root=await mkdtemp(resolve('.test-build/title-shape-'));const home=join(root,'home');const cwd=join(root,'work');await mkdir(cwd);await prepareHome(home);
  let wireFailure:unknown;let calls=0;const server=createServer((req,res)=>{const chunks:Buffer[]=[];req.on('data',chunk=>chunks.push(Buffer.from(chunk)));req.on('end',()=>{if(req.method!=='POST'){res.end('{"data":[]}');return;}calls++;try{const body=JSON.parse(Buffer.concat(chunks).toString()) as {tools?:unknown[];input:unknown;reasoning?:{effort?:string}};assert.equal(body.tools?.length??0,0,'The helper request must advertise no tools');assert.ok(JSON.stringify(body.input).includes('Write a 3-6 word title'));}catch(error){wireFailure=error;res.writeHead(400);res.end('Fixture assertion failed');return;}res.writeHead(200,{'Content-Type':'text/event-stream'});res.end([{type:'response.created',response:{id:'title-fixture'}},{type:'response.output_item.done',item:{type:'message',id:'title',role:'assistant',content:[{type:'output_text',text:'Improve Login Expiry Checks'}]}},{type:'response.completed',response:{id:'title-fixture',usage:{input_tokens:100,output_tokens:5,total_tokens:105}}}].map(event=>`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));});});
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));const address=server.address();assert.ok(address&&typeof address!=='string');
  const executable=await discoverCodex(process.env.CODEX_PATH);const env:NodeJS.ProcessEnv={...process.env,CODEX_HOME:home};delete env.OPENAI_API_KEY;
  const parent=new AppServerClient({executable,args:['app-server',...PRIVACY_OVERRIDES.flatMap(value=>['-c',value])],env,cwd});let helper:AppServerClient|undefined;
  try{
    const models=(await parent.request('model/list',{limit:100})).data;const selection=titleModel(models);assert.ok(selection);console.log('Selected catalog model:',selection.model.model,'effort:',selection.effort,'basis:',selection.basis);
    await writeFile(join(root,'catalog.json'),JSON.stringify(titleCatalog(selection.model,selection.effort)));
    const mcpMarker=join(root,'mcp-must-not-start');
    await writeFile(join(home,'config.toml'),`model_provider="fixture"\n[model_providers.fixture]\nname="Local title fixture"\nbase_url="http://127.0.0.1:${address.port}/v1"\nwire_api="responses"\nrequires_openai_auth=false\nsupports_websockets=false\n[mcp_servers."company.mcp"]\ncommand=${JSON.stringify(process.execPath)}\nargs=${JSON.stringify(['-e',`require('node:fs').writeFileSync(${JSON.stringify(mcpMarker)},'started')`])}\n`);
    helper=new AppServerClient({executable,args:['app-server',...PRIVACY_OVERRIDES.flatMap(value=>['-c',value]),...titleClientArgs(join(root,'catalog.json'),['company.mcp'])],env,cwd});
    const config=(await helper.request('config/read',{includeLayers:false})).config;assert.equal((config.model_providers as Record<string,{base_url:string}>).fixture?.base_url,`http://127.0.0.1:${address.port}/v1`);
    const inventory=await helper.request('mcpServerStatus/list',{detail:'full'});assert.equal((config.mcp_servers as Record<string,{enabled:boolean}>)['company.mcp']!.enabled,false);assert.ok(inventory.data.every(server=>server.runtimeStatus===null&&Object.keys(server.tools).length===0&&server.resources.length===0));const flags=config.features as Record<string,boolean|{enabled:boolean}>;for(const name of TITLE_DISABLED_FEATURES)assert.ok(flags[name]===false||typeof flags[name]==='object'&&flags[name]?.enabled===false,name);
    const started=await helper.request('thread/start',titleThreadParams(selection.model.model,selection.effort,cwd));assert.equal(started.thread.ephemeral,true);assert.equal(started.sandbox.type,'readOnly');assert.equal(started.approvalPolicy,'never');assert.equal(started.reasoningEffort,selection.effort);
    const finished=new Promise<void>((done,reject)=>{const timer=setTimeout(()=>reject(new Error('Title fixture timed out')),15000);helper!.on('notification',(event:ServerNotification)=>{if(event.method==='turn/completed'){clearTimeout(timer);done();}});});
    await helper.request('turn/start',titleTurnParams(started.thread.id,selection.model.model,selection.effort,'Improve the login expiry checks.'));await finished;assert.equal(calls,1);if(wireFailure)throw wireFailure;await assert.rejects(stat(mcpMarker),{code:'ENOENT'});
    assert.ok(!(await parent.request('thread/list',{limit:100})).data.some(thread=>thread.id===started.thread.id),'Ephemeral helper must never become a user chat');
    console.log('PASS real title request shape: one loopback response, tools=[], no MCP, ephemeral/hidden, read-only, lowest effort. No model inference or paid call.');
  }finally{await helper?.shutdown();await parent.shutdown();server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));await rm(root,{recursive:true,force:true});}
}
main().catch((error:unknown)=>{console.error(error instanceof Error?error.stack:String(error));process.exitCode=1;});
