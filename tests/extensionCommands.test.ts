import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp,readFile,writeFile,mkdir,rm,stat } from 'node:fs/promises';
import { resolve,join,relative } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { ChatService } from '../src/chat/service';
import { McpService } from '../src/backend/mcp';
import { ChatCatalog } from '../src/chat/catalog';
import { UsageStore } from '../src/engine/usage';
import { createSecretMasker } from '../src/engine/secrets';
import { HostPolicy } from '../src/engine/hostPolicy';
import type { ChatState } from '../src/chat/state';
import type { Attachment } from '../src/chat/attachments';
import { suggestExportFileName } from '../src/engine/export';
import { designImage } from './designFixtures';

type Panel={reveal():void;onDidDispose(fn:()=>void):{dispose():void};captureDispose():()=>void;webview:{html:string;postMessage(value:unknown):Promise<boolean>;asWebviewUri(uri:unknown):unknown};active:boolean;visible:boolean;dispose():void};
type Host=Record<string,unknown>&{
  sidebarMessage(value:unknown,source?:'chats'|'mcp'):Promise<void>;slashCommand(id:string,name:string):Promise<void>;showMcp():Promise<void>;addContext(id:string,action:string):Promise<void>;
  message(id:string,panel:Panel,value:unknown):Promise<void>;chatAction(action:string,node:unknown):Promise<void>;
  prepareEdit(id:string,turnId:string,kind:'edit'|'rewind'|'fork'):Promise<void>;submitEdit(id:string,text:string,skip:string[]):Promise<void>;initializeWindow():Promise<void>;exportChat(id:string):Promise<void>;
  accountMessage(message:{type:string;key?:string;value?:unknown;requestId?:string},webview?:Panel['webview']):Promise<unknown>;savePreference(key:string,value:unknown):Promise<void>;
  bindPanel(panel:Panel,current:()=>boolean,receive:(message:unknown)=>Promise<unknown>):void;
  saveQueues():void;restoreQueue(state:ChatState):void;postState(id:string):void;sidebarChat(thread:unknown,archived:boolean):{title:string;firstMessage:string};
};
const require=createRequire(resolve('.test-build/extension-host-loader.cjs'));
const vscode:Record<string,unknown>={window:{},workspace:{},env:{},commands:{},extensions:{},Uri:{},ViewColumn:{Active:1},ConfigurationTarget:{Global:1,Workspace:2}};
Object.assign(globalThis,{__xedocVscode:vscode});
let prototype:Promise<object>|undefined;
async function hostPrototype():Promise<object>{
  if(!prototype)prototype=(async()=>{
    const {build}=require('esbuild') as typeof import('esbuild');
    await build({entryPoints:['src/extension.ts'],outfile:'.test-build/extension-host-fixture.cjs',bundle:true,platform:'node',format:'cjs',plugins:[{name:'native-host-fixture',setup(build){
      build.onLoad({filter:/src\/extension\.ts$/},async args=>({contents:(await readFile(args.path,'utf8'))+'\nexport { Xedoc, ChatRuntime };',loader:'ts'}));
      build.onResolve({filter:/^vscode$/},()=>({path:'vscode',namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'module.exports=globalThis.__xedocVscode;'}));
    }}]});
    const native=require(resolve('.test-build/extension-host-fixture.cjs')) as {Xedoc:{prototype:object}};return native.Xedoc.prototype;
  })();return prototype;
}
process.env.GIT_CEILING_DIRECTORIES=resolve('.test-build');
async function fixture(mode='workflow-mcp-global'){
  const root=await mkdtemp(resolve('.test-build/host-'));const home=join(root,'profile');await mkdir(home);
  const uri=(path:string)=>({fsPath:path,path,toString:()=>`file://${path}`});
  const posted:Record<string,unknown>[]=[];const executed:{name:string;args:unknown[]}[]=[];let dialog:ReturnType<typeof uri>[]=[];
  const createPanel=():Panel=>{let dead=false;const closed=new Set<()=>void>();
    const webview={html:'',cspSource:'file:',onDidReceiveMessage:()=>({dispose(){}}),postMessage:async(value:unknown)=>{if(dead)throw Error('Webview is disposed');posted.push(value as Record<string,unknown>);return true;},asWebviewUri:(value:unknown)=>{if(dead)throw Error('Webview is disposed');return value;}};
    return {active:true,visible:true,get webview(){if(dead)throw Error('Webview is disposed');return webview;},reveal(){if(dead)throw Error('Webview is disposed');},onDidDispose(fn){closed.add(fn);return {dispose:()=>{closed.delete(fn);}};},captureDispose(){const callbacks=[...closed];return ()=>callbacks.forEach(fn=>fn());},dispose(){if(dead)return;dead=true;for(const fn of [...closed])fn();}};
  };
  const panel=createPanel();
  // P7: the @ picker is a live QuickPick; this one takes the first result of the first search.
  const quickPick=()=>{const handlers:Record<string,((value?:unknown)=>void)[]>={};const on=(name:string)=>(fn:(value?:unknown)=>void)=>{(handlers[name]??=[]).push(fn);return {dispose(){}};};
    const pick={items:[] as unknown[],selectedItems:[] as unknown[],value:'',busy:false,title:'',placeholder:'',matchOnDescription:false,onDidChangeValue:on('value'),onDidAccept:on('accept'),onDidHide:on('hide'),
      show(){const wait=()=>{if(pick.items.length){pick.selectedItems=[pick.items[0]];handlers.accept?.forEach(fn=>fn());}else setTimeout(wait,5);};setTimeout(wait,5);},dispose(){handlers.hide?.forEach(fn=>fn());}};return pick;};
  Object.assign(vscode,{
    Uri:{file:uri,joinPath:(base:{fsPath:string},...parts:string[])=>uri(join(base.fsPath,...parts))},
    CancellationTokenSource:class{token={isCancellationRequested:false};cancel(){this.token.isCancellationRequested=true;}dispose(){}},
    window:{createWebviewPanel:createPanel,showQuickPick:async(items:unknown[])=>items[0],createQuickPick:quickPick,showOpenDialog:async()=>dialog,showWarningMessage:async()=> 'Delete',showInformationMessage:async()=>undefined,showSaveDialog:async()=>undefined},
    workspace:{fs:{writeFile:async(uri:{fsPath:string},data:Uint8Array)=>{await writeFile(uri.fsPath,data);}},workspaceFolders:[{name:'Workspace',uri:uri(root)}],getConfiguration:()=>({get:(_name:string,fallback:unknown)=>fallback,inspect:()=>undefined}),asRelativePath:(path:string|{fsPath:string})=>relative(root,typeof path==='string'?path:path.fsPath),findFiles:async()=>[uri(join(root,'code.ts'))]},
    commands:{executeCommand:async(name:string,...args:unknown[])=>{executed.push({name,args});}},
    extensions:{getExtension:()=>({activate:async()=>({getAPI:()=>({repositories:[{state:{workingTreeChanges:[{uri:uri(join(root,'changed.ts'))},{uri:uri('/another-folder/private.ts')}],indexChanges:[],mergeChanges:[]}}]})})})},
  });
  const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),mode]});
  const service=new ChatService(client,()=>({model:'',effort:'medium',sandbox:'read-only',approvalPolicy:'on-request',reviewer:'user'}));
  const requests:{method:string;params:unknown}[]=[];const request=client.request.bind(client);client.request=(method,params,response)=>{requests.push({method,params});return request(method,params,response);};
  const state=await service.newChat(root);const values=new Map<string,unknown>();const memento={update:async(key:string,value:unknown)=>{values.set(key,value);},get:<T>(key:string,fallback?:T):T|undefined=>(values.get(key)??fallback) as T|undefined};
  const host=Object.assign(Object.create(await hostPrototype()) as Host,{
    context:{extension:{packageJSON:{version:'0.5.1'}},extensionUri:uri(resolve('.')),globalState:memento,workspaceState:memento,globalStorageUri:uri(join(root,'storage'))},service,backend:async()=>service,codexHome:home,
    account:{state:{signedIn:true,version:'0.173.0'}},chatPreferences:{},queuedDrafts:{},queuedInputDrafts:{},attachmentDrafts:{},
    pageEpoch:0,panelWebviews:new WeakMap([[panel,panel.webview]]),closedWebviews:new WeakSet(),restoringPanels:new Map(),panels:new Map([[state.id,panel]]),masker:createSecretMasker(),policy:new HostPolicy(()=>({get:(_key,fallback)=>fallback,inspect:()=>undefined}),()=>[root],join(root,'no-policy.json')),usage:new UsageStore(memento),pendingEdits:new Map(),rowSyncs:new Map(),lastStateHeader:new Map(),pendingPrefill:new Map(),skillCache:new Map(),hooksNoticeShown:new Set(),focusOnReady:new Map(),sidebarInteractionAt:0,warnedUsage:new Set(),showHelp:()=>{executed.push({name:'helpPage',args:[]});},mcp:new McpService(client),mcpRendered:'',tree:{refresh(){},redrawNext(){},allFolders:false,selection:[]},mcpView:{refresh(){}},
    newChat:async()=>{executed.push({name:'newChat',args:[]});},scheduleUpdate(){},
  });
  return {host,service,state,panel,createPanel,posted,executed,requests,root,home,values,uri,setDialog:(paths:string[])=>{dialog=paths.map(uri);},dispose:async()=>{host.disposed=true;service.dispose();await rm(root,{recursive:true,force:true});}};
}

test('every enabled slash command routes to its real host action; disabled commands never start inference',async()=>{
  const f=await fixture();try{
    await f.host.slashCommand(f.state.id,'new');assert.ok(f.executed.some(call=>call.name==='newChat'));
    await f.host.slashCommand(f.state.id,'compact');assert.ok(f.requests.some(call=>call.method==='thread/compact/start'));
    await f.host.slashCommand(f.state.id,'review');assert.match(f.state.rows.at(-1)!.text,/Review finished/);
    await f.host.slashCommand(f.state.id,'diff');assert.equal(f.executed.find(call=>call.name==='git.openChange')?.args[0]&& (f.executed.find(call=>call.name==='git.openChange')!.args[0] as {fsPath:string}).fsPath,join(f.root,'changed.ts'));
    await f.host.slashCommand(f.state.id,'init');assert.match(([...f.requests].reverse().find(call=>call.method==='turn/start')!.params as {input:{text:string}[]}).input[0]!.text,/Generate a file named AGENTS.md/);
    const rows=f.state.rows.length;await f.host.slashCommand(f.state.id,'cls');assert.equal(f.state.rows.length,rows);assert.ok((f.host.chatPreferences as Record<string,{clearAfter:unknown}>)[f.state.id]!.clearAfter);
    await f.host.slashCommand(f.state.id,'brief');assert.equal((f.host.chatPreferences as Record<string,{stepsView:string}>)[f.state.id]!.stepsView,'brief');
    await f.host.slashCommand(f.state.id,'detailed');assert.equal((f.host.chatPreferences as Record<string,{stepsView:string}>)[f.state.id]!.stepsView,'detailed');
    await f.host.slashCommand(f.state.id,'status');assert.ok(f.posted.some(value=>value.type==='infoCard'&&value.title==='Chat status'));
    await f.host.slashCommand(f.state.id,'help');assert.ok(f.posted.some(value=>value.type==='openPopup'&&value.popup==='commands'));
    await f.host.slashCommand(f.state.id,'mcp');assert.ok(f.requests.some(call=>call.method==='mcpServerStatus/list'));
    const count=f.requests.filter(call=>call.method==='turn/start'||call.method==='review/start').length;
    await f.host.slashCommand(f.state.id,'plan');assert.ok(f.state.plan);await f.host.slashCommand(f.state.id,'export');
    assert.equal(f.requests.filter(call=>call.method==='turn/start'||call.method==='review/start').length,count);
  }finally{await f.dispose();}
});
test('native MCP panel opens with no chat, a closed tab and a fresh backend inventory without passing a thread id',async()=>{
  const f=await fixture();try{
    (f.host.panels as Map<string,Panel>).clear();f.service.chats.clear();await f.host.showMcp();
    f.host.mcp=new McpService(f.service.client);await f.host.showMcp();await f.host.slashCommand('unloaded-tab','mcp');
    for(const call of f.requests.filter(call=>call.method==='mcpServerStatus/list'))assert.ok(!('threadId' in (call.params as object)));
    assert.ok((f.host.mcpPanel as Panel).webview.html.includes('fake-server')||f.posted.some(value=>value.type==='mcpContent'&&String(value.html).includes('fake-server')));
  }finally{await f.dispose();}
});
test('workspace/current/selection mentions, owned image/file copies, sending and confirmed chat deletion use the real host handlers',async()=>{
  const f=await fixture();try{
    const source=join(f.root,'code.ts');const image=join(f.root,'photo.png');await writeFile(source,'a line\n'.repeat(100));await writeFile(image,Buffer.from(designImage,'base64'));
    f.host.lastEditor={document:{uri:f.uri(source),isDirty:false,isUntitled:false},selection:{isEmpty:false,start:{line:49,character:1},end:{line:62,character:0}}};
    for(const action of ['mentionFile','currentFile','selection'])await f.host.addContext(f.state.id,action);
    f.setDialog([f.root]);await f.host.addContext(f.state.id,'mentionFolder');
    f.setDialog([image]);await f.host.addContext(f.state.id,'attachImage');f.setDialog([source]);await f.host.addContext(f.state.id,'attachFile');
    const draft=(f.host.attachmentDrafts as Record<string,Attachment[]>)[f.state.id]!;
    await f.host.message(f.state.id,f.panel,{type:'pickerOptions'});assert.ok(f.posted.some(value=>value.currentSelection==='code.ts:50-62'));
    assert.equal(draft.length,6);assert.equal(draft.find(item=>item.kind==='selection')!.endLine,62);
    const copies=draft.filter(item=>item.kind==='image'||item.kind==='file');assert.ok(copies.every(item=>item.path.startsWith(join(f.home,'attachments',f.state.id))));
    await f.host.message(f.state.id,f.panel,{type:'send',text:'Read these references',attachmentIds:draft.map(item=>item.id)});
    const sent=([...f.requests].reverse().find(call=>call.method==='turn/start')!.params as {input:{type:string;path?:string;name?:string}[]}).input;
    assert.ok(sent.some(input=>input.type==='localImage'));assert.ok(sent.some(input=>input.type==='mention'&&input.name==='code.ts:50-62'));
    assert.deepEqual((f.host.attachmentDrafts as Record<string,Attachment[]>)[f.state.id],[]);
    f.host.catalog=new ChatCatalog(f.service.client,f.service.threads,f.service.chats);f.host.pins=[];f.host.query='';
    await f.host.chatAction('delete',{kind:'thread',thread:f.service.threads.get(f.state.id),archived:false});
    for(const copy of copies)await assert.rejects(stat(copy.path),/ENOENT/);
    assert.equal(await readFile(source,'utf8'),'a line\n'.repeat(100));assert.deepEqual(await readFile(image),Buffer.from(designImage,'base64'));
  }finally{await f.dispose();}
});

test('Edit and undo changes puts back what Codex reported, refuses a stale list, keeps unticked files; Edit keeps files',async()=>{
  const f=await fixture('workflow-m3');try{
    // 0.5.4: no folder snapshot. The undo uses the fileChange items Codex reports in the history (real 0.173.0 shape).
    const file=join(f.root,'example.txt');await writeFile(file,'before\n');
    await f.service.send(f.state.id,'patch');await writeFile(file,'after\n');const first=f.state.rows.find(row=>row.kind==='user')!.turnId!;
    await f.service.send(f.state.id,'later conversation');
    await f.host.prepareEdit(f.state.id,first,'rewind');const shown=f.posted.filter(item=>item.type==='editDialog').at(-1)!;
    const entry=(shown.files as {key:number;path:string;action:string;ok:boolean;count:number}[]).find(item=>item.path==='example.txt')!;assert.deepEqual([entry.action,entry.ok,entry.count],['undo',true,1]);
    const before=f.requests.filter(item=>item.method==='turn/start').length;await writeFile(file,'after\nmy own line\n');await f.host.submitEdit(f.state.id,'edited message',[]);
    assert.equal(await readFile(file,'utf8'),'after\nmy own line\n','a stale list writes nothing');assert.equal(f.requests.filter(item=>item.method==='turn/start').length,before);assert.match(String(f.posted.filter(item=>item.type==='editDialog').at(-1)!.notice),/changed since/);
    const refreshed=f.posted.filter(item=>item.type==='editDialog').at(-1)!;const kept=(refreshed.files as {path:string;key:number}[]).find(item=>item.path==='example.txt')!;
    await f.host.message(f.state.id,f.panel,{type:'submitEdit',text:'edited message',skip:['@'+kept.key]});assert.equal(await readFile(file,'utf8'),'after\nmy own line\n','unticked file kept');assert.equal((await f.service.history(f.state.id)).length,1);
    // A real undo: Codex lines go back, the user's own later line stays.
    await f.service.send(f.state.id,'patch');const again=f.service.chats.get(f.state.id)!.rows.filter(row=>row.kind==='user').at(-1)!.turnId!;
    await f.host.prepareEdit(f.state.id,again,'rewind');const startedBefore=f.requests.filter(item=>item.method==='turn/start').length;await f.host.submitEdit(f.state.id,'edited after undo',[]);
    assert.equal(await readFile(file,'utf8'),'before\nmy own line\n');assert.equal(f.requests.filter(item=>item.method==='turn/start').length,startedBefore+1,'the edited message is sent after the undo');
    const edited=f.service.chats.get(f.state.id)!.rows.filter(row=>row.kind==='user').at(-1)!.turnId!;await f.host.prepareEdit(f.state.id,edited,'edit');await f.host.submitEdit(f.state.id,'edited again',[]);assert.equal(await readFile(file,'utf8'),'before\nmy own line\n','plain Edit never touches files');
  }finally{await f.dispose();}
});

test('Fork at a message keeps the original history and folder, without resending unchanged text',async()=>{
  const f=await fixture('workflow-m3');try{
    await f.service.send(f.state.id,'first');await f.service.send(f.state.id,'second');const first=f.state.rows.find(row=>row.kind==='user')!.turnId!;
    const opened:ChatState[]=[];f.host.showPanel=(state:ChatState)=>opened.push(state);
    await f.host.prepareEdit(f.state.id,first,'fork');const count=f.requests.filter(item=>item.method==='turn/start').length;await f.host.submitEdit(f.state.id,'first',[]);
    assert.equal(f.requests.filter(item=>item.method==='turn/start').length,count);assert.equal((await f.service.history(f.state.id)).length,2);assert.equal((await f.service.history(opened[0]!.id)).length,1);assert.equal(opened[0]!.cwd,f.state.cwd);
  }finally{await f.dispose();}
});

test('native export includes hidden full history, masks secrets and rechecks changed policy after the Save dialog',async()=>{
  const f=await fixture('workflow-m3');try{
    await f.service.send(f.state.id,'first sk-proj-abcdefghijklmnopqrstuvwxyz');await f.service.send(f.state.id,'second');await f.host.slashCommand(f.state.id,'cls');
    const file=join(f.root,'export.md');Object.assign(vscode.window as object,{showSaveDialog:async()=>f.uri(file)});await f.host.exportChat(f.state.id);const markdown=await readFile(file,'utf8');assert.match(markdown,/first \[REDACTED\]/);assert.match(markdown,/second/);assert.ok(!markdown.includes('abcdefghijklmnopqrstuvwxyz'));
    const policyFile=join(f.root,'managed.json');const policy=new HostPolicy(()=>({get:(_key,fallback)=>fallback,inspect:()=>undefined}),()=>[f.root],policyFile);f.host.policy=policy;
    Object.assign(vscode.window as object,{showSaveDialog:async()=>{await writeFile(policyFile,JSON.stringify({disableExport:true}));return f.uri(join(f.root,'blocked.md'));}});
    await assert.rejects(f.host.exportChat(f.state.id),/locked/);await assert.rejects(stat(join(f.root,'blocked.md')),/ENOENT/);
  }finally{await f.dispose();}
});

test('signed-in startup opens no pages and display packets mask rows without changing raw text',async()=>{
  const f=await fixture('workflow-m3');try{
    f.host.refresh=async()=>{};f.host.refreshMcp=async()=>{};f.host.showAccount=async()=>{assert.fail('Signed-in startup must not open Settings');};await f.host.initializeWindow();await f.host.initializeWindow();assert.equal(f.executed.filter(item=>item.name==='helpPage').length,0);
    await f.service.send(f.state.id,'password="native secret"');await f.host.message(f.state.id,f.panel,{type:'ready'});const packet=f.posted.filter(item=>item.type==='state').at(-1)!;
    assert.ok(!JSON.stringify(packet).includes('native secret'));assert.ok(f.state.rows.some(row=>row.text.includes('native secret')));
  }finally{await f.dispose();}
});

test('clipboard acknowledgement follows the actual write, masks secrets, reports failure and works without a backend',async()=>{
 const f=await fixture();try{
  let resolveWrite=()=>{};const copied:string[]=[];let failed=false;
  vscode.env={clipboard:{writeText:async(text:string)=>{if(failed)throw new Error('Clipboard unavailable');copied.push(text);await new Promise<void>(done=>{resolveWrite=done;});}}};
  f.host.backend=async()=>{throw new Error('Backend must not be needed to copy');};
  const pending=f.host.message('unloaded',f.panel,{type:'copy',requestId:'success',text:'password="secret string"'});
  await new Promise(done=>setImmediate(done));assert.ok(!f.posted.some(value=>value.type==='copyResult'));assert.ok(!copied[0]!.includes('secret string'));resolveWrite();await pending;
  assert.ok(f.posted.some(value=>value.type==='copyResult'&&value.requestId==='success'&&value.ok===true));failed=true;
  await f.host.message('unloaded',f.panel,{type:'copy',requestId:'failure',text:'Details'});assert.ok(f.posted.some(value=>value.type==='copyResult'&&value.requestId==='failure'&&value.ok===false));
 }finally{await f.dispose();}
});

test('unnamed chats use one short display name for sidebar, tab and export; custom names never get shortened or rewritten',async()=>{
 const f=await fixture('workflow-m3');try{
  f.host.pins=[];f.host.query='';
  const request='Please implement short chat titles and copy feedback throughout the application\nThese full details remain on hover.';
  await f.service.send(f.state.id,request);await f.service.waitIdle(f.state.id);const expected=f.state.title;assert.ok(expected.endsWith('…'));assert.ok(expected.length<=40);
  const host=f.host;
  host.postState(f.state.id);const tab=f.panel as Panel&{title:string};assert.equal(tab.title,expected);
  const row=host.sidebarChat(f.service.threads.get(f.state.id),false);assert.equal(row.title,expected);assert.equal(row.firstMessage,request);
  let suggested='';(vscode.window as {showSaveDialog:unknown}).showSaveDialog=async(options:{defaultUri:{fsPath:string}})=>{suggested=options.defaultUri.fsPath;return undefined;};
  await f.host.exportChat(f.state.id);assert.equal(suggested,join(f.state.cwd,suggestExportFileName(expected)));
  assert.equal(f.requests.filter(call=>call.method==='thread/name/set').length,0);
  const custom='A user-supplied exact name that is intentionally much longer than forty characters';await f.service.client.request('thread/name/set',{threadId:f.state.id,name:custom});host.postState(f.state.id);assert.equal(tab.title,custom);assert.equal(host.sidebarChat(f.service.threads.get(f.state.id),false).title,custom);
 }finally{await f.dispose();}
});

test('production title factory preflights an isolated tool-free fake CLI and removes its private job files',async()=>{
 const f=await fixture();try{
  f.host.program={path:resolve('tests/fake-codex.mjs'),source:'setting'};
  const model=(await f.service.models())[0]!;
  const create=f.host.createTitleClient as (choice:import('../src/protocol/v2/Model').Model,effort:string)=>Promise<{client:AppServerClient;cwd:string;cleanup:()=>Promise<void>}>;
  const helper=await create.call(f.host,model,'low');try{
   assert.ok(helper.cwd.startsWith(join(f.root,'storage','titles','job-')));assert.notEqual(helper.cwd,f.state.cwd);
   const {titleThreadParams,titleTurnParams}=await import('../src/chat/titleClient');const thread=await helper.client.request('thread/start',titleThreadParams(model.model,'low',helper.cwd));
   const completed=new Promise<void>(done=>helper.client.on('notification',event=>{if(event.method==='turn/completed')done();}));
   await helper.client.request('turn/start',titleTurnParams(thread.thread.id,model.model,'low','Improve the sidebar'));await completed;
  }finally{await helper.client.shutdown();await helper.cleanup();}await assert.rejects(stat(helper.cwd),{code:'ENOENT'});
 }finally{await f.dispose();}
});

test('settings host saves real preferences without model turns, does not read remembered defaults and uses the effective scope',async()=>{
 const f=await fixture();try{
  const saved:{key:string;value:unknown;target:number}[]=[];const prefs=new Map<string,unknown>();
  Object.assign(vscode.workspace as object,{getConfiguration:()=>({get:(key:string,fallback:unknown)=>prefs.get(key)??fallback,inspect:(key:string)=>key==='stepsView'?{workspaceValue:'brief'}:undefined,update:async(key:string,value:unknown,target:number)=>{saved.push({key,value,target});prefs.set(key,value);}})});
  f.host.postAccount=()=>{};f.values.set('lastChatChoices',{model:'old',effort:'high',stepsView:'detailed'});
  await f.host.accountMessage({type:'setPreference',requestId:'steps',key:'stepsView',value:'detailed'},f.panel.webview);assert.deepEqual(saved.at(-1),{key:'stepsView',value:'detailed',target:2});
  await f.host.accountMessage({type:'setPreference',requestId:'model',key:'defaultModel',value:'xhigh-only'},f.panel.webview);assert.equal(prefs.get('defaultModel'),'xhigh-only');assert.equal(prefs.get('defaultReasoningEffort'),'xhigh');assert.deepEqual(f.values.get('lastChatChoices'),{model:'old',effort:'high',stepsView:'detailed'});
  assert.equal(f.state.settings.sandbox,'read-only');assert.ok(!f.requests.some(call=>call.method==='turn/start'));
  assert.ok(f.posted.some(value=>value.type==='settingResult'&&value.requestId==='model'&&value.ok===true));
  await f.host.accountMessage({type:'allSettings'});assert.ok(f.executed.some(call=>call.name==='workbench.action.openSettings'&&call.args[0]==='@ext:pegkosa.xedoc'));
 }finally{await f.dispose();}
});
test('settings packets cannot bypass current IT policy or write invalid numbers, and ordinary preferences work offline',async()=>{
 const f=await fixture();try{
  const saved:string[]=[];Object.assign(vscode.workspace as object,{getConfiguration:()=>({get:(_key:string,fallback:unknown)=>fallback,inspect:()=>undefined,update:async(key:string)=>{saved.push(key);}})});f.host.postAccount=()=>{};
  const file=join(f.root,'managed.json');await writeFile(file,JSON.stringify({highestMode:'read-only',allowedModels:['balanced']}));f.host.policy=new HostPolicy(()=>({get:(_key,fallback)=>fallback,inspect:()=>undefined}),()=>[f.root],file);
  for(const [key,value]of [['defaultMode','auto'],['defaultModel','fake-model'],['attachmentMaxSizeMB',100],['policy.highestMode','full-access']])await f.host.accountMessage({type:'setPreference',key:key as string,value,requestId:String(key)},f.panel.webview);
  assert.deepEqual(saved,[]);assert.equal(f.posted.filter(value=>value.type==='settingResult'&&value.ok===false).length,4);
  delete (f.host as Record<string,unknown>).service;await f.host.accountMessage({type:'setPreference',key:'autoTitle',value:false,requestId:'offline'},f.panel.webview);assert.deepEqual(saved,['autoTitle']);
 }finally{await f.dispose();}
});
test('editing backend home or path requires confirmation before stopping active work',async()=>{
 const f=await fixture();try{
  const saved:string[]=[];Object.assign(vscode.workspace as object,{getConfiguration:()=>({get:(_key:string,fallback:unknown)=>fallback,inspect:()=>undefined,update:async(key:string)=>{saved.push(key);}})});f.host.postAccount=()=>{};f.state.running=true;
  await f.host.accountMessage({type:'setPreference',key:'home',value:join(f.root,'new-profile'),requestId:'cancel'},f.panel.webview);assert.deepEqual(saved,[]);assert.ok(f.posted.some(value=>value.requestId==='cancel'&&value.ok===false));
  Object.assign(vscode.window as object,{showWarningMessage:async()=> 'Save and restart'});await f.host.accountMessage({type:'setPreference',key:'codexPath',value:'/custom/codex',requestId:'accept'},f.panel.webview);assert.deepEqual(saved,['codexPath']);
 }finally{await f.dispose();}
});

test('MCP Test actions from the sidebar and Settings use the same threadless checker, including with no chat',async()=>{
 const f=await fixture();try{
  await (f.host.mcp as McpService).refresh();const server=[...(f.host.mcp as McpService).servers.values()][0]!;
  (f.host.panels as Map<string,Panel>).clear();f.service.chats.clear();
  await f.host.sidebarMessage({type:'mcpTest',id:server.id},'mcp');assert.equal(server.test?.state,'ok');await f.host.accountMessage({type:'testMcp',value:server.id},f.panel.webview);await f.host.accountMessage({type:'testAllMcp'},f.panel.webview);assert.equal((await import('../src/ui/sidebarContent')).mcpSidebarContent([]).includes('data-mcp-test-all'),false);
  const probes=f.requests.filter(call=>call.method==='mcpServerStatus/list'&&(call.params as {serverName?:string}).serverName);assert.equal(probes.length,3);assert.ok(probes.every(call=>!('threadId' in (call.params as object))));assert.ok(!f.requests.some(call=>call.method==='turn/start'));
 }finally{await f.dispose();}
});
test('missing API key never opens a page at startup or on repeated initialization',async()=>{
 const f=await fixture();try{f.host.account={state:{signedIn:false,version:'0.173.0'}};f.host.refresh=async()=>{};f.host.refreshMcp=async()=>{};f.host.showAccount=async()=>{assert.fail('No startup page');};await f.host.initializeWindow();await f.host.initializeWindow();assert.equal(f.executed.filter(item=>item.name==='helpPage').length,0);}finally{await f.dispose();}
});


test('editing a valid chat ignores unrelated chats whose working folder was removed',async()=>{
 const f=await fixture('workflow-m3');try{
  await f.service.send(f.state.id,'A local edit fixture');await f.service.waitIdle(f.state.id);
  const user=f.state.rows.find(row=>row.kind==='user')!;await f.service.newChat(join(f.root,'removed-folder'));
  await f.host.prepareEdit(f.state.id,user.turnId!,'edit');assert.ok(f.posted.some(message=>message.type==='editDialog'));
 }finally{await f.dispose();}
});


test('disposed panel getters fail; cleanup clears owners before late callbacks and replacement messages',async()=>{
 const f=await fixture();try{
  const original=f.panel,captured=original.webview;f.host.bindPanel(original,()=>((f.host.panels as Map<string,Panel>).get(f.state.id)===original),async()=>{});
  const late=original.captureDispose();original.dispose();assert.throws(()=>original.webview,/Webview is disposed/);assert.throws(()=>original.reveal(),/Webview is disposed/);await assert.rejects(captured.postMessage({}),/Webview is disposed/);
  const panels=f.host.panels as Map<string,Panel>;assert.equal(panels.has(f.state.id),false);
  const replacement=f.createPanel();panels.set(f.state.id,replacement);f.host.bindPanel(replacement,()=>panels.get(f.state.id)===replacement,async()=>{});late();assert.equal(panels.get(f.state.id),replacement);replacement.reveal();await replacement.webview.postMessage({live:true});assert.equal(f.posted.at(-1)?.live,true);
 }finally{await f.dispose();}
});

test('startup backend failure reports recovery without opening a page',async()=>{
 const f=await fixture();try{let reports=0;f.host.refresh=async()=>{throw Error('Codex CLI not found');};f.host.report=()=>{reports++;};f.host.showAccount=async()=>{assert.fail('A backend failure must stay in the sidebar');};await f.host.initializeWindow();assert.equal(reports,1);assert.equal(f.executed.filter(call=>call.name==='helpPage').length,0);}finally{await f.dispose();}
});
test('concurrent signed-out startup never claims or opens a page',async()=>{
 const f=await fixture();try{f.host.account={state:{signedIn:false,version:'0.173.0'}};f.host.refresh=async()=>{};f.host.refreshMcp=async()=>{};f.host.showAccount=async()=>{assert.fail('No automatic Settings');};await Promise.all([f.host.initializeWindow(),f.host.initializeWindow()]);assert.equal(f.executed.filter(item=>item.name==='helpPage').length,0);}finally{await f.dispose();}
});
test('0.6.0 P6: automatic MCP refreshes (window focus, chat tab switch) run at most every 2 minutes and never twice at once; a click always reads again',async()=>{
  const f=await fixture();try{
    const host=f.host as unknown as {refreshMcp(options?:{auto?:boolean}):Promise<void>;mcpRefreshedAt:number};
    const lists=()=>f.requests.filter(call=>call.method==='mcpServerStatus/list').length;
    const before=lists();await Promise.all([host.refreshMcp({auto:true}),host.refreshMcp({auto:true})]);
    assert.equal(lists()-before,1,'two automatic refreshes at the same time read the servers once');
    await host.refreshMcp({auto:true});assert.equal(lists()-before,1,'an automatic refresh soon after is skipped');
    await host.refreshMcp();assert.equal(lists()-before,2,'a refresh the user asked for always reads again');
    const running=host.refreshMcp();await host.refreshMcp();await running;assert.equal(lists()-before,4,'a click during a refresh reads once more after it');
    host.mcpRefreshedAt=Date.now()-121_000;await host.refreshMcp({auto:true});assert.equal(lists()-before,5,'after 2 minutes the automatic refresh runs again');
  }finally{await f.dispose();}
});
test('0.7.1: the side bar and Settings receive the reachability result, so "Cannot reach the server" shows there too',async()=>{
  const f=await fixture();try{
    const host=f.host as unknown as {mcp:McpService;serverSummaries():{reach?:{ok:boolean;hosts:string[]}}[]};
    await host.mcp.refresh();const server=[...host.mcp.servers.values()][0]!;server.reach={ok:false,hosts:['no-such-host.invalid']};
    const summary=host.serverSummaries()[0]!;assert.deepEqual(summary.reach,{ok:false,hosts:['no-such-host.invalid']});
    const {mcpSidebarContent}=await import('../src/ui/sidebarContent');const html=mcpSidebarContent(host.serverSummaries() as never);
    assert.match(html,/icon-only[^>]*title="Cannot reach the server: no-such-host\.invalid\./);assert.match(html,/<span>Cannot reach the server<\/span>/);
  }finally{await f.dispose();}
});
