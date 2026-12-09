import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { ChatService } from '../src/chat/service';
import { MODES, inferMode, modeSettings, describeMode, restoredMode, safeMode } from '../src/chat/modes';
import { newChatSettings } from '../src/chat/settings';
import type { ChatSettings } from '../src/chat/state';
import { popupContent } from '../src/ui/chatPopups';

test('all four modes survive thread creation and send their sandbox, policy and reviewer on turns', async () => {
  for (const mode of MODES) {
    const service = new ChatService(new AppServerClient({ executable: process.execPath, args: [resolve('tests/fake-server.mjs'), 'workflow'] }), () => ({ model: '', effort: '', sandbox: mode.sandbox, approvalPolicy: mode.approvalPolicy, reviewer: mode.reviewer }));
    try {
      const state = await service.newChat('/workspace');
      assert.equal(inferMode(state.settings.sandbox, state.settings.approvalPolicy, state.settings.reviewer), mode.id);
      await service.send(state.id, `mode:${mode.id}`);
      if (mode.id === 'auto') assert.ok(state.rows.some(row => row.title.startsWith('Auto-approved:') && row.status === 'ok'));
    } finally { service.dispose(); }
  }
});

const readOnly: ChatSettings = {model:'fake-model',effort:'low',...modeSettings('read-only')};
function fakeModes(defaults:()=>ChatSettings, scenario='workflow'): ChatService {
  return new ChatService(new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),scenario]}),defaults);
}
test('Auto followed by a new Read only chat resets the complete preset despite poisoned remembered fields and a sticky reviewer', async () => {
  const service=fakeModes(()=>newChatSettings(readOnly,'read-only'),'workflow-reviewer-leak');
  const calls: {method:string;params:unknown}[]=[]; const request=service.client.request.bind(service.client);
  service.client.request=(method,params,response)=>{calls.push({method,params});return request(method,params,response);};
  try {
    const previous=await service.newChat('/one','auto'); await service.send(previous.id,'mode:auto');
    const next=await service.newChat('/two','read-only');
    assert.deepEqual(restoredMode(next.settings),modeSettings('read-only'));
    assert.deepEqual(next.sandboxPolicy,{type:'readOnly',networkAccess:false});
    await service.send(next.id,'mode:read-only');
    const start=calls.filter(call=>call.method==='thread/start').at(-1)!.params as {sandbox:string;approvalPolicy:string;approvalsReviewer:string;config:Record<string,unknown>};
    assert.equal(start.sandbox,'read-only'); assert.equal(start.approvalPolicy,'on-request'); assert.equal(start.approvalsReviewer,'user');
    assert.equal(start.config.sandbox_mode,'read-only'); assert.equal(start.config.approval_policy,'on-request'); assert.equal(start.config.approvals_reviewer,'user');
    const repaired=newChatSettings({...readOnly,reviewer:'auto_review'},'read-only');
    assert.deepEqual(restoredMode(repaired),modeSettings('read-only'));
  } finally {service.dispose();}
});
test('mode changes are atomic and resume retains this chat\'s last preset instead of the last-used/default chat mode', async () => {
  let defaults={...readOnly}; const service=fakeModes(()=>defaults);
  try {
    const own=await service.newChat('/own','auto');
    assert.throws(()=>service.updateSettings(own.id,{sandbox:'read-only'} as never),/complete mode preset/);
    assert.deepEqual(restoredMode(own.settings),modeSettings('auto'));
    for (const mode of MODES) { service.setMode(own.id,mode.id); assert.deepEqual(restoredMode(own.settings),modeSettings(mode.id)); await service.send(own.id,`mode:${mode.id}`); }
    service.setMode(own.id,'write'); await service.send(own.id,'mode:write');
    await service.newChat('/other','read-only'); defaults={...readOnly,...modeSettings('auto')};
    service.chats.delete(own.id);
    const resumed=await service.open(own.id);
    assert.deepEqual(restoredMode(resumed.settings),modeSettings('write'));
    await service.send(resumed.id,'mode:write');
  } finally {service.dispose();}
});
test('0.5.7: an external mix (read-only + AI review) is shown as the safe mode "Read only" and the next message sends that complete mode', async () => {
  const service=fakeModes(()=>({...readOnly,...modeSettings('auto')}),'workflow-custom-mode');
  try {
    const external=await service.open('external');
    assert.equal(describeMode(external.settings).label,'Read only','never "Read only + AI review"');
    assert.deepEqual(restoredMode(external.settings),modeSettings('read-only'));assert.equal(external.settings.reviewer,'user','the reviewer of the safe mode, not the leaked AI review');
    const html=popupContent('mode',{state:external,models:[],stepsView:'brief'});
    assert.ok(!/\+ AI review/.test(html));assert.equal((html.match(/data-popup-choice="mode"/g)??[]).length,4);assert.ok(html.includes('aria-checked="true"'),'one of the 4 modes is checked');
    service.updateSettings(external.id,{effort:'low'}); assert.equal(external.settings.reviewer,'user');
    await service.send(external.id,'mode:read-only');
    assert.deepEqual(restoredMode(external.settings),modeSettings('read-only'));
  } finally {service.dispose();}
});
test('an inconsistent new-thread response cannot silently replace the requested complete preset', async () => {
  const service=fakeModes(()=>readOnly,'workflow-bad-start-mode');
  try {await assert.rejects(service.newChat('/one','read-only'),/did not apply the complete Read only preset/);assert.equal(service.chats.size,0);}
  finally {service.dispose();}
});

test('late settings snapshots cannot mix an old reviewer into a locally chosen complete preset',async()=>{
 const service=fakeModes(()=>readOnly);
 try{
  const state=await service.newChat('/one','read-only');
  const stale={method:'thread/settings/updated',params:{threadId:state.id,threadSettings:{model:state.settings.model,effort:state.settings.effort,approvalPolicy:'on-request',approvalsReviewer:'auto_review',sandboxPolicy:{type:'readOnly',networkAccess:false}}}};
  service.client.emit('notification',stale);
  assert.deepEqual(restoredMode(state.settings),modeSettings('read-only'));
  service.setMode(state.id,'write');service.client.emit('notification',stale);
  assert.deepEqual(restoredMode(state.settings),modeSettings('write'));assert.equal(state.sandboxPolicy.type,'workspaceWrite');
  await service.send(state.id,'mode:write');
 }finally{service.dispose();}
});

test('a fresh message immediately after Stop runs after checkpoint cleanup; prior stopped queues stay paused',async()=>{
 let finish:()=>void=()=>{};const gate=new Promise<void>(resolve=>{finish=resolve;});let block=true;
 const service=new ChatService(new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow']}),()=>readOnly,{
  before:async()=>{},started:async()=>{},usage:async()=>{},finish:async()=>{if(block)await gate;},abort:()=>{},
 });
 const calls:string[]=[];const request=service.client.request.bind(service.client);service.client.request=(method,params,response)=>{if(method==='turn/start')calls.push((params as {input:{text:string}[]}).input[0]!.text);return request(method,params,response);};
 try{
  const state=await service.newChat('/one');await service.send(state.id,'wait');await service.stop(state.id);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(state.running,false);
  await service.send(state.id,'new message after Stop');assert.deepEqual(state.queued,['new message after Stop']);assert.equal(state.queuePaused,false);
  block=false;finish();await service.waitIdle(state.id);const end=Date.now()+2000;while(calls.length<2&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(calls,['wait','new message after Stop']);
 }finally{finish();service.dispose();}
});

test('0.5.7: a mix Codex reports is shown and kept as one of the 4 modes, never a more permissive one', () => {
  assert.equal(safeMode({ sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'auto_review' }), 'read-only', 'the "Read only + AI review" case');
  assert.equal(safeMode({ sandbox: 'read-only', approvalPolicy: 'never', reviewer: 'user' }), 'read-only');
  assert.equal(safeMode({ sandbox: 'workspace-write', approvalPolicy: 'never', reviewer: 'auto_review' }), 'auto');
  assert.equal(safeMode({ sandbox: 'workspace-write', approvalPolicy: 'untrusted', reviewer: 'user' }), 'write');
  assert.equal(safeMode({ sandbox: 'danger-full-access', approvalPolicy: 'on-request', reviewer: 'user' }), 'write', 'full access only when Codex really never asks');
  assert.equal(safeMode({ sandbox: 'danger-full-access', approvalPolicy: 'never', reviewer: 'auto_review' }), 'full-access');
  for (const mode of MODES) assert.equal(safeMode(modeSettings(mode.id)), mode.id, 'the 4 modes stay as they are');
  assert.equal(describeMode(restoredMode({ sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'auto_review' })).label, 'Read only');
});
