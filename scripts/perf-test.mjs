/** 0.6.0: permanent speed limits of the chat page (production webview, design server). The main checks count work
 *  (what changes on the page per update), so they do not depend on the speed of the PC; the time limits are generous. */
import {resolve} from 'node:path';import {readFile,writeFile} from 'node:fs/promises';import assert from 'node:assert/strict';
import {createDesignServer,initializeDesignPage} from './design-server.mjs';import {waitForTestMemory,testBrowserArgs} from './test-memory.mjs';
process.env.PLAYWRIGHT_BROWSERS_PATH??=resolve('.test-build/playwright');const {chromium}=await import('playwright');
const version=JSON.parse(await readFile('package.json','utf8')).version;
const LIMITS={updateMedianMs:30,updateMutations:12,longAnswerRenders:3};
const host=await createDesignServer();const base=host.fixtures.full;const report={version,limits:LIMITS,cases:[]};
/** A long chat: the fixture answer repeated, with tool output, code blocks and a changed file per answer. */
function bigChat(turns){
  const rows=[],turnMap={},changed={};
  for(let t=0;t<turns;t++){const turnId=`turn-${t}`;
    for(const row of base.rows){const copy=structuredClone(row);copy.id=`${row.id}-${t}`;copy.turnId=turnId;if(copy.kind==='tool')copy.text=(copy.text??'')+'\n'+'output line '.repeat(8).concat('\n').repeat(40);if(copy.kind==='assistant')copy.text=copy.text+'\n\n'+'Some explanation text with **bold** and `code`. '.repeat(6)+'\n\n```cpp\n'+'int x = compute(a, b); // comment\n'.repeat(30)+'```\n';rows.push(copy);}
    turnMap[turnId]={status:'completed',durationMs:4000};changed[turnId]=[{path:`src/file_${t}.cpp`,added:3,removed:1}];}
  return {...base,id:'perf',rows,turns:turnMap,changedFiles:changed,running:false,turnId:undefined};
}
await waitForTestMemory();const browser=await chromium.launch({headless:true,args:testBrowserArgs});
try{
  const context=await browser.newContext({viewport:{width:1100,height:850}});const page=await context.newPage();await initializeDesignPage(page,host.fixtures,host.design.designNow);
  await page.goto(`${host.base}/chat?scene=answer`);await page.waitForFunction(()=>window.__renderReady===true);
  // 1. Streaming in a long chat (100 answers): only the streaming answer changes, and an update stays fast.
  const stream=await page.evaluate(async state=>{
    window.dispatchEvent(new MessageEvent('message',{data:{type:'state',state,preferences:{},chatTheme:'vscode'}}));await new Promise(r=>requestAnimationFrame(()=>r()));
    const last=state.rows.filter(r=>r.kind==='assistant').at(-1);const running={...state,running:true,turnId:last.turnId,turns:{...state.turns,[last.turnId]:{status:'inProgress'}}};
    const messages=document.getElementById('messages');let records=[];const observer=new MutationObserver(list=>records.push(...list));
    const times=[],counts=[],outside=[];let text=last.text;
    for(let i=0;i<30;i++){text+=' streamed words number '+i+' more text here.';const rows=running.rows.map(r=>r.id===last.id?{...r,text,status:'running'}:r);
      // The first update switches the answer to "running"; the counted updates are the ones after it.
      if(i===1)observer.observe(messages,{subtree:true,childList:true,attributes:true,characterData:true});records=[];
      const t0=performance.now();window.dispatchEvent(new MessageEvent('message',{data:{type:'state',state:{...running,rows},preferences:{},chatTheme:'vscode'}}));void document.body.offsetHeight;const spent=performance.now()-t0;
      await new Promise(r=>requestAnimationFrame(()=>r()));if(i===0)continue;
      records.push(...observer.takeRecords());times.push(spent);counts.push(records.length);
      const answer=messages.querySelector(`[data-row-id="${CSS.escape(last.id)}"]`);
      for(const record of records){const target=record.target instanceof Element?record.target:record.target.parentElement;if(target&&target!==messages&&!answer?.contains(target)&&!target.closest('.turn-steps[data-turn-id="'+last.turnId+'"]'))outside.push((target.className||target.tagName)+':'+record.type+(record.attributeName?':'+record.attributeName:''));}}
    observer.disconnect();const sorted=[...times].sort((a,b)=>a-b);return {medianMs:sorted[Math.floor(sorted.length/2)],maxMutations:Math.max(...counts),medianMutations:[...counts].sort((a,b)=>a-b)[Math.floor(counts.length/2)],outside:[...new Set(outside)].slice(0,10),nodes:messages.querySelectorAll('*').length};
  },bigChat(100));
  report.cases.push({name:'stream in a chat with 100 answers',...stream});console.log('PERF stream 100 answers: '+JSON.stringify(stream));
  assert.deepEqual(stream.outside,[],'P2: a streaming update changes only the streaming answer (and its steps), nothing else in the chat');
  assert.ok(stream.medianMutations<=LIMITS.updateMutations,`P2: page changes per streaming update ${stream.medianMutations} > ${LIMITS.updateMutations}`);
  assert.ok(stream.medianMs<=LIMITS.updateMedianMs,`P2: median update ${stream.medianMs.toFixed(1)} ms > ${LIMITS.updateMedianMs} ms (0.5.5 needed about 41 ms)`);
  // 2. A very long answer that streams fast: converted at most a few times, and the final words always appear.
  const long=await page.evaluate(async state=>{
    const last=state.rows.filter(r=>r.kind==='assistant').at(-1);const running={...state,running:true,turnId:last.turnId,turns:{...state.turns,[last.turnId]:{status:'inProgress'}}};
    let text=last.text+'\n\n'+'A long paragraph with **bold** words and `code` in it. '.repeat(300);const send=(value,status)=>window.dispatchEvent(new MessageEvent('message',{data:{type:'state',state:{...running,...(status==='ok'?{running:false,turns:{...state.turns}}:{}),rows:running.rows.map(r=>r.id===last.id?{...r,text:value,status}:r)},preferences:{},chatTheme:'vscode'}}));
    send(text,'running');await new Promise(r=>setTimeout(r,250));
    const answer=document.querySelector(`[data-row-id="${CSS.escape(last.id)}"]`);const body=answer.querySelector('.markdown, .body')??answer;let renders=0;const observer=new MutationObserver(list=>{for(const record of list)if(record.type==='childList'&&record.target===body)renders++;});observer.observe(body,{childList:true});
    for(let i=0;i<20;i++){text+=' fast word '+i;send(text,'running');}
    await new Promise(r=>setTimeout(r,20));const during=renders;await new Promise(r=>setTimeout(r,300));
    const streamed=body.textContent.includes('fast word 19');send(text+' the end.','ok');await new Promise(r=>requestAnimationFrame(()=>r()));observer.disconnect();
    return {length:text.length,rendersDuringBurst:during,rendersAfterWait:renders,lastWordsShown:streamed,finalShown:body.textContent.includes('the end.')};
  },bigChat(3));
  report.cases.push({name:'fast stream of a very long answer',...long});console.log('PERF long answer: '+JSON.stringify(long));
  assert.ok(long.length>8000,'the answer is long enough for the P3 limit');
  assert.ok(long.rendersDuringBurst<=LIMITS.longAnswerRenders,`P3: 20 fast updates of a long answer were converted ${long.rendersDuringBurst} times`);
  assert.ok(long.lastWordsShown,'P3: the last streamed words appear after the short wait');assert.ok(long.finalShown,'P3: the final answer appears at once');
  await context.close();
}finally{await browser.close();await host.close?.();await writeFile('.test-build/perf-test.json',JSON.stringify(report,null,2)+'\n');}
console.log('Performance limits: all passed');
