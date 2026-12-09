import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {designSidebar} from './designFixtures';

test('view providers detach old listeners, guard disposed posts and deliver queued actions to a new ready view',async()=>{
 const require=createRequire(resolve('.test-build/sidebar-lifecycle-loader.cjs'));const {build}=require('esbuild') as typeof import('esbuild');
 await build({entryPoints:['src/ui/sidebar.ts'],outfile:'.test-build/sidebar-lifecycle-fixture.cjs',bundle:true,platform:'node',format:'cjs',plugins:[{name:'vscode',setup(build){build.onResolve({filter:/^vscode$/},()=>({path:'vscode',namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'exports.Uri={joinPath:(_base,...parts)=>parts.join("/")};'}));}}]});
 type Disposable={dispose():void};type Callback=(value?:unknown)=>void;
 const provider=require(resolve('.test-build/sidebar-lifecycle-fixture.cjs')) as {SidebarView:new(...args:unknown[])=>{resolveWebviewView(view:unknown):void;postMessage(value:unknown):Promise<boolean>;refresh():void;dispose():void}};
 const events:unknown[]=[];const view=()=>{
  const received=new Set<Callback>(),disposed=new Set<Callback>(),visible=new Set<Callback>();const posted:unknown[]=[];let dead=false;
  const subscribe=(listeners:Set<Callback>)=>(fn:Callback):Disposable=>{listeners.add(fn);return {dispose:()=>{listeners.delete(fn);}};};
  const webview={html:'',options:{},cspSource:'test:',asWebviewUri:(x:unknown)=>x,onDidReceiveMessage:subscribe(received),postMessage:async(value:unknown)=>{if(dead)throw new Error('Webview is disposed');posted.push(value);return true;}};return {visible:true,posted,received,disposed,get webview(){if(dead)throw Error('Webview is disposed');return webview;},onDidDispose:subscribe(disposed),onDidChangeVisibility:subscribe(visible),receive:(value:unknown)=>received.forEach(fn=>fn(value)),hideShow:()=>visible.forEach(fn=>fn()),dispose:()=>{dead=true;disposed.forEach(fn=>fn());},kill:()=>{dead=true;}};
 };
 const chats=new provider.SidebarView({},designSidebar,async(value:unknown)=>{events.push(value);});
 const old=view();chats.resolveWebviewView(old);assert.equal(old.posted.length,0);old.receive({type:'ready'});assert.equal(old.posted.length,1);
 const replacement=view();chats.resolveWebviewView(replacement);assert.equal(old.received.size,0);assert.equal(old.disposed.size,0);
 old.dispose();assert.throws(()=>old.webview,/Webview is disposed/);replacement.receive({type:'ready'});chats.refresh();assert.equal(replacement.posted.length,1,'0.6.0 P4: unchanged content is not sent again');replacement.hideShow();assert.ok(events.some(event=>(event as {type:string}).type==='viewVisible'));
 replacement.kill();assert.equal(await chats.postMessage({type:'sidebarState',model:designSidebar()}),false);
 assert.equal(await chats.postMessage({type:'focusSearch'}),false);
 const latest=view();chats.resolveWebviewView(latest);assert.equal(latest.posted.length,0);latest.receive({type:'ready'});assert.ok(latest.posted.some(event=>(event as {type:string}).type==='focusSearch'));
 const mcp=new provider.SidebarView({},designSidebar,async()=>{},'mcp'),mcpInstance=view();mcp.resolveWebviewView(mcpInstance);mcpInstance.receive({type:'ready'});latest.dispose();mcp.refresh();assert.equal(mcpInstance.posted.length,1,'0.6.0 P4: unchanged MCP view is not sent again');chats.dispose();mcp.dispose();
});
test('sidebar title contributions are empty; MCP has exactly Refresh and Settings gear; IDs stay stable',async()=>{
 const manifest=JSON.parse(await readFile('package.json','utf8'));
 assert.equal(manifest.contributes.viewsContainers.activitybar[0].id,'xedoc');
 assert.equal(manifest.contributes.views.xedoc.find((view:{id:string})=>view.id==='xedoc.mcp').visibility,'hidden');
 const rows=manifest.contributes.menus['view/title'] as {command:string;when:string;group:string}[];
 assert.ok(!rows.some(row=>row.when.includes('xedoc.chats')));assert.deepEqual(rows.filter(row=>row.when.includes('xedoc.mcp')).map(row=>row.command).sort(),['xedoc.mcpOpenPanel','xedoc.mcpRefresh']);assert.ok(rows.every(row=>row.group==='navigation'));
 const settings=manifest.contributes.commands.find((command:{command:string})=>command.command==='xedoc.mcpOpenPanel');assert.equal(settings.icon,'$(settings-gear)');assert.equal(settings.title,'MCP settings');
 assert.ok(manifest.contributes.commands.some((command:{command:string})=>command.command==='xedoc.refresh'));
});

test('catalog requests refresh on all supported thread and turn mutations',async()=>{
 const require=createRequire(resolve('.test-build/catalog-notification-loader.cjs'));
 const {EventEmitter}=require('node:events') as typeof import('node:events');
 const {ChatCatalog}=await import('../src/chat/catalog');
 const client=new EventEmitter();const catalog=new ChatCatalog(client as unknown as ConstructorParameters<typeof ChatCatalog>[0],new Map(),new Map());
 let changes=0;catalog.on('refreshNeeded',()=>changes++);
 for(const method of ['thread/started','thread/name/updated','thread/status/changed','thread/archived','thread/unarchived','thread/deleted','thread/section/changed','thread/settings/updated','thread/reverted','thread/closed','turn/started','turn/completed'])client.emit('notification',{method,params:{threadId:'id'}});
 assert.equal(changes,12);
 client.emit('notification',{method:'item/agentMessage/delta',params:{threadId:'id',delta:'stream'}});assert.equal(changes,12,'Streaming text must not trigger a full inventory fetch per token');
});
