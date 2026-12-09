import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { ChatService } from '../src/chat/service';
import { effectiveSettings, newChatSettings, effortLabel } from '../src/chat/settings';
import type { ChatSettings } from '../src/chat/state';

const defaults: ChatSettings = { model:'balanced', effort:'medium', sandbox:'read-only', approvalPolicy:'on-request', reviewer:'user' };
function fixture(settings = defaults): ChatService { return new ChatService(new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow']}),()=>({...settings})); }

test('explicit supported effort is sent in thread config and every turn, with resumed sessions repaired', async () => {
  const service=fixture(); const calls: {method:string;params:unknown}[]=[];
  const request=service.client.request.bind(service.client);
  service.client.request = (method,params,response) => { calls.push({method,params}); return request(method,params,response); };
  try {
    const state=await service.newChat('/workspace');
    assert.equal(state.settings.effort,'medium'); assert.equal(state.settings.model,'balanced');
    await service.send(state.id,'hello');
    await service.selectModelEffort(state.id,'balanced','high'); await service.send(state.id,'second');
    const started=calls.find(call=>call.method==='thread/start')!.params as {config:{model_reasoning_effort:string}};
    assert.equal(started.config.model_reasoning_effort,'medium');
    const turns=calls.filter(call=>call.method==='turn/start').map(call=>(call.params as {effort:string}).effort);
    assert.deepEqual(turns,['medium','high']);
    const resumed=await service.open('other'); assert.ok(resumed.settings.effort);
    await service.send('other','resumed');
    assert.ok((calls.at(-1)!.params as {effort:string}).effort);
  } finally { service.dispose(); }
});
test('unsupported or empty effort uses the chosen model default and is labelled; invalid menu choices cannot be applied', async () => {
  const service=fixture({...defaults,model:'xhigh-only'});
  try {
    const state=await service.newChat('/workspace');
    assert.equal(state.settings.effort,'xhigh'); assert.equal(effortLabel(state.settings),'xhigh (model default)');
    await assert.rejects(service.selectModelEffort(state.id,'xhigh-only','medium'),/not supported/);
    await service.selectModelEffort(state.id,'xhigh-only','high'); assert.equal(effortLabel(state.settings),'high');
    const models=await service.models();
    assert.equal(effectiveSettings({...defaults,effort:''},models).effort,'xhigh');
    await assert.rejects(service.selectModelEffort(state.id,'forged-model','high'),/no longer available/);
  } finally { service.dispose(); }
});
test('new chats use settings defaults only and repair all mode fields together',()=>{
 const next=newChatSettings({...defaults,reviewer:'auto_review'},'read-only');
 assert.equal(next.model,'balanced');assert.equal(next.effort,'medium');
 assert.equal(next.reviewer,'user');assert.equal(next.sandbox,'read-only');
});

test('an older resumed chat with null effort is repaired before its next turn', async () => {
  const service=new ChatService(new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow-unset-effort']}),()=>({...defaults}));
  try { const state=await service.open('thread'); assert.equal(state.settings.effort,'low'); assert.equal(state.settings.effortFromModelDefault,true); await service.send(state.id,'repaired'); }
  finally { service.dispose(); }
});
test('an Auto chat with changed model and effort cannot influence a new chat',async()=>{
 const service=fixture();try{
  const first=await service.newChat('/one');await service.selectModelEffort(first.id,'xhigh-only','high');service.setMode(first.id,'auto');
  const second=await service.newChat('/two');assert.equal(second.settings.model,defaults.model);assert.equal(second.settings.effort,defaults.effort);assert.equal(second.settings.reviewer,'user');
  assert.equal(first.settings.model,'xhigh-only');assert.equal(first.settings.reviewer,'auto_review');
 }finally{service.dispose();}
});

test('Codex default effort resolves to an explicit supported effort on thread start and turn start',async()=>{
 const service=fixture({...defaults,effort:'Codex default'});const calls:{method:string;params:unknown}[]=[];const request=service.client.request.bind(service.client);service.client.request=(method,params,response)=>{calls.push({method,params});return request(method,params,response);};
 try{const state=await service.newChat('/one');assert.equal(state.settings.effort,'xhigh');assert.equal(state.settings.effortFromModelDefault,true);await service.send(state.id,'Codex default effort');
 assert.equal((calls.find(call=>call.method==='thread/start')!.params as {config:{model_reasoning_effort:string}}).config.model_reasoning_effort,'xhigh');assert.equal((calls.find(call=>call.method==='turn/start')!.params as {effort:string}).effort,'xhigh');
 }finally{service.dispose();}
});
