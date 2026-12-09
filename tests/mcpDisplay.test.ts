import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {AppServerClient} from '../src/backend/rpc';
import {McpService} from '../src/backend/mcp';
import {canMcpSignIn,mcpSummary,mcpPresentation} from '../src/backend/mcpState';
import {mcpContent} from '../src/ui/mcpPage';
import {mcpSidebarContent} from '../src/ui/sidebarContent';
import {accountContent} from '../src/ui/accountContent';
const client=(mode='workflow')=>new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),mode],timeoutMs:4000});
test('OAuth Sign in requires HTTP, supported OAuth and missing/expired credentials; never stdio/unsupported/bearer/unknown',async()=>{
 const rpc=client();const service=new McpService(rpc);let requests=0;const request=rpc.request.bind(rpc);rpc.request=(method,params,response)=>{if(method==='mcpServer/oauth/login')requests++;return request(method,params,response);};
 try{await service.refresh();const server=[...service.servers.values()][0]!;const details=server.details!;
  for(const [origin,auth,runtime,expected]of [[null,'notLoggedIn',null,false],[null,'unsupported',null,false],['https://example.test','unsupported',null,false],['https://example.test','bearerToken','authenticationRequired',false],['https://example.test','unknown',null,false],['https://example.test','oAuth','connected',false],['https://example.test','notLoggedIn',null,true],['https://example.test','oAuth','authenticationRequired',true]] as const){
   Object.assign(details,{httpOrigin:origin,authStatus:auth,runtimeStatus:runtime});assert.equal(canMcpSignIn(server),expected,JSON.stringify([origin,auth,runtime]));assert.equal(mcpContent([server]).includes('data-mcp-action="signIn"'),expected);
   if(!expected)await assert.rejects(service.startOAuth(server.id),/does not need OAuth/);
  }Object.assign(details,{runtimeStatus:null,authStatus:'oAuth'});server.status='authenticationRequired';assert.equal(canMcpSignIn(server),true);server.status='disabled';assert.equal(canMcpSignIn(server),false);assert.equal(requests,0);
 }finally{await rpc.shutdown();}
});
test('null runtime is OK despite cached tools; real per-thread startup/close events control the state and clear stale errors',async()=>{
 const rpc=client();const service=new McpService(rpc);
 try{await service.refresh();let server=[...service.servers.values()][0]!;assert.equal(server.status,'notStarted');assert.equal(mcpSummary([server]),'1 configured');assert.equal(mcpPresentation(server).label,'OK');assert.match(mcpPresentation(server).detail!,/starts it when a chat needs it/);
  const startup=(threadId:string,status:'starting'|'ready'|'failed',error:string|null=null)=>rpc.emit('notification',{method:'mcpServer/startupStatus/updated',params:{threadId,name:server.name,environmentId:null,status,error,failureReason:null}});
  startup('chat','starting');assert.equal(mcpPresentation(server).label,'OK');startup('chat','ready');assert.equal(mcpSummary([server]),'1 configured');assert.equal(mcpPresentation(server).label,'OK');assert.match(mcpPresentation(server).detail!,/started it for an open chat/);await service.refresh();server=[...service.servers.values()][0]!;assert.equal(server.status,'connected');
  rpc.emit('notification',{method:'thread/closed',params:{threadId:'chat'}});assert.equal(server.status,'notStarted');startup('bad','failed','Command not found');assert.equal(mcpPresentation(server).label,'Error');assert.equal(mcpPresentation(server).detail,'The server program was not found. Check its command in MCP settings.');assert.equal(mcpSummary([server]),'1 configured · 1 with a problem');assert.ok(mcpContent([server]).includes('data-copy-text="Command not found"'),'the full technical text stays available for Copy details');
  startup('bad','ready');assert.equal(server.error,undefined);assert.equal(server.status,'connected');rpc.emit('notification',{method:'thread/closed',params:{threadId:'bad'}});assert.equal(mcpSummary([server]),'1 configured');
 }finally{await rpc.shutdown();}
});
test('two active chats aggregate running state until both close; global transient discovery never counts as running',async()=>{
 const rpc=client();const service=new McpService(rpc);try{await service.refresh();const server=[...service.servers.values()][0]!;
  for(const threadId of ['one','two',null])rpc.emit('notification',{method:'mcpServer/startupStatus/updated',params:{threadId,name:server.name,environmentId:null,status:'ready',error:null,failureReason:null}});
  rpc.emit('notification',{method:'thread/closed',params:{threadId:'one'}});assert.equal(server.status,'connected');rpc.emit('notification',{method:'thread/closed',params:{threadId:'two'}});assert.equal(server.status,'notStarted');
 }finally{await rpc.shutdown();}
});
test('Test and Test all use named threadless metadata requests, coalesce repeated clicks and never send turns/tools/OAuth',async()=>{
 const rpc=client('workflow-mcp-test-delay');const service=new McpService(rpc);const calls:{method:string;params:unknown}[]=[];const request=rpc.request.bind(rpc);rpc.request=(method,params,response)=>{calls.push({method,params});return request(method,params,response);};
 try{await service.refresh();const server=[...service.servers.values()][0]!;const a=service.testServer(server.id);assert.equal(server.test?.state,'testing');await Promise.all([a,service.testServer(server.id)]);assert.equal(server.test?.state,'ok');assert.equal(server.test?.tools,1);assert.equal(typeof server.test?.at,'number');assert.equal(server.details?.resources[0]?.uri,'fake://readme');assert.equal(server.status,'notStarted');const html=mcpContent([server]);assert.match(html,/title="Tools found by the test at \d\d:\d\d">1 tool<\/span>/,'tools count once, plain text, time in the tooltip');assert.ok(!/mcp-state-cell[^]*?OK \(/.test(html.split('mcp-server-details')[0]!),'the state column shows only the state');
  const lists=()=>calls.filter(call=>call.method==='mcpServerStatus/list').length;const before=lists();await Promise.all([service.testAll(),service.testAll()]);assert.equal(lists(),before+1);
  const tests=calls.filter(call=>(call.params as {serverName?:string})?.serverName);assert.equal(tests.length,2);for(const call of tests){assert.equal(call.method,'mcpServerStatus/list');assert.equal((call.params as {detail:string}).detail,'toolsAndAuthOnly');assert.ok(!('threadId' in (call.params as object)));}assert.ok(calls.every(call=>call.method==='mcpServerStatus/list'||call.method==='config/read'),'only server lists and the settings read of the reachability check');
 }finally{await rpc.shutdown();}
});
test('failed server checks keep Copy-able errors, clean testing state and can be retried without a backend restart',async()=>{
 const rpc=client('workflow-mcp-test-error');const service=new McpService(rpc);try{await service.refresh();const server=[...service.servers.values()][0]!;await service.testServer(server.id);assert.equal(server.test?.state,'error');assert.match(server.test.error!,/startup failure/);assert.ok(mcpContent([server]).includes('The server could not start.'),'one short, useful sentence');assert.ok(mcpContent([server]).includes('data-copy-text="Simulated startup failure"'),'full text kept for Copy details');await service.testServer(server.id);assert.equal(server.test?.state,'error');await service.refresh();assert.equal(service.servers.get(server.id)?.test,undefined);}finally{await rpc.shutdown();}
});
test('0.7.1: an unreachable server shows the red icon in the state column and "Cannot reach the server" with Copy details under the row, on every surface',()=>{
 const full='MCP client for `issues` failed to start: handshaking with MCP server failed: connection closed: initialize response; tcp connect error: Connection refused (os error 111)';
 const servers=[{id:'issues',name:'issues',status:'failed',error:full,tools:0}];
 const page=mcpContent(servers),settings=accountContent({}, {home:'/profile',configured:1,running:0,servers}),sidebar=mcpSidebarContent(servers);
 for(const html of [page,settings]){
  const cell=/<span class="mcp-state-cell">([\s\S]*?)<\/span><span class="server-tools/.exec(html)?.[1]??'';assert.match(cell,/icon-only[^>]*title="Cannot reach the server\. Check the VPN or network connection\."/,'state column = red icon, words in the tooltip');assert.ok(!cell.includes('Copy'),'no Copy button inside the state column');
  const line=/<div class="mcp-error-line">([\s\S]*?)<\/div>/.exec(html)?.[1]??'';assert.ok(line.includes('<span>Cannot reach the server</span>'),'short meaningful words');assert.ok(line.includes('>Copy details</button>'));assert.ok(line.includes(`data-copy-text="${full}"`),'full text behind Copy details');
  assert.ok(!html.replace(/title="[^"]*"|data-copy-text="[^"]*"|aria-label="[^"]*"/g,'').includes('os error 111'),'the long technical text is never shown as page text');
 }
 assert.ok(sidebar.includes('<span>Cannot reach the server</span>'));assert.ok(sidebar.includes('>Copy details</button>'));assert.ok(!sidebar.replace(/title="[^"]*"|data-copy-text="[^"]*"|aria-label="[^"]*"/g,'').includes('os error 111'));
});
test('MCP view/page/Settings share the OK, Error and test-result wording, with configured counts',()=>{
 const servers=[{id:'one',name:'stdio',status:'notStarted',tools:20},{id:'two',name:'http',status:'connected',tools:5,test:{state:'ok' as const,tools:5}}];
 const surfaces=[mcpContent(servers),mcpSidebarContent(servers),accountContent({}, {home:'/profile',configured:2,running:1,servers})];for(const html of surfaces){assert.ok(html.includes('<span>OK</span>'));assert.ok(!html.includes('Connected')&&!html.includes('Ready'));assert.ok(html.includes('>5 tools</span>'));assert.ok(!html.includes('mcp-tested'));assert.ok(!html.includes('Running · OK'));assert.ok(!html.includes('Sign in to server'));}
 assert.equal(mcpSummary(servers),'2 configured');assert.equal(mcpSummary([]),'0 configured');
 const manifest=JSON.parse(readFileSync('package.json','utf8'));assert.ok(manifest.contributes.menus.commandPalette.some((entry:{command:string;when:string})=>entry.command==='xedoc.mcpSignIn'&&entry.when==='xedoc.mcpCanSignIn'));
});
test('0.5.5: Reload settings is visible on every redraw while it runs (Settings and MCP page), and explains what it does',()=>{
 const servers=[{id:'one',name:'stdio',status:'notStarted',tools:20}];
 for(const [busy,idle] of [[mcpContent(servers,true),mcpContent(servers)],[accountContent({}, {home:'/profile',configured:1,running:0,servers,mcpReloading:true}),accountContent({}, {home:'/profile',configured:1,running:0,servers})]]){
  assert.match(busy!,/<button type="button" data-(?:mcp-)?action="?reload(?:Mcp)?"? disabled aria-busy="true"[^>]*><i class="codicon codicon-loading codicon-modifier-spin"[^>]*><\/i> Reloading…<\/button>/);
  assert.match(busy!,/id="mcpNotice"[^>]*>Reloading MCP settings… The servers restart/);
  assert.match(idle!,/title="Read the MCP settings again and restart the servers[^"]*"><i class="codicon codicon-debug-restart"[^>]*><\/i> Reload settings<\/button>/);
  assert.doesNotMatch(idle!,/Reloading/);
 }
});

test('0.7.1: OK while started for an open chat; "In use" only while one of its tools runs ',async()=>{
 const rpc=client();const service=new McpService(rpc);
 try{await service.refresh();const server=[...service.servers.values()][0]!;
  rpc.emit('notification',{method:'mcpServer/startupStatus/updated',params:{threadId:'chat',name:server.name,environmentId:null,status:'ready',error:null,failureReason:null}});
  assert.equal(mcpPresentation(server).label,'OK');assert.match(mcpPresentation(server).detail!,/started it for an open chat/);
  const call=(method:'item/started'|'item/completed',status:'inProgress'|'completed',threadId='chat',id='call-1')=>rpc.emit('notification',{method,params:{threadId,turnId:'t',item:{type:'mcpToolCall',id,server:server.name,environmentId:null,tool:'read',status,arguments:{},appContext:null,mcpAppUi:null,pluginId:null,readOnlyHint:true,result:null,error:null,durationMs:null}}});
  call('item/started','inProgress');assert.equal(server.inUse,true);assert.equal(mcpPresentation(server).label,'In use');assert.equal(mcpPresentation(server).tone,'active');
  assert.ok(mcpSidebarContent([server]).includes('mcp-status compact-status mcp-active'),'highlighted in the side bar');assert.ok(mcpContent([server]).includes('<span>In use</span>'));
  call('item/completed','completed');assert.equal(server.inUse,false);assert.equal(mcpPresentation(server).label,'OK');
  call('item/started','inProgress','chat','call-2');call('item/started','inProgress','other','call-3');rpc.emit('notification',{method:'turn/completed',params:{threadId:'chat',turn:{id:'t',items:[],status:'interrupted',error:null}}});assert.equal(server.inUse,true,'still in use by the other chat');
  rpc.emit('notification',{method:'thread/closed',params:{threadId:'other'}});assert.equal(server.inUse,false,'a closed chat never leaves "In use" behind');
  call('item/started','inProgress','chat','call-4');rpc.emit('crash',new Error('simulated'));assert.equal(server.inUse,false,'a Codex restart clears it');
 }finally{await rpc.shutdown();}
});
