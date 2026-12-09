/** Native tab closure: disposed getters throw before onDidDispose listeners run. */
export async function exerciseClosing(f){
 const {assert,mount,commands}=f,host=()=>f.host;
 const wait=async(fn,label)=>{const limit=Date.now()+5000;while(Date.now()<limit){if(await fn())return;await new Promise(done=>setTimeout(done,25));}throw Error('Close/reopen timeout: '+label);};
 async function chrome(label,command){const page=await f.context.newPage();await page.setContent('<button>Close</button>');await page.exposeFunction('__native',()=>f.mock.commands.executeCommand(command));await page.getByRole('button').evaluate((button,label)=>{button.textContent=label;button.onclick=()=>window.__native();},label);await page.getByRole('button',{name:label,exact:true}).click();await page.close();}
 async function settings(sidebar){await sidebar.locator('[data-command=account]').click();await wait(()=>f.panelKind(f.active)==='xedoc.account'&&!f.active.fixtureWebview.dead,'Settings opens');const page=await mount(f.active);await page.waitForSelector('#settingsRoot');return page;}
 for(let cycle=1;cycle<=2;cycle++)for(const action of ['close chat then single click','Close All → Settings','Close All → Settings Back','Close All → MCP gear','Close All → Usage','Close All → two chats','Close group → reopen pages']){
  try{await f.run('Tab closure cycle '+cycle+': '+action,async()=>{
   await f.writeFile(f.home+'/fixture-overrides.json','{}');await f.reset();await commands.get('xedoc.refresh')();
   const view=f.resolveView('xedoc.chats'),sidebar=await mount(view,360),ids=[];
   for(let n=0;n<2;n++){await commands.get('xedoc.newChat')();const id=[...host().panels].find(([,panel])=>panel===f.active)[0];ids.push(id);const seeded=host().service.chats.get(id);await host().service.send(id,'Saved fixture request');await f.until(()=>!seeded.running&&!seeded.starting,'used closing chat');}
   const chat=host().panels.get(ids[0]);await mount(chat);await sidebar.waitForSelector(`[data-chat-id="${ids[0]}"]`);
   const start=f.errors.length;
   if(action==='close chat then single click'){
    chat.reveal();const captured=chat.webview;await chrome('Close tab','workbench.action.closeActiveEditor');
    assert.throws(()=>chat.webview,/Webview is disposed/);assert.throws(()=>chat.reveal(),/Webview is disposed/);await assert.rejects(captured.postMessage({type:'afterClose'}),/Webview is disposed/);
    await sidebar.locator(`[data-chat-id="${ids[0]}"] .chat-name`).click();await wait(()=>!!host().panels.get(ids[0])&&host().panels.get(ids[0])!==chat,'closed chat replaced by a new tab');/* 0.5.5: a closed idle chat is released, so it is loaded again first */await (await mount(host().panels.get(ids[0]))).waitForSelector('#input');
   }else{
    const page=await settings(sidebar);await page.locator('[data-action=usage]').click();await wait(()=>f.panelKind(f.active)==='xedoc.usage','Usage seeded');await mount(f.active);
    await commands.get('xedoc.mcpOpenPanel')();await mount(f.active);await commands.get('xedoc.usage')();await mount(f.active);await commands.get('xedoc.sounds')();await mount(f.active);
    const closed=f.panels.filter(panel=>!panel.fixtureWebview.dead);await chrome(action.startsWith('Close group')?'Close group':'Close All Editors',action.startsWith('Close group')?'workbench.action.closeEditorsInGroup':'workbench.action.closeAllEditors');assert.ok(closed.every(panel=>panel.fixtureWebview.dead));
    if(action.endsWith('Settings'))await settings(sidebar);
    else if(action.endsWith('Settings Back')){await (await settings(sidebar)).locator('[data-action=usage]').click();await wait(()=>f.panelKind(f.active)==='xedoc.usage','Usage opened');await (await mount(f.active)).locator('[data-action=account]').first().click();await wait(()=>f.panelKind(f.active)==='xedoc.account','Settings Back works');await (await mount(f.active)).waitForSelector('#settingsRoot');}
    else if(action.endsWith('MCP gear')){const page=await f.context.newPage();await page.setContent('<button>MCP settings</button>');await page.exposeFunction('__gear',()=>commands.get('xedoc.mcpOpenPanel')());await page.getByRole('button').evaluate(button=>button.onclick=()=>window.__gear());await page.getByRole('button').click();await wait(()=>f.panelKind(f.active)==='xedoc.mcp'&&!f.active.fixtureWebview.dead,'new MCP');await (await mount(f.active)).waitForSelector('#mcpRoot');await page.close();}
    else if(action.endsWith('Usage')){await (await settings(sidebar)).locator('[data-action=usage]').click();await wait(()=>f.panelKind(f.active)==='xedoc.usage'&&!f.active.fixtureWebview.dead,'new Usage');await (await mount(f.active)).waitForSelector('#usageRoot');}
    else if(action.endsWith('two chats')){for(const id of ids){await sidebar.locator(`[data-chat-id="${id}"] .chat-name`).click();await wait(()=>host().panels.has(id)&&!host().panels.get(id).fixtureWebview.dead,'chat reopened');await (await mount(host().panels.get(id))).waitForSelector('#input');}assert.equal(host().panels.size,2);}
    else{await settings(sidebar);await commands.get('xedoc.sounds')();const sound=await mount(f.active);const modern=sound.locator('[data-setting="sound.volume"]');if(await modern.count()){await modern.fill('100');await modern.press('Tab');}else{await sound.locator('[data-setting=volume]').focus();await sound.keyboard.press('End');}await wait(()=>f.settings['sound.volume']===100,'Sounds remains interactive');}
    for(const panel of closed)assert.throws(()=>panel.webview,/Webview is disposed/);
   }
   await sidebar.locator('[data-folder=all]').click();await sidebar.waitForSelector('[data-folder=all][aria-pressed=true]');await sidebar.locator('[data-folder=this]').click();await sidebar.waitForSelector('[data-folder=this][aria-pressed=true]');
   assert.deepEqual(f.errors.slice(start),[],'No disposed-webview exception, error notification or sidebar failure');assert.equal(host().tree.error,undefined);return 'New live panels and sidebar controls work; closed getters/reveal throw; no unexpected error';
  });}catch{/* Record every independent failure in mutation runs; none is omitted. */}
 }
}
