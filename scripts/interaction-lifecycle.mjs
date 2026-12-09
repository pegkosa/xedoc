/** Recreated native objects must keep their real controls and host bindings alive. */
import {join} from 'node:path';
export async function exerciseLifecycle(f){
 const {assert,mount,commands,contextAction,home}=f;
 const host=()=>f.host;
 const wait=async(predicate,label)=>{const end=Date.now()+5000;while(Date.now()<end){if(await predicate())return;await new Promise(done=>setTimeout(done,25));}throw Error('Lifecycle timeout: '+label);};
 const lastModel=view=>view.fixtureWebview.messages.filter(message=>message.type==='sidebarState').at(-1)?.model;
 const cases=[];let sequence=0;
 async function run(name,body){cases.push(name);try{await f.run(name,body);}catch{/* Keep failed results and exercise the remaining independent cases. */}}
 async function clean(){
  await f.writeFile(join(home,'fixture-overrides.json'),'{}');await f.reset();await commands.get('xedoc.refresh')();
  for(const id of [...host().pins])await commands.get('xedoc.unpin')({xedocThreadId:id,xedocSelectedIds:[id]});
  if(host().tree.allFolders)await commands.get('xedoc.toggleFolders')();
  await commands.get('xedoc.newChat')();const panel=f.active,id=[...host().panels].find(([,value])=>value===panel)?.[0];assert.ok(id);const seeded=host().service.chats.get(id);await host().service.send(id,'Saved fixture request');await f.until(()=>!seeded.running&&!seeded.starting,'used lifecycle chat');
  const page=await mount(panel);await page.waitForSelector('#input');
  const view=f.resolveView('xedoc.chats'),mcp=f.resolveView('xedoc.mcp');const sidebar=await mount(view,360),mcpPage=await mount(mcp,360);
  await sidebar.waitForSelector(`[data-chat-id="${id}"]`);await mcpPage.waitForSelector('.mcp-row');
  return {id,panel,page,view,mcp,sidebar,mcpPage};
 }
 async function transition(item,kind){
  if(kind==='container hide/show'){item.view.visible=false;item.view.visibility.fire();item.mcp.visible=false;item.mcp.visibility.fire();}
  if(kind==='Chats collapse/expand'){await item.sidebar.locator('[data-collapse=chats]').click();assert.equal(await item.sidebar.locator('#section-chats').isVisible(),false);await item.sidebar.locator('[data-collapse=chats]').click();assert.equal(await item.sidebar.locator('#section-chats').isVisible(),true);}
  if(kind==='MCP show/hide'){item.mcp.visible=false;item.mcp.visibility.fire();item.mcp.visible=true;item.mcp.visibility.fire();}
  // VS Code may recreate both iframe views during any container/layout transition.
  // Resolve replacements BEFORE delivering the old objects' disposal events.
  const view=f.resolveView('xedoc.chats'),mcp=f.resolveView('xedoc.mcp');
  const sidebar=await mount(view,360),mcpPage=await mount(mcp,360);
  await sidebar.waitForSelector(`[data-chat-id="${item.id}"]`);await mcpPage.waitForSelector('.mcp-row');
  item.view.dispose();item.mcp.dispose();await item.sidebar.close();await item.mcpPage.close();
  view.visible=true;view.visibility.fire();mcp.visible=true;mcp.visibility.fire();
  return {...item,view,mcp,sidebar,mcpPage};
 }
 const actions=['single click','hover Pin','hover Unpin','context Pin','context Unpin','New group','This folder / All folders','Settings link','MCP gear','MCP Refresh'];
 for(const kind of ['re-resolve and late disposal','container hide/show','Chats collapse/expand','MCP show/hide'])for(const action of actions){
  await run('Lifecycle: '+kind+' → '+action,async()=>{
   let item=await clean();const {id}=item;
   if(action.includes('Unpin')){await commands.get('xedoc.pin')({xedocThreadId:id,xedocSelectedIds:[id]});await item.sidebar.waitForSelector(`[data-chat-id="${id}"] [data-command=unpin]`,{state:'attached'});}
   if(action==='single click'){item.panel.dispose();host().tree.refresh();await wait(()=>lastModel(item.view)?.activeId===undefined,'closed tab reflected before replacement');}
   item=await transition(item,kind);const {sidebar,view,mcp,mcpPage}=item,errorStart=f.errors.length;
   const row=()=>sidebar.locator(`[data-chat-id="${id}"]`),before=view.fixtureWebview.messages.length,mcpBefore=mcp.fixtureWebview.messages.length;
   if(action==='single click'){
    await row().locator('.chat-name').click();await wait(()=>host().panels.has(id),'new tab opened');const page=await mount(host().panels.get(id));await page.waitForSelector('#input');assert.ok(f.active===host().panels.get(id),'The opened chat is active');assert.equal(await sidebar.locator('.chat-row.selected').count(),1);
    await wait(()=>view.fixtureWebview.messages.slice(before).some(message=>message.model?.activeId===id),'new view receives active-tab state');
   }else if(action.includes('Pin')||action.includes('Unpin')){
    const pin=!action.includes('Unpin'),command=pin?'pin':'unpin';
    if(action.startsWith('context'))await contextAction(sidebar,row(),'xedoc.'+command);else{/* the list may redraw right after the view is shown again; a redrawn row loses :hover, so hover and click again until it lands */const end=Date.now()+10000;for(;;){try{await row().hover();await row().locator(`[data-command=${command}]`).click({timeout:1000});break;}catch(error){if(host().pins.includes(id)===pin)break;if(Date.now()>end)throw error;}}}
    await wait(()=>host().pins.includes(id)===pin,'pin state saved');
    await sidebar.locator(`[data-chat-id="${id}"] [data-command=${pin?'unpin':'pin'}]`).waitFor({state:'attached'});
    assert.equal(await sidebar.locator('[data-collapse^="pinned:"]').count(),pin?1:0);
    assert.equal(f.globalData.get('pinnedChats').includes(id),pin);
   }else if(action==='New group'){
    const name='Lifecycle group '+ ++sequence;f.dialogAnswer=name;const start=f.requests.length;await sidebar.locator('[data-command=newGroup]').click();
    const group=sidebar.locator('.chat-group').filter({has:sidebar.locator('.group-name:text-is("'+name+'")')});await group.waitFor();assert.equal(await group.locator('.count-badge').textContent(),'0');assert.ok(await group.locator('[data-drop-section]').count());assert.ok(f.requests.slice(start).some(call=>call.method==='threadSection/create'&&call.params.name===name));
   }else if(action==='This folder / All folders'){
    for(const scope of ['all','this']){await sidebar.locator(`[data-folder=${scope}]`).click();await sidebar.waitForSelector(`[data-folder=${scope}][aria-pressed=true]`);assert.equal(host().tree.allFolders,scope==='all');}
   }else if(action==='Settings link'){
    await sidebar.locator('[data-command=account]').click();await wait(()=>f.panelKind(f.active)==='xedoc.account','Settings opened');await (await mount(f.active)).waitForSelector('#settingsRoot');
    await wait(()=>view.fixtureWebview.messages.slice(before).some(message=>message.model&&message.model.activeId===undefined),'new view observes leaving the chat');
   }else if(action==='MCP gear'){
    const chrome=await f.context.newPage();await chrome.setContent('<button title="MCP settings">MCP settings</button>');await chrome.exposeFunction('__gear',()=>commands.get('xedoc.mcpOpenPanel')());await chrome.evaluate(()=>document.querySelector('button').onclick=()=>window.__gear());await chrome.getByRole('button').click();
    await wait(()=>f.panelKind(f.active)==='xedoc.mcp','MCP page opened');await (await mount(f.active)).waitForSelector('#mcpRoot');await wait(()=>mcp.fixtureWebview.messages.length>mcpBefore,'new MCP view remains live after opening its page');assert.equal(await mcpPage.locator('.mcp-row').count(),1);assert.equal(f.packageJson.contributes.commands.find(command=>command.command==='xedoc.mcpOpenPanel').icon,'$(settings-gear)');await chrome.close();
   }else{
    await f.writeFile(join(home,'fixture-overrides.json'),JSON.stringify({mcp:{toolsError:'Lifecycle refresh result'}}));const start=f.requests.length;
    const chrome=await f.context.newPage();await chrome.setContent('<button title="Refresh MCP Servers">Refresh</button>');await chrome.exposeFunction('__refresh',()=>commands.get('xedoc.mcpRefresh')());await chrome.evaluate(()=>document.querySelector('button').onclick=()=>window.__refresh());await chrome.getByRole('button').click();
    await wait(()=>mcp.fixtureWebview.messages.length>mcpBefore,'new MCP view receives refresh state');await mcpPage.locator('.mcp-error-message[title="Lifecycle refresh result"]').getByText('The server could not start.',{exact:true}).waitFor();assert.ok(f.requests.slice(start).some(call=>call.method==='mcpServerStatus/list'));assert.ok(mcp.fixtureWebview.messages.length>mcpBefore);await chrome.close();
   }
   assert.deepEqual(f.errors.slice(errorStart),[],'No disposed-webview or unexpected error after the transition');return 'PASS: new view, real action, visible result and host state';
  });
 }
 async function open(kind){
  if(kind==='Navigation'){await commands.get('xedoc.account')();let page=await mount(f.active);await page.locator('[data-action=usage]').click();await wait(()=>f.panelKind(f.active)==='xedoc.usage','Usage opens');page=await mount(f.active);await page.locator('[data-action=account]').first().click();await wait(()=>f.panelKind(f.active)==='xedoc.account','Back opens Settings');}
  else await commands.get({Settings:'xedoc.account',MCP:'xedoc.mcpOpenPanel',Usage:'xedoc.usage',Sounds:'xedoc.sounds'}[kind])();
  return {panel:f.active,page:await mount(f.active)};
 }
 for(const kind of ['Settings','MCP','Usage','Navigation','Sounds'])await run('Lifecycle: recreate '+kind+' and deliver old listeners late',async()=>{
  await clean();const old=await open(kind),late=old.panel.captureDispose(),oldReceive=old.panel.fixtureWebview.captureReceive();old.panel.dispose();const next=await open(kind);assert.ok(next.panel!==old.panel,'Disposed panel must be replaced');late();
  const before=f.errors.length;
  if(kind==='Settings'){
   const value=f.settings.stepsView==='brief'?'detailed':'brief';await next.page.locator('[data-setting=stepsView]').selectOption(value);await wait(()=>f.settings.stepsView===value,'new Settings saves');await next.page.waitForFunction(()=>document.getElementById('settingsFeedback').textContent==='Saved.');
  }else if(kind==='MCP'){
   await f.writeFile(join(home,'fixture-overrides.json'),JSON.stringify({mcp:{toolsError:'Recreated MCP page'}}));await next.page.locator('[data-mcp-action=reload]').click();const toggle=next.page.locator('[data-mcp-action=toggle]').first();if(await toggle.count()&&await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();await next.page.locator('[data-copy-text="Recreated MCP page"]').first().waitFor();await next.page.getByText('The server could not start.',{exact:true}).first().waitFor();
  }else if(kind==='Usage'){
   const value=host().usageZone==='utc'?'local':'utc';await next.page.locator('#usageZone').selectOption(value);await wait(()=>host().usageZone===value,'new Usage filter saved');assert.equal(await next.page.locator('#usageZone').inputValue(),value);
  }else if(kind==='Navigation'){
   await next.page.locator('[data-action=usage]').click();await wait(()=>f.panelKind(f.active)==='xedoc.usage','Usage opens');await (await mount(f.active)).locator('[data-action=account]').first().click();await wait(()=>f.panelKind(f.active)==='xedoc.account','Back returns');
  }else{
   const value=f.settings['sound.volume']===100?0:100,modern=next.page.locator('[data-setting="sound.volume"]');if(await modern.count()){await modern.fill(String(value));await modern.press('Tab');}else{await next.page.locator('[data-setting=volume]').focus();await next.page.keyboard.press(value===0?'Home':'End');}await wait(()=>f.settings['sound.volume']===value,'new Sounds saves');assert.equal(await (await modern.count()?modern:next.page.locator('[data-setting=volume]')).inputValue(),String(value));
  }
  const again=await open(kind);assert.ok(again.panel===next.panel,'Opening again reveals the replacement, with no duplicate tab');assert.equal(f.panels.filter(panel=>panel.viewType===next.panel.viewType&&!panel.fixtureWebview.dead).length,1);
  const step=f.settings.stepsView,volume=f.settings['sound.volume'],zone=host().usageZone,requests=f.requests.length,chats=host().panels.size;
  oldReceive(kind==='Settings'?{type:'setPreference',requestId:'obsolete',key:'stepsView',value:step==='brief'?'detailed':'brief'}:kind==='MCP'?{action:'reload'}:kind==='Usage'?{type:'usageFilter',value:{zone:zone==='utc'?'local':'utc'}}:kind==='Sounds'?{type:'update',key:'volume',value:volume===100?0:100}:{type:'newChat'});
  await new Promise(done=>setTimeout(done,120));assert.equal(f.settings.stepsView,step);assert.equal(f.settings['sound.volume'],volume);assert.equal(host().usageZone,zone);assert.equal(host().panels.size,chats);assert.ok(!f.requests.slice(requests).some(call=>call.method==='config/mcpServer/reload'));assert.deepEqual(f.errors.slice(before),[]);
  return 'PASS: replacement controls work; obsolete disposal and messages cannot affect it';
 });
 await run('Lifecycle: serializer restores a chat and survives late old-panel disposal',async()=>{
  const item=await clean();assert.ok(f.serializers.get('xedoc.chat'),'Chat serializer registered');await item.page.locator('#mode').click();await item.page.locator('[data-popup-choice=mode][data-value=write]').click();await item.page.waitForFunction(()=>document.getElementById('modeLabel').textContent==='Write');await item.page.locator('#input').fill('Saved draft survives reload');const saved=await item.page.evaluate(()=>window.acquireVsCodeApi().getState());assert.equal(saved.threadId,item.id);
  const late=item.panel.captureDispose();await f.reset();const serializer=f.serializers.get('xedoc.chat'),restored=f.panel('xedoc.chat','Restoring chat');restored.fixtureWebview.initialState=saved;await serializer.deserializeWebviewPanel(restored,saved);const page=await mount(restored);await page.waitForSelector('#input');assert.equal(await page.locator('#input').inputValue(),'Saved draft survives reload');late();assert.ok(host().panels.get(item.id)===restored,'Restored panel owns the chat');await page.waitForFunction(()=>document.getElementById('modeLabel').textContent==='Write');assert.equal(host().service.chats.get(item.id).settings.reviewer,'user');
  const answers=await page.locator('.row.assistant').count();await page.locator('#input').fill('Serializer interaction turn');await page.keyboard.press('Enter');await page.locator('.row.user').filter({hasText:'Serializer interaction turn'}).waitFor();await page.waitForFunction(count=>document.querySelectorAll('.row.assistant').length>count,answers);assert.match(await page.locator('.row.user').last().textContent(),/Serializer interaction turn/);assert.ok(f.requests.some(call=>call.method==='turn/start'&&call.params.threadId===item.id));return 'PASS: same thread, saved draft, one replacement and streamed answer';
 });
 await run('Lifecycle: overlapping serializer calls keep only the newest owner',async()=>{
  const item=await clean(),serializer=f.serializers.get('xedoc.chat');assert.ok(serializer);const first=f.panel('xedoc.chat','First restore'),second=f.panel('xedoc.chat','Second restore'),saved={threadId:item.id,draft:'Newest draft'};first.fixtureWebview.initialState=saved;second.fixtureWebview.initialState=saved;
  await Promise.all([serializer.deserializeWebviewPanel(first,saved),serializer.deserializeWebviewPanel(second,saved)]);assert.equal(first.fixtureWebview.dead,true);first.dispose();assert.ok(host().panels.get(item.id)===second,'Newest restore owns the chat');const page=await mount(second);await page.waitForSelector('#input');await page.locator('#commands').click();await page.locator('#commandFilter').fill('status');await page.locator('[data-value=status]').click();await page.locator('.info-card:not([hidden])').waitFor();return 'PASS: newest restore keeps its own menu and host bindings';
 });
 await run('Lifecycle: a late old activation disposal preserves the new status bar and queue',async()=>{
  await clean();const old=host(),oldStatus=f.statusItems.at(-1);await f.reset();const view=f.resolveView('xedoc.chats');await mount(view,360);await commands.get('xedoc.newChat')();const panel=f.active,id=[...host().panels].find(([,value])=>value===panel)[0],page=await mount(panel);await page.locator('#input').fill('nosteer');/* a run Codex cannot steer: the next message is queued (0.5.5) */await page.keyboard.press('Enter');await page.locator('#send[title="Stop turn"]:enabled').waitFor();await page.locator('#input').fill('queued in new activation');await page.keyboard.press('Enter');await wait(()=>host().service.chats.get(id).queued?.length===1,'new queue');old.dispose();oldStatus.dispose();
  const status=f.statusItems.at(-1);await wait(()=>status.text.includes('1 running'),'new status text');assert.equal(status.visible,true);assert.equal(f.workspaceData.get('queuedDrafts')[id][0],'queued in new activation');
  const chrome=await f.context.newPage();await chrome.setContent('<button>Status</button>');await chrome.exposeFunction('__status',()=>f.mock.commands.executeCommand(status.command));await chrome.evaluate(()=>document.querySelector('button').onclick=()=>window.__status());await chrome.getByRole('button').click();assert.equal(f.focusedView,'xedoc.chats.focus');await chrome.close();await page.locator('#send').click();await wait(()=>!host().service.chats.get(id).running,'stopped lifecycle fixture');return 'PASS: new status remains visible, focuses Chats and keeps its queue';
 });
 return cases;
}
