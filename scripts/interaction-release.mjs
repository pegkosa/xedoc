/** Release 0.5.2 feedback, exercised through real host handlers and native adapters. */
import {auditAlignment} from './alignment-browser.mjs';
import {mkdir} from 'node:fs/promises';
import {theme} from './preview-theme.mjs';
export async function exerciseRelease(f){
 const {assert}=f,host=()=>f.host;
 const directory='docs/design/screenshots_0.5.2';
 async function screenshots(page,name){if(f.root!==process.cwd())return;await mkdir(directory,{recursive:true});for(const color of ['dark','light']){const style=await page.addStyleTag(/^http/.test(page.url())?{url:new URL('/theme.css?theme='+color,page.url()).href}:{content:theme(color)});await (name==='chat_context_menu_native_adapter'?page.locator('#nativeContextFixture'):page).screenshot({path:`${directory}/part0_5_2_${name}_${color}.png`});await style.evaluate(node=>node.remove());}}
 const wait=async(fn,label)=>{const end=Date.now()+2500;while(Date.now()<end){if(await fn())return;await new Promise(done=>setTimeout(done,20));}throw Error('Release timeout: '+label);};
 async function clean(overrides={}){
  await f.closeNativeInput();f.interactiveInput=false;
  await f.writeFile(f.home+'/fixture-overrides.json',JSON.stringify(overrides));await f.reset();await host().service.client.request('account/login/start',{type:'apiKey',apiKey:'sk-proj-fixture'});await host().account.refresh();
  await f.commands.get('xedoc.refresh')();await f.commands.get('xedoc.mcpRefresh')();
  const view=f.resolveView('xedoc.chats'),sidebar=await f.mount(view,360);await sidebar.locator('[data-command=newChat]').waitFor();return {view,sidebar};
 }
 async function page(kind='account'){await f.commands.get('xedoc.'+({account:'account',usage:'usage',mcp:'mcpOpenPanel'}[kind]))();const panel=f.active,web=await f.mount(panel);await web.locator('h1').waitFor();return {panel,web};}
 async function chat(sidebar){const previous=f.active;await sidebar.locator('[data-command=newChat]').click();await wait(()=>f.active!==previous&&!f.active?.fixtureWebview.dead&&f.active?.viewType==='xedoc.chat'&&[...host().panels.values()].includes(f.active),'new chat tab');const panel=f.active,id=[...host().panels].find(([,p])=>p===panel)[0],web=await f.mount(panel);await web.locator('#input').waitFor();return {panel,id,web};}
 const servers=['server-alpha','server-bravo','server-charlie'].map(name=>({name,runtimeStatus:'connected',httpOrigin:null,authStatus:'unsupported'}));
 const cases=[
 ['1a unused chat is absent, close discards it, first message makes a chat visible',async()=>{
  const {sidebar}=await clean(),draft=await chat(sidebar);await f.commands.get('xedoc.refresh')();
  assert.equal(await sidebar.locator(`[data-chat-id="${draft.id}"]`).count(),0,'An unused tab must never appear in history');
  draft.panel.dispose();await wait(()=>!host().service.chats.has(draft.id),'unused local chat discarded');
  await wait(()=>f.requests.some(call=>call.method==='thread/delete'&&call.params.threadId===draft.id),'unused backend record discarded');
  const saved=await chat(sidebar);await saved.web.locator('#input').fill('A real user request');await saved.web.locator('#send').click();
  await sidebar.locator(`[data-chat-id="${saved.id}"]`).waitFor();await wait(()=>!host().service.chats.get(saved.id)?.running,'fake answer completed');
  saved.panel.dispose();await sidebar.locator(`[data-chat-id="${saved.id}"]`).click();await wait(()=>host().panels.has(saved.id),'used chat reopens');
  assert.equal((await host().service.client.request('thread/list',{limit:100})).data.some(t=>t.id===draft.id),false);
  const pending=await host().service.newChat(f.workspace),restored=f.panel('xedoc.chat','Restoring unused chat');const task=f.serializers.get('xedoc.chat').deserializeWebviewPanel(restored,{threadId:pending.id});restored.dispose();await task;await wait(()=>!host().service.chats.has(pending.id),'unused tab closed during restore discarded');
 }],
 ['1b exec, other clients and helpers stay hidden in both folder scopes and search',async()=>{
  const own={id:'own-used',preview:'Used Xedoc conversation',originator:'xedoc',cwd:f.workspace};
  const photo={...own,id:'own-image',preview:'',name:'Used Xedoc photo'};const extraThreads=[own,photo,{...own,id:'pipeline-source',source:'exec'},{...own,id:'pipeline-originator',originator:'codex_exec'},{...own,id:'other-client',originator:'other-editor'},{...own,id:'title-helper',ephemeral:true},{...own,id:'subagent',parentThreadId:'own-used'},{...own,id:'named-empty',preview:'',name:'A name is not a message'}];
  const imageTurn={id:'image-turn',rootTurnId:null,status:'completed',error:null,startedAt:1,completedAt:2,durationMs:null,itemsView:'full',items:[{type:'userMessage',id:'image-user',clientId:null,content:[{type:'localImage',path:'/fixture/image.png'}]}]};const {sidebar}=await clean({extraThreads,histories:{'own-image':[imageTurn]}});for(const scope of ['this','all']){await sidebar.locator(`[data-folder=${scope}]`).click();await f.commands.get('xedoc.refresh')();await sidebar.locator('[data-chat-id="own-used"]').waitFor();await sidebar.locator('[data-chat-id="own-image"]').waitFor();for(const {id}of extraThreads.slice(2))assert.equal(await sidebar.locator(`[data-chat-id="${id}"]`).count(),0,id);}
  await sidebar.locator('[data-search]').click();await sidebar.locator('#chatSearch').fill('Used Xedoc');await wait(()=>host().query==='Used Xedoc','search applied');await f.commands.get('xedoc.refresh')();
  assert.deepEqual(await sidebar.locator('[data-chat-id]').evaluateAll(rows=>rows.map(row=>row.dataset.chatId).sort()),['own-image','own-used']);
 }],
 ['2 API-key input closes on outside click and Escape without logging in',async()=>{
  const {sidebar}=await clean();await host().account.logout();await sidebar.locator('[data-command=signIn]').waitFor();f.interactiveInput=true;
  for(const action of ['outside','Escape']){const count=f.requests.filter(r=>r.method==='account/login/start').length;await sidebar.locator('[data-command=signIn]').click();await wait(()=>f.nativeInputPage,'password input opened');const input=f.nativeInputPage;await input.locator('#native-password').fill('sk-proj-cancelled-fixture');if(action==='outside'){await screenshots(input,'api_key_native_adapter');await input.locator('#outside').click();}else await input.keyboard.down('Escape').catch(error=>{if(!/closed/i.test(String(error)))throw error;}); /* the box closes on keydown (like VS Code), sometimes before Playwright gets the key result; the next line still proves it closed */await wait(()=>input.isClosed(),'native input closed on '+action);await wait(()=>!host().accountBusy,'input cleanup');assert.equal(f.requests.filter(r=>r.method==='account/login/start').length,count);assert.equal(host().account.state.signedIn,false);}
  assert.equal(f.panels.filter(p=>!p.fixtureWebview.dead).length,0,'Sign in never opens a page');
 }],
 ['3 version number and tested badge have separate boxes and breathing room',async()=>{
  await clean();const {web}=await page();const result=await web.locator('#section-program .key-values dd').first().evaluate(node=>{const badge=node.querySelector('.status-chip'),range=document.createRange();range.selectNodeContents(node.firstChild);const a=range.getBoundingClientRect(),b=badge.getBoundingClientRect();return {gap:b.left-a.right,sameRow:Math.abs((a.top+a.bottom)/2-(b.top+b.bottom)/2)<=1};});assert.ok(result.gap>=8,'At least 8px between version and badge');assert.ok(result.sameRow);const geometry=await web.evaluate(auditAlignment);assert.deepEqual(geometry.issues,[]);
 }],
 ['4 sub-page Back has no persistent blue decoration, and returns in the same tab',async()=>{
  await clean();const {panel,web}=await page();await web.locator('[data-action=usage]').click();await web.locator('#usageRoot').waitFor();await web.mouse.move(1000,850);
  const style=await web.locator('.page-back button').evaluate(node=>{const s=getComputedStyle(node);return {decoration:s.textDecorationLine,color:s.color,link:getComputedStyle(document.querySelector('a')??node).color,muted:getComputedStyle(document.body).getPropertyValue('--vscode-descriptionForeground').trim()};});
  assert.equal(style.decoration,'none');const expected=await web.evaluate(()=>{const n=document.createElement('i');n.style.color='var(--vscode-descriptionForeground)';document.body.append(n);const c=getComputedStyle(n).color;n.remove();return c;});assert.equal(style.color,expected);
  await web.locator('.page-back button').click();await web.locator('#settingsRoot').waitFor();assert.equal(f.active.id,panel.id);
 }],
 ['5 MCP sidebar rows share a baseline, have no separators and preserve descenders',async()=>{
  await clean({mcpServers:servers});const view=f.resolveView('xedoc.mcp'),web=await f.mount(view,360);await web.locator('.mcp-entry').first().waitFor();
  await web.evaluate(()=>document.fonts.ready);const rows=await web.evaluate(()=>[...document.querySelectorAll('.mcp-entry')].map(node=>{const title=node.querySelector('strong'),status=node.querySelector('.mcp-status'),a=title.getBoundingClientRect(),b=status.getBoundingClientRect(),s=getComputedStyle(title);return {border:parseFloat(getComputedStyle(node).borderBottomWidth),centers:Math.abs((a.top+a.bottom)/2-(b.top+b.bottom)/2),scroll:title.scrollHeight,client:title.clientHeight,line:parseFloat(s.lineHeight),font:parseFloat(s.fontSize)};}));
  assert.equal(rows.length,servers.length);for(const row of rows){assert.equal(row.border,0);assert.ok(row.centers<=1,'Status belongs on the name baseline');assert.ok(row.scroll<=row.client+1,'No descenders clipped');assert.ok(row.line>=row.font*1.2,'Readable name line box');}
  const geometry=await web.evaluate(auditAlignment);assert.deepEqual(geometry.issues,[]);
  for(const [kind,selector]of [['account','.settings-mcp-entry'],['mcp','.mcp-server']]){const target=await page(kind);await target.web.locator(selector).first().waitFor();const borders=await target.web.locator(selector).evaluateAll(nodes=>nodes.map(n=>parseFloat(getComputedStyle(n).borderBottomWidth)));assert.equal(borders.length,servers.length);assert.ok(borders.every(width=>width===0),'No MCP separators in '+kind);}
 }],
 ['6 native chat menu is ordered by use with destructive actions last',async()=>{
  const {sidebar}=await clean();const row=sidebar.locator('[data-chat-id]').first();await row.waitFor();await f.contextAction(sidebar,row);
  assert.deepEqual(await sidebar.locator('#nativeContextFixture [role=menuitem]').evaluateAll(nodes=>nodes.map(n=>n.textContent)),['Open Chat','Rename Chat','Pin Chat','Move Chat to Group','Fork Chat','Archive Chat','Delete Chat']);assert.equal(await sidebar.locator('#nativeContextFixture [role=separator]').count(),1);
  await screenshots(sidebar,'chat_context_menu_native_adapter');
  await sidebar.locator('[data-native-command="xedoc.openChat"]').click();await wait(()=>f.active?.viewType==='xedoc.chat','context Open Chat');await sidebar.locator('#nativeContextFixture').evaluate(n=>n.remove());
 }],
 ['7 MCP native header has no configured/running counters and keeps its two actions',async()=>{
  await clean({mcpServers:servers});const view=f.resolveView('xedoc.mcp');const web=await f.mount(view,360);await web.locator('.mcp-entry').first().waitFor();assert.equal(view.description??'','');
  assert.deepEqual(f.packageJson.contributes.menus['view/title'].filter(m=>m.when==='view == xedoc.mcp').map(m=>m.command),['xedoc.mcpRefresh','xedoc.mcpOpenPanel']);const settings=await page();assert.equal(/\d+ configured|\d+ running/.test(await settings.web.locator('#section-mcp h2').textContent()),false);const mcp=await page('mcp');assert.equal(/\d+ configured|\d+ running/.test(await mcp.web.locator('.description').first().textContent()),false);
 }],
 ['8a Reload rereads config/list and confirms visibly inside the Settings MCP card',async()=>{
  await clean({mcpServers:servers});const {web}=await page();await web.locator('.settings-mcp-entry').first().waitFor();const before=f.requests.length;
  await f.writeFile(f.home+'/fixture-overrides.json',JSON.stringify({mcpServers:[...servers,{name:'server-added',runtimeStatus:null,httpOrigin:null,authStatus:'unsupported'}]}));await web.locator('[data-action=reloadMcp]').click();await web.getByText('server-added',{exact:true}).waitFor();
  await web.locator('#section-mcp #mcpNotice').getByText(/^✓ MCP settings reloaded at \d{2}:\d{2}:\d{2} · \d+ servers · added: server-added$/).waitFor({timeout:2500});assert.ok(await web.locator('#section-mcp #mcpNotice.mcp-notice-ok').count(),'reload result is shown green');assert.equal(await web.locator('[data-action=reloadMcp]').isDisabled(),false,'button is usable again');
  const calls=f.requests.slice(before);assert.ok(calls.some(r=>r.method==='config/mcpServer/reload'));assert.ok(calls.some(r=>r.method==='mcpServerStatus/list'&&!r.params.threadId));const added=web.locator('.settings-mcp-entry').filter({has: web.getByText('server-added',{exact:true})});await added.locator('[data-action=testMcp]').click();await wait(()=>[...host().mcp.servers.values()].find(s=>s.name==='server-added')?.test?.state==='ok','added server tested');await added.locator('.mcp-tested,.server-tools[title^="Tools found by the test"]').waitFor();await added.locator('[data-action=mcp]').click();await web.locator('#mcpRoot').waitFor();await web.locator('.mcp-server').filter({has:web.getByText('server-added',{exact:true})}).locator('[data-mcp-action=toggle][aria-expanded=true]').waitFor();
 }],
 ['8b testing one MCP server preserves every other server, text and order',async()=>{
  await clean({mcpServers:servers,mcpProbeNoise:true,mcpLateProbeNoise:true});const {web}=await page();await web.locator('.settings-mcp-entry').first().waitFor();
  for(let target=0;target<servers.length;target++){
   const peers=()=>web.locator('.settings-mcp-entry').evaluateAll((nodes,target)=>nodes.filter((_,i)=>i!==target).map(n=>n.innerHTML),target),before=await peers(),peerState=()=>JSON.stringify([...host().mcp.servers.values()].filter((_,i)=>i!==target)),snapshot=peerState(),observed=[];
   const record=()=>observed.push(peerState());host().mcp.on('changed',record);await web.evaluate(target=>{window.__peerChanges=[];window.__peerObserver=new MutationObserver(()=>window.__peerChanges.push([...document.querySelectorAll('.settings-mcp-entry')].filter((_,i)=>i!==target).map(n=>n.innerHTML)));window.__peerObserver.observe(document.getElementById('settingsRoot').parentElement,{childList:true,subtree:true});},target);
   await web.locator('[data-action=testMcp]').nth(target).click();await wait(()=>[...host().mcp.servers.values()][target].test?.state==='ok','target tested');await web.locator('.settings-mcp-entry').nth(target).locator('.mcp-tested,.server-tools[title^="Tools found by the test"]').waitFor();
   await host().service.client.request('config/read',{includeLayers:false});await web.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   host().mcp.off('changed',record);const visible=await web.evaluate(()=>{window.__peerObserver.disconnect();return window.__peerChanges;});assert.ok(observed.length>0);for(const state of observed)assert.equal(state,snapshot,'A peer must not change even transiently during a probe');for(const state of visible)assert.deepEqual(state,before,'Every rendered peer row must remain unchanged');assert.equal(peerState(),snapshot);assert.deepEqual(await peers(),before);assert.equal(await web.locator('.settings-mcp-entry .server-name').allTextContents().then(n=>n.join(',')),servers.map(s=>s.name).join(','));
   await web.locator('.settings-mcp-entry [data-action=mcp]').nth(target).click();await web.locator('#mcpRoot').waitFor();await web.locator('.mcp-server').filter({has:web.getByText(servers[target].name,{exact:true})}).locator('[data-mcp-action=toggle][aria-expanded=true]').waitFor();await web.locator('.page-back button').click();await web.locator('#settingsRoot').waitFor();
  }
  const liveError='Live chat startup failed';await f.writeFile(f.home+'/fixture-overrides.json',JSON.stringify({mcpServers:servers,mcpProbeNoise:true,mcpLateProbeNoise:true,mcpLiveFailure:liveError}));const peersBefore=JSON.stringify([...host().mcp.servers.values()].slice(1)),beforeProbe=f.requests.filter(call=>call.method==='mcpServerStatus/list'&&call.params?.serverName===servers[0].name).length;await web.locator('[data-action=testMcp]').first().click();await wait(()=>f.requests.filter(call=>call.method==='mcpServerStatus/list'&&call.params?.serverName===servers[0].name).length>beforeProbe&&[...host().mcp.servers.values()][0].test?.state==='ok','live failure probe completes');await host().service.client.request('config/read',{includeLayers:false});const target=web.locator('.settings-mcp-entry').first();await target.locator('.mcp-error-copy').waitFor();assert.equal(await target.locator('.mcp-status').getAttribute('title'),f.version>='0.7.1'?'The server could not start.':'Error: The server could not start.','short sentence in the state');assert.equal(await target.locator('.mcp-error-copy').getAttribute('data-copy-text'),liveError);await target.locator('.mcp-error-copy').click();await target.locator('.mcp-error-copy').filter({hasText:'Copied ✓'}).waitFor();assert.equal(JSON.stringify([...host().mcp.servers.values()].slice(1)),peersBefore,'Live-error probe leaves every peer unchanged');
 }],
 ['9 new-chat tips rotate without the removed mention tip',async()=>{
  const {sidebar}=await clean(),seen=[];for(let n=0;n<5;n++){const c=await chat(sidebar);await c.web.locator('#emptyTip').waitFor();const tip=await c.web.locator('#emptyTip').textContent();assert.ok(!tip.includes('@ mentions'));seen.push(tip);c.panel.dispose();}assert.equal(new Set(seen).size,3);assert.ok(seen.every(t=>/AGENTS\.md|commands|Shift\+Tab|# to save a rule/.test(t)));
 }],
 ['9b chat, restored chat, Settings, Usage and MCP tabs use the Xedoc icon',async()=>{
  const {sidebar}=await clean(),c=await chat(sidebar);const check=panel=>{assert.ok(panel.iconPath?.light?.fsPath.endsWith('/media/xedoc-tab-light.svg'),'Light tab icon');assert.ok(panel.iconPath?.dark?.fsPath.endsWith('/media/xedoc-tab-dark.svg'),'Dark tab icon');};check(c.panel);
  for(const kind of ['account','usage','mcp'])check((await page(kind)).panel);
  if(f.root===process.cwd()){
   await mkdir(directory,{recursive:true});const tabs=await f.context.newPage(),origin=new URL(c.web.url()).origin;
   for(const color of ['dark','light'])for(const [kind,title]of [['settings','Xedoc Settings'],['usage','Usage'],['mcp','MCP servers']]){const names=['New chat',title],p=f.active;await tabs.setContent(`<style>${theme(color)}body{margin:0;background:var(--vscode-editor-background);color:var(--vscode-foreground);font:13px/1.5 sans-serif}.tabs{display:flex;align-items:center;gap:1px;background:var(--vscode-panel-border)}.tab{display:flex;align-items:center;gap:8px;padding:8px 14px;background:var(--vscode-sideBar-background)}img{height:16px;width:16px}</style><div class="tabs">${names.map((name,index)=>`<span class="tab"><img src="${origin}/asset/media/${(index===0?c.panel:p).iconPath[color].fsPath.split('/').at(-1)}" alt="">${name}</span>`).join('')}</div>`);await tabs.locator('.tabs').screenshot({path:`${directory}/part0_5_2_editor_tabs_${kind}_native_adapter_${color}.png`});}await tabs.close();
  }
  // A serializer-restored panel also receives the icon, independently of tab creation.
  const restored=f.panel('xedoc.chat','Restoring chat');await f.serializers.get('xedoc.chat').deserializeWebviewPanel(restored,{threadId:c.id});check(restored);
 }],
 ];
 for(const [name,body]of cases)try{await f.run('Release 0.5.2 '+name,async()=>{const before=f.errors.length;await body();assert.deepEqual(f.errors.slice(before),[]);return 'Visible result and actual host/request state verified';});}catch{/* Continue independent mutation cases and record every finding. */}finally{await f.closeNativeInput();f.interactiveInput=false;}
}
