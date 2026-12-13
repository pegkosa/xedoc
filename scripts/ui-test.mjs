import {waitForTestMemory,testBrowserArgs} from './test-memory.mjs';
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve('.test-build/playwright');
const { chromium } = await import('playwright');
const packageVersion = JSON.parse(await readFile('package.json','utf8')).version;
const directory = `docs/design/screenshots_${packageVersion}`;
const regressionScreenshots=process.argv.includes('--regression-screenshots');
const sidebarScreenshots = process.argv.includes('--sidebar-screenshots');
const mcpScreenshots=process.argv.includes('--mcp-screenshots');
const m3Screenshots=process.argv.includes('--m3-screenshots');
const composerScreenshots=process.argv.includes('--composer-screenshots');
const accountScreenshot = process.argv.includes('--account-screenshot');
const imageNames = [];
const noScreenshots = process.argv.includes('--no-screenshots');
if (!noScreenshots) await mkdir(directory, { recursive: true });
await build({ stdin: { contents: `export {chatHtml} from './src/ui/html';export {accountHtml} from './src/ui/account';export {SidebarView} from './src/ui/sidebar';export {nativePage} from './src/ui/page';export {mcpContent} from './src/ui/mcpPage';export {usagePageContent} from './src/ui/m3Pages';export {summarizeUsage,emptyTokenUsage} from './src/engine/usage';export * from './tests/designFixtures';`, resolveDir: process.cwd() }, outfile: '.test-build/design-pages.cjs', bundle: true, platform: 'node', format: 'cjs', plugins: [{ name: 'vscode-test-host', setup(build) { build.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'fixture' })); build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `export const Uri={joinPath:(base,...parts)=>({path:[base.path,...parts].join('/')})};` })); } }] });
const pages = await import('../.test-build/design-pages.cjs');
const palette = {
  dark: { editor:'#1f1f1f',side:'#181818',panel:'#252526',input:'#313131',border:'#3c3c3c',text:'#cccccc',muted:'#9d9d9d',accent:'#0078d4',focus:'#4daafc',button:'#ffffff',selected:'#04395e',ok:'#3fb950',warn:'#d29922',error:'#f85149',hover:'#2a2d2e',code:'#181818' },
  light: { editor:'#ffffff',side:'#f8f8f8',panel:'#f3f3f3',input:'#ffffff',border:'#cecece',text:'#333333',muted:'#616161',accent:'#005fb8',focus:'#005fb8',button:'#ffffff',selected:'#cce6ff',ok:'#238636',warn:'#9a6700',error:'#c72e0f',hover:'#e8e8e8',code:'#f3f3f3' },
};
function theme(name) {
  const p = palette[name];
  const vars = { 'editor-background':p.editor,'sideBar-background':p.side,'editorWidget-background':p.panel,'input-background':p.input,'panel-border':p.border,'widget-border':p.border,'input-border':p.border,'foreground':p.text,'editor-foreground':p.text,'descriptionForeground':p.muted,'input-foreground':p.text,'button-background':p.accent,'button-hoverBackground':p.accent,'button-foreground':p.button,'button-secondaryBackground':p.input,'button-secondaryForeground':p.text,'button-secondaryHoverBackground':p.hover,'focusBorder':p.focus,'textLink-foreground':p.focus,'textLink-activeForeground':p.focus,'list-hoverBackground':p.hover,'list-inactiveSelectionBackground':p.input,'list-activeSelectionBackground':p.selected,'list-activeSelectionForeground':p.text,'badge-background':p.border,'badge-foreground':p.text,'testing-iconPassed':p.ok,'editorWarning-foreground':p.warn,'errorForeground':p.error,'textCodeBlock-background':p.code,'toolbar-hoverBackground':p.hover,'dropdown-background':p.input,'dropdown-foreground':p.text,'font-family':'"Segoe UI", system-ui, sans-serif','font-size':'13px','editor-font-family':'Consolas, monospace','editor-font-size':'12.5px' };
  return `:root{${Object.entries(vars).map(([k,v]) => `--vscode-${k}:${v};`).join('')}}`;
}
let base;
const extension = { path: '' };
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, base); const route = url.pathname;
    if (route.startsWith('/theme-')) { response.setHeader('Content-Type','text/css');response.end(theme(route.includes('light') ? 'light' : 'dark')); return; }
    const posted = []; let receive;
    const webview = { cspSource: base, asWebviewUri: value => base + value.path, postMessage: value => { posted.push(value); return Promise.resolve(true); }, onDidReceiveMessage: handler => { receive = handler; return { dispose() {} }; } };
    let html;
    if (route === '/chat') html = pages.chatHtml(webview, extension);
    if(route==='/usage'){const tokens={...pages.emptyTokenUsage(),totalTokens:18420,inputTokens:16000,outputTokens:2420,cachedInputTokens:4000,reasoningOutputTokens:1200};const summary=pages.summarizeUsage({version:1,turns:[{threadId:'chat-design',turnId:'turn',startedAt:new Date(pages.designNow).toISOString(),model:'gpt-6.2-sol',baseline:pages.emptyTokenUsage(),highWater:tokens,samples:[{at:new Date(pages.designNow).toISOString(),model:'gpt-6.2-sol',tokens}]}]},{now:new Date(pages.designNow),rates:{'gpt-6.2-sol':{input:2,output:10,cachedInput:.5}}});html=pages.nativePage(webview,extension,'Usage',`<div id="usageRoot">${pages.usagePageContent({summary,titles:pages.summarizeUsage({version:1,turns:[]},{now:new Date(pages.designNow)}),zone:'utc',chats:[{id:'chat-design',title:'Fix login bug'}],warning:null})}</div>`);}
    if(route==='/mcp-page')html=pages.nativePage(webview,extension,'MCP servers',`<div id="mcpRoot">${pages.mcpContent(url.searchParams.has('empty')?[]:pages.designMcpServers())}</div>`,'mcp');
    if (route === '/account') html = pages.accountHtml(webview, extension, url.searchParams.has('signedout')?{...pages.designAccount,signedIn:false,keyHint:undefined}:url.searchParams.has('error')?{...pages.designAccount,error:'Could not connect to Codex'}:pages.designAccount, url.searchParams.has('long') ? {...pages.designDetails,models:pages.designModels,home:'/workspace/'+'a'.repeat(300)} : {...pages.designDetails,models:pages.designModels,...(url.searchParams.has('mcp')?{servers:pages.designMcpServers().map(server=>({...server,tools:Object.keys(server.details.tools).length})),running:0}:{})});
    if (route === '/sidebar' || route === '/mcp-sidebar' || route==='/mcp-preview') {
      const provider = new pages.SidebarView(extension, route==='/mcp-preview'?()=>({...pages.designSidebar(),servers:pages.designMcpServers().map(server=>({...server,tools:Object.keys(server.details.tools).length}))}):pages.designSidebar, async () => {}, route === '/mcp-sidebar'||route==='/mcp-preview' ? 'mcp' : 'chats');
      const view = { webview, onDidDispose: () => ({ dispose() {} }) };
      provider.resolveWebviewView(view); posted.length = 0; receive({type:'ready'});
      assert.equal(posted.at(-1)?.type,'sidebarState','Each view must refresh itself after its script is ready');
      if (route === '/mcp-sidebar') assert.equal(view.description,'');
      html = webview.html;
    }
    if (route === '/sidebar-stack') html = `<!doctype html><html><head><meta charset="utf-8"><title>Browser host: two sidebar views</title><style>body{margin:0;background:var(--vscode-sideBar-background);color:var(--vscode-foreground);font:12px 'Segoe UI',sans-serif}h2{font:600 12px 'Segoe UI',sans-serif;padding:8px 12px;margin:0;border-top:1px solid var(--vscode-panel-border);border-bottom:1px solid var(--vscode-panel-border)}iframe{display:block;width:100%;border:0} .divider{height:5px;background:var(--vscode-panel-border)}</style></head><body><h2>Chats</h2><iframe title="Chats" src="${base}/sidebar?theme=${url.searchParams.get('theme')}" style="height:720px"></iframe><div class="divider"></div><h2>MCP servers</h2><iframe title="MCP servers" src="${base}/mcp-sidebar?theme=${url.searchParams.get('theme')}" style="height:205px"></iframe></body></html>`;
    if (html) { response.setHeader('Content-Type','text/html'); response.end(html.replace('</head>', `<link rel="stylesheet" href="${base}/theme-${url.searchParams.get('theme') === 'light' ? 'light' : 'dark'}.css"></head>`)); return; }
    assert.ok(route.startsWith('/dist/') || route.startsWith('/media/'));
    const path = resolve('.' + route); assert.ok(path.startsWith(process.cwd() + '/'));
    response.setHeader('Content-Type', { '.css':'text/css','.js':'text/javascript','.ttf':'font/ttf','.wav':'audio/wav','.svg':'image/svg+xml' }[extname(path)] ?? 'application/octet-stream'); response.end(await readFile(path));
  } catch { response.writeHead(404); response.end(); }
});
await new Promise(done => server.listen(0,'127.0.0.1',done)); base = `http://127.0.0.1:${server.address().port}`;
await waitForTestMemory();const browser = await chromium.launch({ headless:true, args:['--no-sandbox',...testBrowserArgs] });
const errors = [];
const fixtures = { chat: pages.designChat(), sidebar: pages.designSidebar(), models: pages.designModels, failed: pages.designFailedChat(), mcp:pages.designMcpServers(),mcpSidebar:{...pages.designSidebar(),servers:pages.designMcpServers().map(server=>({...server,tools:Object.keys(server.details.tools).length}))},image:pages.designImage,plan:pages.designPlanChat(),rewind:pages.designRewindFiles };
fixtures.chat.settings.effort = 'medium';
fixtures.sidebar.chats.forEach(chat => { chat.pinned = false; });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const screenshot = async (name,target=page) => {
    if(regressionScreenshots&&!/^(composer-(normal|add|commands)|popup-(mode|model)|sidebar|sidebar-narrow|sidebar-two-views|settings-(wide|narrow)|mcp-(view|page|settings))-(dark|light)$/.test(name))return;
    if(mcpScreenshots&&!/^mcp-(view|page|settings)-(dark|light)$/.test(name))return;
    if(m3Screenshots&&!/^(message-actions|rewind|edit|working|changed-files|search|usage|help|plan|steps|copy|copy-failed|titles-sidebar|settings-wide|settings-narrow)-(dark|light)$/.test(name))return;
    if(composerScreenshots&&!/^composer-(normal|add|commands)-(dark|light)$/.test(name))return;
    if (noScreenshots) return;
    if (sidebarScreenshots && !name.startsWith('sidebar')) return;
    if (accountScreenshot && name !== 'settings-wide-dark') return;
    await target.screenshot({path:`${directory}/${name}.png`,...(target===page?{fullPage:true}:{})}); imageNames.push(name);
  };
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({fixtures,now}) => {
    Date.now = () => now;
    window.__messages = []; let saved;
    window.acquireVsCodeApi = () => ({ getState: () => saved, setState: value => {saved = value;}, postMessage: message => {
      window.__messages.push(message);
      if(message.type==='setPreference'&&!window.__settingsHold)setTimeout(()=>window.postMessage({type:'settingResult',requestId:message.requestId,key:message.key,ok:!window.__settingsFail,message:window.__settingsFail?'Set by your IT policy':undefined},'*'),0);
      if(message.type==='copy'&&!window.__copyHold)setTimeout(()=>window.postMessage({type:'copyResult',requestId:message.requestId,ok:!window.__copyFail},'*'),window.__copyDelay??0);
      if (message.type === 'ready') setTimeout(() => { window.postMessage(location.pathname === '/chat' ? {type:'state',state:fixtures.chat,preferences:{},chatTheme:'vscode'} : {type:'sidebarState',model:location.pathname==='/mcp-preview'?fixtures.mcpSidebar:fixtures.sidebar}, '*'); if (location.pathname === '/chat') window.postMessage({type:'pickerOptions',models:fixtures.models,currentFile:'CLogin.cpp',currentSelection:'CLogin.cpp:50-62'},'*'); }, 0);
      if(message.type==='prepareEdit')setTimeout(()=>window.postMessage({type:'editDialog',kind:message.kind,turnId:message.turnId,text:fixtures.chat.rows[0].text,files:fixtures.rewind},'*'),0);
      if(message.type==='submitEdit'||message.type==='cancelEdit')setTimeout(()=>window.postMessage({type:'editClosed'},'*'),0);
      if(message.type==='addContext')setTimeout(()=>window.postMessage({type:'attachmentStored',uploadId:message.uploadId},'*'),0);
      if(message.type==='uploadAttachment')setTimeout(()=>{
        window.postMessage({type:'state',state:fixtures.chat,attachments:[{id:message.uploadId,kind:message.imageOnly?'image':'file',name:message.name,path:'/profile/attachments/thread/'+message.name,bytes:atob(message.base64).length,thumbnail:message.imageOnly?'data:'+message.mime+';base64,'+message.base64:undefined}]},'*');
        window.postMessage({type:'attachmentStored',uploadId:message.uploadId},'*');
      },0);
      if (message.type === 'pickerOptions') setTimeout(()=>window.postMessage({type:'pickerOptions',models:fixtures.models,currentFile:'CLogin.cpp',currentSelection:'CLogin.cpp:50-62'},'*'),0);
    } });
  }, {fixtures, now:pages.designNow});
  const send = (type, payload) => page.evaluate(({type,payload}) => window.postMessage({type,...payload},'*'),{type,payload});
  for (const color of ['dark','light']) {
    await page.setViewportSize({width:1100,height:850});
    await page.goto(`${base}/chat?theme=${color}`); await page.waitForSelector('.assistant .body pre'); await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('#input').evaluate(node=>node.getBoundingClientRect().height),41);
    await page.locator('#input').fill('a line\n'.repeat(30));
    assert.ok(await page.locator('#input').evaluate(node=>node.getBoundingClientRect().height>41&&node.getBoundingClientRect().height<=window.innerHeight*.4));
    await page.locator('#input').fill('');assert.equal(await page.locator('#input').evaluate(node=>node.getBoundingClientRect().height),41);
    assert.equal(await page.locator('#moreActions').count(),0);assert.equal(await page.locator('#stepsView').count(),1);
    assert.deepEqual(await page.locator('.composer-toolbar > button:not([hidden])').evaluateAll(nodes=>nodes.slice(0,5).map(node=>node.id)),['addContext','commands','contextRing','modelEffort','stepsView']);
    for(const id of ['addContext','commands'])assert.equal(await page.locator('#'+id).evaluate(node=>node.getBoundingClientRect().height),30);
    assert.equal(await page.locator('#send').evaluate(node => node.getBoundingClientRect().width),30);
    assert.equal(await page.locator('#contextPercent').textContent(),'42 %');
    assert.match(await page.locator('#contextRing').getAttribute('title'),/42,000 \/ 100,000 tokens in context \(42 %\) · 420,000 tokens used in this chat/);
    const codeCopy=page.locator('.copy-code').first();await page.evaluate(()=>{window.__copyHold=true;});await codeCopy.click();assert.equal(await codeCopy.textContent(),'Copy');assert.equal(await codeCopy.isDisabled(),true);await page.evaluate(()=>{window.__copyHold=false;const request=window.__messages.filter(message=>message.type==='copy').at(-1);window.postMessage({type:'copyResult',requestId:request.requestId,ok:true},'*');});
    await page.waitForFunction(()=>document.querySelector('.copy-code').textContent==='Copied ✓');assert.equal(await page.locator('#copyAnnouncement').textContent(),'Copied ✓');assert.equal(await page.locator('#copyAnnouncement').getAttribute('aria-live'),'polite');await screenshot(`copy-${color}`);
    await send('state',{state:{...fixtures.chat,rows:fixtures.chat.rows.map(row=>row.kind==='assistant'?{...row,text:row.text+'\n'}:row)}});
    assert.equal(await codeCopy.textContent(),'Copied ✓');await page.waitForFunction(()=>document.querySelector('.copy-code').textContent==='Copy');
    await page.evaluate(()=>{window.__copyFail=true;window.__copyDelay=0;});await codeCopy.click();await page.waitForFunction(()=>document.querySelector('.copy-code').textContent==='Copy failed');assert.equal(await page.locator('#copyAnnouncement').textContent(),'Copy failed');await screenshot(`copy-failed-${color}`);await page.waitForFunction(()=>document.querySelector('.copy-code').textContent==='Copy');await page.evaluate(()=>{window.__copyFail=false;});
    await send('infoCard',{title:'Chat status',lines:['Read only','Medium effort']});await page.locator('.info-copy').click();await page.waitForFunction(()=>document.querySelector('.info-copy').textContent==='Copied ✓');await page.locator('.info-close').click();
    await send('state',{state:{...fixtures.chat,error:'A readable error detail'}});await page.locator('[data-copy-target=errorText]').click();await page.waitForFunction(()=>document.querySelector('[data-copy-target=errorText]').textContent==='Copied ✓');await send('state',{state:fixtures.chat});
    await page.evaluate(()=>{const target=document.createElement('input');target.id='verificationFixture';target.value='ABCD-1234';const button=document.createElement('button');button.id='verificationCopy';button.dataset.copyTarget=target.id;button.textContent='Copy';document.body.append(target,button);});await page.locator('#verificationCopy').click();await page.waitForFunction(()=>document.getElementById('verificationCopy').textContent==='Copied ✓');assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='copy'&&message.text==='ABCD-1234')));await page.evaluate(()=>{document.getElementById('verificationFixture').remove();document.getElementById('verificationCopy').remove();});
    await send('state',{state:fixtures.chat});
    assert.equal(await page.locator('.user > h2').textContent(),'You'); assert.equal(await page.locator('.assistant > h2').textContent(),'Xedoc');
    assert.match(await page.locator('.turn-steps > summary').textContent(),/Worked for 48 s.*6 steps.*1 file changed.*Show steps/);
    await page.locator('#input').evaluate(node=>node.blur());await page.mouse.move(8,8);
    await screenshot(`composer-normal-${color}`);
    // M3 uses the actual rendered controls and message paths, without invoking a backend.
    await page.locator('.row.user').hover();
    // 0.5.5: short options UNDER the message, ending at its right edge; Edit/Undo happen in the message box.
    assert.deepEqual(await page.locator('.message-actions button').allTextContents(),['Edit','Undo','Fork']);
    {const bubble=await page.locator('.row.user > .body').boundingBox(),bar=await page.locator('.row.user .message-actions').boundingBox();assert.ok(bar.y>=bubble.y+bubble.height-1,'options under the message');assert.ok(Math.abs(bar.x+bar.width-(bubble.x+bubble.width))<=1,'options end at the right edge of the message');}
    // 0.8.0: the message time on hover: right of the box, in the middle of its height, never over the text.
    {const time=page.locator('.row.user > .body > .msg-time');await page.waitForFunction(()=>getComputedStyle(document.querySelector('.row.user > .body > .msg-time')).opacity==='1');assert.match(await time.textContent(),/^(\d{2}:\d{2}|\d{1,2} [A-Z][a-z]{2}( \d{4})?)$/,'24-hour time or a date');assert.match(await time.getAttribute('title'),/^\d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}$/);
     const bubble=await page.locator('.row.user > .body').boundingBox(),box=await time.boundingBox(),row=await page.locator('.row.user').first().boundingBox();assert.ok(Math.abs((box.y+box.height/2)-(bubble.y+bubble.height/2))<=1,'vertically centred');assert.ok(Math.abs(box.x-(bubble.x+bubble.width+10))<=1.5,'outside the box, 10 px to its right');assert.ok(box.x+box.width<=row.x+row.width+0.5,'inside the free strip: never cut off');
     
     assert.equal(await page.locator('#stickyPromptText').evaluate(()=>true),true);}
    await screenshot(`message-actions-${color}`);
    await page.mouse.move(8,8);await page.waitForFunction(()=>getComputedStyle(document.querySelector('.row.user > .body > .msg-time')).opacity==='0');await page.locator('.row.user').hover();
    await page.locator('#input').fill('my own draft');
    await page.locator('[data-message-action=rewind]').click();await page.locator('#undoPanel:not([hidden])').waitFor();
    assert.equal(await page.locator('#input').inputValue(),fixtures.chat.rows[0].text,'the message is in the message box');assert.equal(await page.locator('#editTitle').textContent(),'Undo and edit message');
    assert.equal(await page.locator('.undo-file').count(),3);
    assert.match(await page.locator('#undoFiles').textContent(),/2 changes.*new file · will be removed.*can't undo · changed again later/s);assert.equal(await page.locator('.undo-file input:checked').count(),2,'undoable files are ticked by default');assert.equal(await page.locator('.undo-file input:disabled').count(),1,'a file that cannot be undone cannot be ticked');assert.equal(await page.locator('#undoCount').textContent(),'2 of 3 selected');
    assert.equal(await page.locator('.row.user.edit-target').count(),1);assert.ok(await page.locator('#messages > .edit-after').count()>0,'later messages fade');
    // Many files: the list scrolls inside the message box, the message box stays usable.
    await page.evaluate(()=>window.postMessage({type:'editDialog',kind:'rewind',files:Array.from({length:40},(_,index)=>({key:index,path:`src/module_${index}/file_${index}.c`,action:'undo',count:1,ok:true}))},'*'));await page.waitForFunction(()=>document.querySelectorAll('.undo-file').length===40);
    {const list=await page.locator('#undoFiles').evaluate(node=>({client:node.clientHeight,scroll:node.scrollHeight,overflow:getComputedStyle(node).overflowY}));assert.ok(list.client<=160&&list.scroll>list.client*3&&list.overflow==='auto','40 files scroll in a short list: '+JSON.stringify(list));
     await page.locator('.undo-file').last().scrollIntoViewIfNeeded();assert.ok(await page.locator('.undo-file').last().isVisible());const composer=await page.locator('.composer').boundingBox();assert.ok(composer.y>=0&&composer.height<page.viewportSize().height*.75,'the message box stays inside the view');assert.equal(await page.locator('#undoCount').textContent(),'40 of 40 selected');}
    await page.evaluate(files=>window.postMessage({type:'editDialog',kind:'rewind',files},'*'),fixtures.rewind);await page.waitForFunction(()=>document.querySelectorAll('.undo-file').length===3);
    await page.locator('#input').fill('Please fix the expiry check and add tests.');
    await page.locator('.undo-file input').first().uncheck();assert.equal(await page.locator('#undoCount').textContent(),'1 of 3 selected');await page.mouse.move(8,8);await screenshot(`rewind-${color}`);
    await page.locator('#send').click();await page.locator('#editBar').waitFor({state:'hidden'});
    assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='submitEdit'&&message.text==='Please fix the expiry check and add tests.'&&message.skip.includes('@0')&&!message.skip.includes('@1'))));
    assert.equal(await page.locator('#input').inputValue(),'my own draft','the own draft comes back after sending');
    await page.locator('.row.user').hover();await page.locator('[data-message-action=edit]').click();await page.locator('#editBar:not([hidden])').waitFor();assert.equal(await page.locator('#undoPanel').isVisible(),false);assert.equal(await page.locator('#editTitle').textContent(),'Editing message');await page.mouse.move(8,8);await screenshot(`edit-${color}`);
    await page.keyboard.press('Escape');await page.locator('#editBar').waitFor({state:'hidden'});assert.equal(await page.locator('#input').inputValue(),'my own draft');
    await page.locator('.row.user').hover();await page.locator('[data-message-action=fork]').click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='forkHere'&&typeof message.turnId==='string')),'Fork is one click');assert.equal(await page.locator('#editBar').isVisible(),false);
    await page.locator('#input').fill('');
    // 0.5.6 live line: only real states: Starting / Thinking / Working (+ what) / Writing / Finalizing, plus the time.
    {const turnId=fixtures.chat.rows.at(-1).turnId;const startedAt=Math.floor((await page.evaluate(()=>Date.now()))/1000)-125;
     const live=async(row,extra={})=>{await send('state',{state:{...fixtures.chat,running:true,turnId,turns:{...fixtures.chat.turns,[turnId]:{status:'inProgress',durationMs:null,startedAt}},rows:[...fixtures.chat.rows,...(row?[{id:'live',turnId,...row}]:[])],...extra}});await page.waitForTimeout(60);return (await page.locator('#working').textContent()).replace(/\s+/g,' ').trim();};
     assert.equal(await live({kind:'reasoning',title:'Reasoning',text:'',status:'running'}),'Thinking…· 2m 05s');
     assert.equal(await live({kind:'tool',title:'Command · ninja -C build',text:'',status:'running'}),'Working…· running a command· 2m 05s');
     assert.equal(await live({kind:'tool',title:'Tool · issues / search',text:'',status:'running'}),'Working…· using issues· 2m 05s');
     assert.equal(await live({kind:'tool',title:'Command · ninja',text:'',status:'running'},{agents:{a1:true,a2:true,a3:false}}),'Working…· running a command· 2m 05s');
     const pill=async id=>(await page.locator(id).textContent()).replace(/\s+/g,' ').trim();
     assert.equal(await pill('#tasksBadge'),'1task','0.8.0: the running command');assert.equal(await pill('#agentsBadge'),'2agents','0.8.0: two running agents (one done)');
     await page.locator('#tasksBadge').click();await page.locator('#chatPopup:not([hidden]) .task-item').first().waitFor();
     assert.deepEqual(await page.locator('#chatPopup .task-name').allTextContents(),['Building']);assert.equal(await page.locator('#chatPopup .task-meta').first().textContent(),'ninja');assert.match(await page.locator('#chatPopup .task-time').first().textContent(),/^\d+s$/);
     await page.locator('#chatPopup .task-item').first().click();assert.equal(await page.locator('#chatPopup').isVisible(),false,'a task click closes the list and goes to the step');
     await page.locator('#agentsBadge').click();await page.locator('#chatPopup:not([hidden]) .task-item').first().waitFor();
     assert.deepEqual(await page.locator('#chatPopup .task-name').allTextContents(),['Agent 1','Agent 2','Agent 3']);assert.equal(await page.locator('#chatPopup .task-time').last().textContent(),'done');await page.keyboard.press('Escape');
     {const steps=await page.locator('#stepsView').boundingBox(),tasks=await page.locator('#tasksBadge').boundingBox(),agents=await page.locator('#agentsBadge').boundingBox(),mode=await page.locator('#mode').boundingBox();assert.ok(steps.x+steps.width<=tasks.x&&tasks.x+tasks.width<=agents.x&&agents.x+agents.width<=mode.x,'0.8.0: the pills sit between Brief and the mode');assert.ok(tasks.x-(steps.x+steps.width)<=16,'0.8.0: right after Brief: '+(tasks.x-(steps.x+steps.width)));}
     await live({kind:'reasoning',title:'Reasoning',text:'',status:'running'},{agents:{a1:false}});assert.equal(await pill('#agentsBadge'),'0agents','done agents: grey 0 agents');assert.equal(await page.locator('#tasksBadge').isVisible(),false,'no running command: no tasks pill');
     await live({kind:'reasoning',title:'Reasoning',text:'',status:'running'});assert.equal(await page.locator('#agentsBadge').isVisible(),false,'hidden without agents');
     assert.equal(await live({kind:'tool',title:'Command · ninja',text:'',status:'ok'}),'Working…· 2m 05s','0.8.0: after a finished step: Working, not Thinking');
     assert.equal(await live({kind:'reasoning',title:'Reasoning',text:'',status:'ok'}),'Working…· 2m 05s');
     assert.equal(await page.locator('#workingTime').getAttribute('title'),'Time since this answer started');
     assert.equal(await live({kind:'assistant',title:'Assistant',text:'The',status:'running'}),'Writing…· 2m 05s');
     assert.equal(await live({kind:'assistant',title:'Assistant',text:'Done.',status:'ok'}),'Finalizing…· 2m 05s');
     await page.mouse.move(8,8);await screenshot(`working-${color}`);
     assert.equal(await page.locator('.working-dots > i').count(),3);
     await live({kind:'tool',title:'Command · pwd',text:'',status:'running'},{approvals:[{id:'a',turnId,itemId:'cmd',title:'Allow command?',detail:'pwd',canSession:false}]});assert.equal(await page.locator('#working').isVisible(),false,'hidden while Codex waits for your approval');
     await send('state',{state:{...fixtures.chat,running:true,turnId:'fresh-turn',turns:{...fixtures.chat.turns,'fresh-turn':{status:'inProgress',durationMs:null,startedAt:1}},rows:[...fixtures.chat.rows,{id:'fresh',turnId:'fresh-turn',kind:'reasoning',title:'Reasoning',text:'',status:'running'}]}});await page.waitForTimeout(60);
     assert.match((await page.locator('#working').textContent()).replace(/\s+/g,' ').trim(),/^Thinking…· \d+s$/,'an impossible start time (1970) is never shown: the time Xedoc first saw the answer is used');
     await send('state',{state:fixtures.chat});await page.waitForTimeout(60);assert.equal(await page.locator('#working').isVisible(),false,'hidden when the answer ends');}
    const interleaved={...fixtures.chat,rows:[fixtures.chat.rows[0],fixtures.chat.rows[1],fixtures.chat.rows.at(-1),...fixtures.chat.rows.slice(2,-1)]};await send('state',{state:interleaved});await page.waitForFunction(()=>document.querySelector('.changed-files')?.previousElementSibling?.classList.contains('assistant'));await send('state',{state:fixtures.chat});
    await page.mouse.move(8,8);assert.equal(await page.locator('.changed-files button').count(),1);await screenshot(`changed-files-${color}`);
    await page.locator('.changed-files button').click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='diff')));
    await page.keyboard.press('Control+f');await page.locator('#findText').fill('its expiry time');await page.waitForFunction(()=>document.getElementById('findCount').textContent==='1 of 1');assert.equal(await page.locator('.current-match').count(),2);await page.locator('#findText').fill('token');await page.waitForSelector('mark.chat-match');
    assert.ok(await page.locator('mark.chat-match').count()>=2);await screenshot(`search-${color}`);
    const first=await page.locator('#findCount').textContent();await page.locator('#findNext').click();assert.notEqual(await page.locator('#findCount').textContent(),first);await page.locator('#findText').focus();await page.keyboard.press('Shift+Enter');assert.equal(await page.locator('#findCount').textContent(),first);await page.keyboard.press('Escape');assert.equal(await page.locator('mark.chat-match').count(),0);
    await page.locator('#contextRing').click();assert.match(await page.locator('.context-detail').textContent(),/42,000/);await page.locator('[data-popup-choice=command][data-value=compact]').click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='slashCommand'&&message.command==='compact')));
    await send('state',{state:fixtures.plan});await page.waitForSelector('[data-do-plan]');assert.equal((await page.locator('#planChip').textContent()).trim(),'Plan');assert.equal(await page.locator('.changed-files').count(),0);await screenshot(`plan-${color}`);await page.locator('[data-do-plan]').click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='doPlan')));await send('state',{state:{...fixtures.plan,running:true,turnId:'turn-2'}});await page.waitForFunction(()=>!document.querySelector('[data-do-plan]'));
    await send('state',{state:fixtures.chat,policy:{allowedModes:['read-only'],exportEnabled:false,additionalAccess:false}});await page.locator('#mode').click();assert.equal(await page.locator('[data-popup-choice=mode]').count(),1);await page.keyboard.press('Escape');await page.locator('#commands').click();assert.equal(await page.locator('[data-value=export]').isDisabled(),true);await page.keyboard.press('Escape');await send('state',{state:fixtures.chat});
    const chip={id:'selected-file',kind:'mention',name:'src/auth/CLogin.cpp',path:'/workspace/src/auth/CLogin.cpp'};
    await send('state',{state:fixtures.chat,attachments:[chip]});await page.waitForSelector('.attachment-chip');
    await page.locator('#input').fill('Why does the login fail after resume?');await page.locator('#addContext').click();
    assert.equal(await page.locator('#chatPopup [data-popup-choice=add]').count(),6);
    assert.ok((await page.locator('.popup-data-note').textContent()).includes('Attached content is sent to the model like any file Codex reads.'));
    await page.locator('[data-popup-choice=add][data-value=mentionFile]').hover();
    await screenshot(`composer-add-${color}`);await page.keyboard.press('Escape');
    await page.locator('.attachment-chip button').click();assert.equal(await page.locator('.attachment-chip').count(),0);
    assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='removeAttachment'&&message.id==='selected-file')));
    await page.locator('#input').fill('/');await page.waitForSelector('#chatPopup[data-popup=commands]');
    assert.equal(await page.locator('#chatPopup [data-popup-choice=command]').count(),15);
    assert.equal(await page.locator('#chatPopup [data-value=plan]').isDisabled(),false);
    assert.equal(await page.locator('#chatPopup [data-value=export]').isDisabled(),false);
    await page.locator('[data-popup-choice=command][data-value=new]').hover();
    await screenshot(`composer-commands-${color}`);await page.keyboard.press('Escape');
    await page.locator('#input').fill('');
    for(const command of ['new','compact','review','diff','plan','init','export','cls','brief','detailed','status','mcp','help']){
      await page.locator('#input').fill('/'+command);await page.keyboard.press('Enter');
      assert.equal(await page.locator('#chatPopup').isVisible(),false);
      assert.ok(await page.evaluate(command=>window.__messages.some(message=>message.type==='slashCommand'&&message.command===command),command));
    }
    await page.locator('#commands').click();await page.locator('#commandFilter').fill('review');
    assert.equal(await page.locator('[data-popup-choice=command]').count(),1);await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
    assert.equal(await page.locator('#chatPopup').isVisible(),false);
    await page.locator('#input').fill('Explain @');
    assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='addContext'&&message.action==='mentionFile')));
    assert.equal(await page.locator('#input').inputValue(),'Explain ');
    await page.evaluate(image=>{const bytes=Uint8Array.from(atob(image),c=>c.charCodeAt(0));const data=new DataTransfer();data.items.add(new File([bytes],'pasted.png',{type:'image/png'}));document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));},fixtures.image);
    await page.waitForSelector('.attachment-chip img');assert.ok(await page.locator('.attachment-chip img').evaluate(node=>node.complete&&node.naturalWidth>0));
    assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='uploadAttachment'&&message.name==='pasted.png'&&message.imageOnly===true)));
    await page.evaluate(()=>{const data=new DataTransfer();data.items.add(new File(['dropped text'],'notes.txt',{type:'text/plain'}));document.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}));});
    await page.waitForFunction(()=>document.querySelector('.attachment-chip')?.textContent.includes('notes.txt'));
    assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='uploadAttachment'&&message.name==='notes.txt'&&message.imageOnly===false)));
    await send('state',{state:fixtures.chat,attachments:[]});await page.waitForFunction(()=>!document.querySelector('.attachment-chip'));
    await page.locator('#input').fill('');
    const custom={...fixtures.chat,settings:{...fixtures.chat.settings,sandbox:'read-only',approvalPolicy:'on-request',reviewer:'auto_review'},sandboxPolicy:{type:'readOnly',networkAccess:false}};
    await send('state',{state:custom});
    await page.waitForFunction(()=>document.getElementById('modeLabel').textContent==='Read only + AI review');
    assert.match(await page.locator('#mode').getAttribute('title'),/Reviewer: AI review/);
    await page.locator('#mode').click();
    assert.equal(await page.locator('#chatPopup [data-popup-choice=mode]').count(),4);
    assert.equal(await page.locator('#chatPopup [aria-checked=true]').count(),0);
    await page.locator('#chatPopup [data-value=read-only]').click();
    assert.ok(await page.evaluate(()=>window.__messages.some(item=>item.type==='selectMode'&&item.mode==='read-only')));
    await send('state',{state:{...custom,settings:{...custom.settings,reviewer:'user'}}});
    await page.waitForFunction(()=>document.getElementById('modeLabel').textContent==='Read only');
    await send('state',{state:fixtures.chat});
    await page.locator('#input').fill('draft survives streaming');
    await send('state',{state:{...fixtures.chat,rows:[...fixtures.chat.rows,{id:'stream',kind:'assistant',title:'Assistant',text:'streaming',status:'running'}]}});
    assert.equal(await page.locator('#input').inputValue(),'draft survives streaming');
    await send('state',{state:fixtures.chat,preferences:{stepsView:'brief'}});await page.locator('#input').fill('');
    for (const [anchor, kind] of [['modelEffort','model'],['mode','mode'],['stepsView','steps'],['addContext','add'],['commands','commands']]) {
      await page.locator('#'+anchor).click();
      assert.equal(await page.locator('#chatPopup').getAttribute('data-popup'),kind);
      assert.equal(await page.locator('#chatPopup').getAttribute('role'),'menu');
      assert.equal(await page.locator('#'+anchor).getAttribute('aria-expanded'),'true');
      const popup=await page.locator('#chatPopup').boundingBox(); const button=await page.locator('#'+anchor).boundingBox();
      assert.ok(popup.y+popup.height <= button.y, JSON.stringify({popup,button}));
      await screenshot(kind==='steps'?`steps-${color}`:`popup-${kind}-${color}`);
      await page.keyboard.press('Escape'); assert.equal(await page.locator('#chatPopup').isVisible(),false);
      assert.equal(await page.evaluate(()=>document.activeElement.id),anchor);
      await page.locator('#'+anchor).click(); await page.mouse.click(8,8); assert.equal(await page.locator('#chatPopup').isVisible(),false);
    }
    await page.locator('#stepsView').click();await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
    assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='selectStepsView'&&message.view==='detailed')));assert.equal(await page.locator('#chatPopup').isVisible(),false);
    await send('state',{state:fixtures.chat,preferences:{stepsView:'detailed'}});await page.waitForFunction(()=>document.getElementById('stepsLabel').textContent==='Detailed');
    await send('state',{state:fixtures.chat,preferences:{stepsView:'brief'}});await page.waitForFunction(()=>document.getElementById('stepsLabel').textContent==='Brief');
    await page.locator('#modelEffort').click(); await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    assert.ok(await page.evaluate(()=>window.__messages.some(item=>item.type==='selectModel'&&item.model==='gpt-6.2-astra')));
    assert.equal(await page.locator('#chatPopup').isVisible(),false);
    await page.locator('#modelEffort').click(); await page.locator('#mode').click(); assert.equal(await page.locator('#chatPopup').getAttribute('data-popup'),'mode');
    await page.keyboard.press('Home'); await page.keyboard.press('Enter'); assert.equal(await page.locator('#chatPopup').isVisible(),false);
    assert.ok(await page.evaluate(()=>window.__messages.some(item=>item.type==='selectMode'&&item.mode==='read-only')));
    await page.locator('#modelEffort').focus(); await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator('[data-popup-choice=effort]').count(),4);
    await page.keyboard.press('End'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter');
    assert.ok(await page.evaluate(()=>window.__messages.some(item=>item.type==='selectEffort'&&item.effort==='high')));
    assert.equal(await page.locator('#chatPopup').isVisible(),false);
    await page.locator('#input').press('Shift+Tab'); assert.ok(await page.evaluate(()=>window.__messages.some(item=>item.type==='cycleMode')));
    await page.locator('#commands').click(); await page.keyboard.press('Control+l'); assert.equal(await page.locator('#chatPopup').isVisible(),false);
    await send('state',{state:{...fixtures.chat,settings:{...fixtures.chat.settings,model:'gpt-6.2-astra',effort:'xhigh',effortFromModelDefault:true}}});
    await page.waitForFunction(()=>document.getElementById('modelEffortLabel').textContent.includes('Xhigh (model default)'));
    await page.locator('#modelEffort').click(); assert.equal(await page.locator('[data-popup-choice=effort]').count(),2); await page.keyboard.press('Escape');
    await send('state',{state:fixtures.failed,preferences:{stepsView:'brief'}});
    await page.waitForFunction(()=>document.querySelector('.failed-count')?.textContent.includes('1 failed'));
    assert.match(await page.locator('.turn-steps > summary').textContent(),/Worked for 8 s.*2 steps.*1 failed/);
    assert.equal(await page.locator('.row[data-status=failed] pre').isVisible(),false);
    await screenshot(`failed-brief-${color}`);
    await send('state',{state:fixtures.failed,preferences:{stepsView:'detailed'}});
    await page.waitForSelector('details.row[data-status=failed]');
    const failed=page.locator('details.row[data-status=failed]');
    assert.match((await failed.locator('summary').textContent()).trim(),/^Command\b[\s\S]*failed$/);assert.ok(await failed.locator('summary').evaluate(node=>node.getBoundingClientRect().height<34),'the folded failed step is one line');
    assert.equal(await failed.locator('pre').isVisible(),false); await failed.locator('summary').click();
    assert.ok((await failed.locator('pre').textContent()).includes('Permission denied'));
    assert.equal(await failed.locator('pre').evaluate(node=>getComputedStyle(node).color),await page.locator('body').evaluate(node=>getComputedStyle(node).color));
    await screenshot(`failed-detailed-${color}`);
    await page.setViewportSize({width:1200,height:1050});await page.goto(`${base}/account?theme=${color}`);await page.evaluate(()=>document.fonts.ready);
    assert.equal(await page.locator('.account-card').count(),7,'six cards and the Voice card');assert.equal(await page.locator('nav,.account-nav,#section-advanced,[data-action=help],[data-action=sounds]').count(),0);assert.equal(await page.title(),'Xedoc Settings');assert.equal(await page.locator('.account-cards').evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length),2);
    assert.equal(await page.locator('input[type=checkbox]:disabled').count(),0);assert.equal(await page.locator('progress,meter').count(),0);assert.equal(await page.locator('#maxSubAgents option').count(),13);assert.equal(await page.locator('#maxSubAgents').inputValue(),'3');await screenshot(`settings-wide-${color}`);
    for(const value of ['6','Codex default']){await page.selectOption('#maxSubAgents',value);assert.ok(await page.evaluate(value=>window.__messages.some(item=>item.type==='setMaxSubAgents'&&String(item.value)===value),value));}
    await page.locator('[data-action=testSound]').first().click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='testSound')));
    await page.selectOption('#pref-defaultModel','gpt-6.2-astra');await page.selectOption('#pref-defaultReasoningEffort','high');await page.selectOption('#pref-defaultMode','write');await page.selectOption('#pref-stepsView','detailed');await page.locator('#pref-autoTitle').uncheck();
    for(const key of ['defaultModel','defaultReasoningEffort','defaultMode','stepsView','autoTitle'])assert.ok(await page.evaluate(key=>window.__messages.some(message=>message.type==='setPreference'&&message.key===key),key));
    await page.locator('#pref-sound-volume').fill('-1');await page.locator('#pref-sound-volume').press('Tab');assert.equal(await page.locator('#pref-sound-volume').getAttribute('aria-invalid'),'true');await page.locator('#pref-sound-volume').fill('60');await page.locator('#pref-sound-volume').press('Tab');
    await page.locator('#settingsWarning').selectOption('week');await page.locator('#settingsWarningTokens').fill('50000');await page.locator('#settingsWarningTokens').press('Tab');assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.key==='usage.warningLimit'&&message.value?.tokens===50000)));
    assert.equal(await page.locator('[data-copy-target=programPath],[data-copy-target=homePath],[data-setting=chatTheme],[data-pattern],[data-action=chooseSound]').count(),0);
    const settingsHtml=await page.locator('#settingsRoot').evaluate(node=>node.outerHTML);await page.evaluate(()=>{window.__settingsHold=true;});await page.locator('#pref-codexPath').fill('/unsaved/codex');await page.locator('#pref-codexPath').evaluate(node=>node.setSelectionRange(3,5));const settingsScroll=await page.evaluate(()=>window.scrollY);await send('settingsContent',{html:settingsHtml});assert.equal(await page.locator('#pref-codexPath').inputValue(),'/unsaved/codex');assert.ok(await page.locator('#pref-codexPath').evaluate(node=>node===document.activeElement));assert.equal(await page.locator('#pref-codexPath').evaluate(node=>node.selectionStart),3);assert.equal(await page.evaluate(()=>window.scrollY),settingsScroll);
    await page.evaluate(()=>{window.__settingsHold=false;window.__settingsFail=true;});await page.selectOption('#pref-defaultModel','gpt-6.2-sol');await page.waitForFunction(()=>document.getElementById('pref-defaultModel').getAttribute('aria-invalid')==='true');assert.match(await page.locator('#settingsFeedback').textContent(),/IT policy/);await page.evaluate(()=>{window.__settingsFail=false;});
    await page.setViewportSize({width:480,height:1050});await page.goto(`${base}/account?theme=${color}`);assert.equal(await page.locator('.account-cards').evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length),1);assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));await screenshot(`settings-narrow-${color}`);
    await page.emulateMedia({forcedColors:'active'});await page.locator('#pref-autoTitle').focus();assert.equal(await page.locator('#pref-autoTitle').evaluate(node=>getComputedStyle(node).outlineWidth),'2px');await page.emulateMedia({forcedColors:'none'});
    await page.setViewportSize({width:330,height:1060}); await page.goto(`${base}/sidebar?theme=${color}`); await page.waitForSelector('[data-chat-id]'); await page.evaluate(() => document.fonts.ready);
    const filter = await page.locator('.filter-row').evaluate(node => ({height:node.getBoundingClientRect().height,width:node.clientWidth,scroll:node.scrollWidth,items:[...node.children].filter(child=>child.tagName==='BUTTON'||child.tagName==='LABEL').map(child=>({top:child.getBoundingClientRect().top,height:child.getBoundingClientRect().height}))}));
    assert.equal(filter.height,26); assert.ok(filter.scroll<=filter.width, JSON.stringify(filter)); assert.ok(filter.items.every(item=>item.height===26 && item.top===filter.items[0].top));
    assert.equal(await page.locator('[data-folder=this]').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#section-mcp').count(),0);
    assert.equal(await page.locator('[data-collapse^="pinned:"]').count(),0);
    await screenshot(`sidebar-${color}`);
    const fullRequest='Please add short chat titles and clear clipboard feedback for every copy action.\nKeep this full request in the sidebar tooltip.';
    await send('sidebarState',{model:{...fixtures.sidebar,chats:fixtures.sidebar.chats.map(chat=>({...chat,title:chat.id==='chat-1'?'Please add short chat titles and clear…':chat.id==='chat-2'?'Improve chat title feedback':chat.title,firstMessage:['chat-1','chat-2'].includes(chat.id)?fullRequest:undefined}))}});
    await page.waitForFunction(()=>document.querySelector('[data-chat-id=chat-1]')?.getAttribute('title').includes('Keep this full request'));assert.match(await page.locator('[data-chat-id=chat-1] .chat-name').textContent(),/…$/);await screenshot(`titles-sidebar-${color}`);await send('sidebarState',{model:fixtures.sidebar});
    // 0.8.0: the highlight follows the chat tab that becomes active; a multi-selection stays.
    {const selected=()=>page.evaluate(()=>[...document.querySelectorAll('.chat-row.selected')].map(node=>node.dataset.chatId));
     await send('sidebarState',{model:{...fixtures.sidebar,activeId:'chat-1'}});await page.locator('[data-chat-id=chat-2]').click();assert.deepEqual(await selected(),['chat-2']);
     await send('sidebarState',{model:{...fixtures.sidebar,activeId:'chat-3'}});await page.waitForTimeout(60);assert.deepEqual(await selected(),['chat-3'],'the highlight follows the active tab');await page.locator('[data-chat-id=chat-1]').click({modifiers:['Control']});assert.deepEqual((await selected()).sort(),['chat-1','chat-3'],'Ctrl+click after the highlight followed a tab adds to it');await page.keyboard.press('Escape');
     await page.locator('[data-chat-id=chat-1]').click();await page.locator('[data-chat-id=chat-2]').click({modifiers:['Control']});
     await send('sidebarState',{model:{...fixtures.sidebar,activeId:'chat-4'}});await page.waitForTimeout(60);assert.deepEqual((await selected()).sort(),['chat-1','chat-2'],'a multi-selection stays');
     await page.keyboard.press('Escape');await send('sidebarState',{model:fixtures.sidebar});}

    for (const allFolders of [false,true]) {
      const scope = allFolders ? 'all' : 'this';
      const model = {...fixtures.sidebar,allFolders};
      await send('sidebarState',{model});
      await page.waitForFunction(scope=>document.querySelector(`[data-folder=${scope}]`)?.getAttribute('aria-pressed')==='true',scope);
      assert.equal(await page.locator('[data-collapse^="pinned:"]').count(),0);
      await screenshot(`sidebar-${scope}-empty-${color}`);
      await send('sidebarState',{model:{...model,chats:model.chats.map((chat,index)=>({...chat,pinned:index===0}))}});
      const pinned = page.locator('[data-collapse^="pinned:"]'); await pinned.waitFor();
      assert.equal(await pinned.locator('.count-badge').textContent(),'1');
      assert.equal(JSON.parse(await pinned.locator('..').getAttribute('data-vscode-context')).webviewSection,'xedoc.builtin');
      await screenshot(`sidebar-${scope}-pinned-${color}`);
      await send('sidebarState',{model}); await pinned.waitFor({state:'detached'});
    }
    await send('sidebarState',{model:{...fixtures.sidebar,error:{message:'Could not refresh chats',actions:[{label:'Dismiss',command:'xedoc.dismissSidebarError'}]}}});await page.locator('.sidebar-error [data-copy-text]').click();await page.waitForFunction(()=>document.querySelector('.sidebar-error [data-copy-text]').textContent==='Copied ✓');assert.equal(await page.locator('#copyAnnouncement').evaluate(node=>getComputedStyle(node).position),'absolute');
    await send('sidebarState',{model:fixtures.sidebar});
    await page.waitForFunction(()=>document.querySelector('[data-folder=this]')?.getAttribute('aria-pressed')==='true');
    await page.locator('[data-search]').click(); await page.locator('#chatSearch').fill('API'); assert.equal(await page.locator('[data-chat-id]').count(),4);
    await page.locator('#chatSearch').fill('');
    await page.locator('[data-chat-id="chat-1"]').click(); await page.locator('[data-chat-id="chat-2"]').click({modifiers:['Control']});
    assert.ok(await page.evaluate(() => window.__messages.some(item => item.type === 'selection' && item.ids.length === 2)));
    await page.locator('[data-chat-id="chat-1"]').focus(); await page.keyboard.press('ArrowDown'); assert.equal(await page.evaluate(()=>document.activeElement.dataset.chatId),'chat-2');
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await page.locator('[data-chat-id="chat-1"]').dispatchEvent('dragstart', {dataTransfer:transfer});
    await page.locator('[data-drop-section="misc"]').dispatchEvent('drop', {dataTransfer:transfer});
    assert.ok(await page.evaluate(()=>window.__messages.some(item=>item.type==='move'&&item.sectionId==='misc'&&item.ids.includes('chat-1'))));
    const ctx=JSON.parse(await page.locator('[data-chat-id="chat-1"]').getAttribute('data-vscode-context')); assert.equal(ctx.webviewSection,'xedoc.thread');
    await page.locator('[data-folder=all]').click(); assert.ok(await page.evaluate(()=>window.__messages.some(item=>item.type==='folders'&&item.all===true)));
    await page.selectOption('#statusFilter','waiting'); assert.equal(await page.locator('[data-chat-id]').count(),1);
    await page.selectOption('#statusFilter','all'); await page.locator('[data-active]').click(); assert.equal(await page.locator('[data-chat-id]').count(),1);
    await page.locator('[data-active]').click();
    await page.setViewportSize({width:240,height:900});
    assert.equal(await page.locator('.new-group .filter-label').isVisible(),false);
    assert.ok(await page.locator('.filter-row').evaluate(node=>node.scrollWidth<=node.clientWidth));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await screenshot(`sidebar-narrow-${color}`);
    await page.setViewportSize({width:480,height:900}); await page.goto(`${base}/account?theme=${color}`);
    assert.equal(await page.locator('.account-cards').evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await page.goto(`${base}/account?theme=${color}&error=1`);await page.locator('[data-copy-target=accountError]').click();await page.waitForFunction(()=>document.querySelector('[data-copy-target=accountError]').textContent==='Copied ✓');
    await page.goto(`${base}/account?theme=${color}&long=1`);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await page.setViewportSize({width:330,height:330}); await page.goto(`${base}/mcp-sidebar?theme=${color}`); await page.waitForSelector('.mcp-row');
    assert.equal(await page.locator('.mcp-actions,[data-command=mcpPage],[data-command=mcpReload]').count(),0);
    assert.equal(await page.locator('.mcp-row').count(),5); assert.equal(await page.locator('.account-section').count(),0);
    await screenshot(`mcp-${color}`);
    await page.setViewportSize({width:330,height:1000}); await page.goto(`${base}/sidebar-stack?theme=${color}`);
    await page.frameLocator('iframe[title=Chats]').locator('[data-chat-id]').first().waitFor();
    await page.frameLocator('iframe[title="MCP servers"]').locator('.mcp-row').first().waitFor();
    await screenshot(`sidebar-two-views-${color}`);
    await page.setViewportSize({width:340,height:730});await page.goto(`${base}/mcp-preview?theme=${color}`);await page.locator('.mcp-entry').first().waitFor();assert.equal(await page.locator('.mcp-status[title="OK: Codex starts it when a chat needs it"]').count(),5);assert.equal(await page.locator('[data-mcp-test]').count(),5);
    await page.locator('[data-mcp-test]').first().click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='mcpTest'&&message.id.includes('docs'))));assert.equal(await page.locator('[data-mcp-test-all]').count(),0);
    await screenshot(`mcp-view-${color}`);
    const checked=fixtures.mcp.map((server,index)=>({...server,...(index===0?{test:{state:'ok',tools:20}}:index===1?{status:'connected'}:index===2?{error:'Connection refused (browser fixture)'}:index===4?{status:'starting'}:{})}));
    await page.setViewportSize({width:950,height:1080});await page.goto(`${base}/mcp-page?theme=${color}`);assert.equal(await page.locator('[data-mcp-action=signIn]').count(),0);assert.equal(await page.locator('[data-mcp-action=test]').count(),5);assert.ok((await page.locator('.description').first().textContent()).includes('without a model call'));assert.equal(/\d+ configured/.test(await page.locator('.description').first().textContent()),false);
    await page.locator('[data-mcp-action=test]').first().click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.action==='test'&&message.server.includes('docs'))));await page.locator('[data-mcp-action=testAll]').click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.action==='testAll')));
    const checkedHtml=pages.mcpContent(checked);await send('mcpContent',{html:checkedHtml});await page.locator('.mcp-tested,.server-tools[title^="Tools found by the test"]').first().waitFor();await page.locator('.mcp-error-copy').click();await page.waitForFunction(()=>document.querySelector('.mcp-error-copy').textContent==='Copied ✓');await send('mcpContent',{html:checkedHtml});assert.equal(await page.locator('.mcp-error-copy').textContent(),'Copied ✓');
    await page.locator('.mcp-server').first().locator('[data-mcp-action=toggle]').first().click();await send('mcpContent',{html:checkedHtml});assert.equal(await page.locator('.mcp-server').first().locator('[data-mcp-action=toggle]').first().getAttribute('aria-expanded'),'true');await page.locator('.mcp-server').first().locator('[data-mcp-action=toggle]').first().click();await screenshot(`mcp-page-${color}`);
    await page.goto(`${base}/account?theme=${color}&mcp=1`);await page.locator('#section-mcp').waitFor();assert.equal(await page.locator('#section-mcp [data-action=signInMcp]').count(),0);assert.equal(await page.locator('#section-mcp [data-action=testMcp]').count(),5);assert.equal(await page.locator('#section-mcp').getByText('OK',{exact:true}).count(),5);await page.locator('[data-action=testAllMcp]').click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='testAllMcp')));await page.locator('[data-action=testMcp]').first().click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='testMcp')));await screenshot(`mcp-settings-${color}`,page.locator('#section-mcp'));
    await page.setViewportSize({width:1200,height:950});await page.goto(`${base}/usage?theme=${color}`);await page.waitForSelector('.period-cards');
    assert.equal(await page.locator('.period-cards .usage-period').count(),3);assert.equal(await page.locator('.usage-breakdown dt').filter({hasText:'Titles (included)'}).count(),3);assert.equal(await page.locator('#usageChat option[value="xedoc:titles"]').count(),0);assert.equal(await page.locator('#usageWarning').inputValue(),'off');assert.equal(await page.locator('progress,meter,[role=progressbar]').count(),0);await screenshot(`usage-${color}`);
    await page.selectOption('#usageChat','chat-design');assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='usageFilter'&&message.value.threadId==='chat-design')));
    await page.selectOption('#usageWarning','week');await page.locator('#warningTokens').fill('200000');await page.locator('[data-action=saveWarning]').focus();const previousUsage=await page.locator('#usageRoot').innerHTML();await send('usageContent',{html:previousUsage});assert.equal(await page.locator('#usageWarning').inputValue(),'week');assert.equal(await page.locator('#warningTokens').inputValue(),'200000');await page.locator('[data-action=saveWarning]').click();assert.ok(await page.evaluate(()=>window.__messages.some(message=>message.type==='saveWarning'&&message.value.period==='week'&&message.value.tokens===200000)));
    for(const signedIn of [true,false]){await page.setViewportSize({width:1100,height:900});await page.goto(`${base}/chat?theme=${color}`);await send('state',{state:{...fixtures.chat,rows:[],requiresApiKey:!signedIn},preferences:{emptyTipIndex:1}});await page.locator('.empty-e').waitFor();assert.equal(await page.locator('#chatKeyPrompt').isVisible(),!signedIn);assert.equal(await page.locator('#emptyReady').isVisible(),signedIn);assert.equal(await page.locator('.empty-wordmark').count(),0);}
  }
  assert.deepEqual(errors,[]);
  if (!noScreenshots) await writeFile(`${directory}/README.md`, `# Xedoc ${packageVersion} browser screenshots\n\nGenerated by npm run test:ui${regressionScreenshots?' -- --regression-screenshots':mcpScreenshots?' -- --mcp-screenshots':m3Screenshots?' -- --m3-screenshots':composerScreenshots?' -- --composer-screenshots':accountScreenshot?' -- --account-screenshot':sidebarScreenshots?' -- --sidebar-screenshots':''} from the actual HTML/CSS/JavaScript and synthetic data. M3 shows message hover actions, rewind confirmation with per-file skips, changed files, in-chat search, Usage and a completed Plan with Do it, restored Brief/Detailed popup, acknowledged copy success/failure and short sidebar names with full hover text. Composer v3 and Settings wide/narrow layouts and inline editing, policy errors, live-update focus/drafts, high-contrast and existing sidebar interactions are also checked. Dark and light use VS Code theme variables and local codicons. Attachment uploads are deterministic local browser fixtures. MCP checks cover transport-gated Sign in, ready/running/errors, Test/Test all actions and copy/expanded state across refresh. All existing popup/sidebar/account browser interaction checks also run; no key or model request is used. Part 6d previews cover the responsive six-card Settings grid, shared Usage/MCP pages, centered logo/key card and shared chat column and rounded switches; Help and Sounds pages are removed. Native VS Code restart notifications and confirmation still need manual acceptance. Previous sidebar reference images remain in ../screenshots_0.3.2/.\n\n`+imageNames.map(name=>`- [${name}](${name}.png)`).join('\n')+'\n');
  console.log(`PASS Chromium ${packageVersion}: all interaction checks; composer v3 sizing/growth, menu keyboard/close/filter, commands, chips, paste/drop payloads; mode/context and Account/sidebar regressions. ${imageNames.length} PNG(s) saved. Zero model calls.`);
} finally { await browser.close(); server.closeAllConnections(); await new Promise(done=>server.close(done)); }

if(!noScreenshots){const {runProcess}=await import('./reference-build.mjs');await runProcess(process.execPath,['scripts/pages-preview.mjs']);}
