// Real metadata/startup probes only. Never sends thread/start, turn/start or a tool call.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {homedir} from 'node:os';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {parse,stringify} from 'smol-toml';
import {AppServerClient} from '../src/backend/rpc';
import {discoverCodex} from '../src/backend/discovery';
import {prepareHome,PRIVACY_OVERRIDES} from '../src/backend/home';
import {McpService} from '../src/backend/mcp';
import {canMcpSignIn,mcpSummary} from '../src/backend/mcpState';
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
async function main():Promise<void>{
 const root=await mkdtemp(resolve('.test-build/mcp-probe-'));const home=join(root,'home');const cwd=join(root,'work');await mkdir(cwd);await prepareHome(home);
 const profileIndex=process.argv.indexOf('--profile'),real=profileIndex>=0,profileArgument=real?process.argv[profileIndex+1]:undefined;const configPath=profileArgument&&!profileArgument.startsWith('--')?resolve(profileArgument):join(homedir(),'.codex','config.toml');let before:string|undefined;const output:{name:string;transport:string;auth?:string;signIn?:boolean;tools?:number;result?:string;error?:string}[]=[];
 const lifecycle=join(root,'lifecycle.jsonl');const executable=await discoverCodex(process.env.CODEX_PATH);const env:NodeJS.ProcessEnv={...process.env,CODEX_HOME:home,UV_CACHE_DIR:join(root,'uv-cache'),UV_TOOL_DIR:join(root,'uv-tools')};delete env.OPENAI_API_KEY;
 let client:AppServerClient|undefined;
 try{
  if(real){before=await readFile(configPath,'utf8');const config=parse(before);const servers=config.mcp_servers as Record<string,Record<string,unknown>>|undefined;assert.ok(servers&&Object.keys(servers).length,'No MCP servers in the selected read-only configuration');
   const copied=structuredClone(servers);for(const server of Object.values(copied))if(typeof server.command==='string')server.env={...server.env as object,UV_CACHE_DIR:join(root,'uv-cache'),UV_TOOL_DIR:join(root,'uv-tools')};await writeFile(join(home,'config.toml'),stringify({mcp_servers:copied}),{mode:0o600});
   for(const [name,server]of Object.entries(servers))output.push({name,transport:typeof server.command==='string'?'stdio':'http'});
  }else{await writeFile(join(home,'config.toml'),stringify({mcp_servers:{fixture:{command:process.execPath,args:[resolve('tests/fake-mcp.mjs'),lifecycle],startup_timeout_sec:5},broken:{command:join(root,'no-such-server'),startup_timeout_sec:1}}}),{mode:0o600});}
  client=new AppServerClient({executable,args:['app-server',...PRIVACY_OVERRIDES.flatMap(value=>['-c',value]),'-c','features.apps=false','-c','features.plugins=false'],env,cwd,timeoutMs:180000});
  const calls:string[]=[];const request=client.request.bind(client);client.request=(method,params,response)=>{calls.push(method);return request(method,params,response);};
  const service=new McpService(client);await service.refresh();console.log('Inventory:',mcpSummary([...service.servers.values()]));
  if(real){for(const server of service.servers.values()){const row=output.find(row=>row.name===server.name);if(row){row.auth=server.details?.authStatus;row.signIn=canMcpSignIn(server);row.tools=Object.keys(server.details?.tools??{}).length;if(row.transport==='stdio'||row.auth==='unsupported'||row.auth==='bearerToken')assert.equal(row.signIn,false);}}
   await service.testAll();for(const server of service.servers.values()){const row=output.find(row=>row.name===server.name);if(row){row.result=server.test?.state;if(server.test?.tools!==undefined)row.tools=server.test.tools;if(server.test?.error)row.error=/timed? out|timeout/i.test(server.test.error)?'Startup timed out':/not found|No such file/i.test(server.test.error)?'Server launcher or dependency not found':'Startup/discovery failed (details redacted)';}}
   // Report sanitized diagnostics without config values, URLs, environment entries or credentials.
   console.log(JSON.stringify(output,null,2));console.log('PROFILE_RESULTS='+JSON.stringify(output.map(({name,transport,auth,signIn,tools,result})=>({name,transport,auth,signIn,tools,result}))));
  }else{
   const fixture=[...service.servers.values()].find(server=>server.name==='fixture')!;const broken=[...service.servers.values()].find(server=>server.name==='broken')!;assert.ok(fixture);assert.equal(canMcpSignIn(fixture),false);assert.equal(fixture.status,'notStarted');
   const starts=()=>readFile(lifecycle,'utf8').then(text=>text.trim().split('\n').map(line=>JSON.parse(line) as {pid:number;event:string}));const earlier=(await starts()).filter(row=>row.event==='start').length;
   await service.testAll();assert.deepEqual({state:fixture.test?.state,tools:fixture.test?.tools},{state:'ok',tools:1});assert.equal(typeof fixture.test?.at,'number','the test time is recorded');assert.equal(broken.test?.state,'error');assert.equal(fixture.status,'notStarted');
   const entries=await starts();assert.ok(entries.filter(row=>row.event==='start').length>earlier,'Test must establish a fresh connection even with a catalog cache');assert.ok(!entries.some(row=>row.event==='tools/call'));
   const pids=[...new Set(entries.map(row=>row.pid))];for(let n=0;n<100;n++){if(pids.every(pid=>{try{process.kill(pid,0);return false;}catch{return true;}}))break;await delay(50);}
   for(const pid of pids)assert.throws(()=>process.kill(pid,0),{code:'ESRCH'},'Temporary MCP processes must stop after the probe');
   console.log('PASS fresh MCP startup/tools discovery, failure details, cached catalog refresh and process cleanup; zero thread/turn/tool calls.');
   const changed=parse(await readFile(join(home,'config.toml'),'utf8'));(changed.mcp_servers as Record<string,unknown>).added_fixture={command:process.execPath,args:[resolve('tests/fake-mcp.mjs'),lifecycle],startup_timeout_sec:5};
   await writeFile(join(home,'config.toml'),stringify(changed),{mode:0o600});await service.reload();
   assert.ok([...service.servers.values()].some(server=>server.name==='added_fixture'),'Reload must read the edited settings and expose the added server');
   console.log('PASS real config/mcpServer/reload + fresh inventory sees the changed private configuration.');
  }
  assert.ok(calls.every(method=>['initialize','mcpServerStatus/list','config/read',...(!real?['config/mcpServer/reload']:[])].includes(method)),JSON.stringify(calls));assert.equal((await client.request('thread/list',{limit:100})).data.length,0);console.log('PASS no chat created; no model inference.');
  if(real){assert.equal(hash(await readFile(configPath,'utf8')),hash(before!));const metadata=await stat(join(home,'config.toml'));if(process.platform!=='win32')assert.equal(metadata.mode&0o777,0o600);console.log('PASS original MCP configuration unchanged; only MCP config copied into disposable private profile; auth.json never read.');}
 }finally{await client?.shutdown();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
main().catch(error=>{console.error(error instanceof Error?error.message:'MCP check failed.');process.exitCode=1;});
