import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { CHAT_COMMANDS,chatCommand,commandDisabled,slashQuery } from '../src/chat/commands';
import { INIT_PROMPT } from '../src/chat/initPrompt';
import { popupContent } from '../src/ui/chatPopups';
import { designChat } from './designFixtures';
import { ChatService } from '../src/chat/service';
import { AppServerClient } from '../src/backend/rpc';
import { friendlyError } from '../src/backend/errors';

test('command menu lists every action, filters names/descriptions and disables M3/unsafe running actions',()=>{
  assert.deepEqual(CHAT_COMMANDS.map(command=>command.id),['new','compact','review','diff','plan','init','export','cls','brief','detailed','status','memory','hooks','mcp','help']);
  assert.equal(commandDisabled('plan',false),undefined);assert.equal(commandDisabled('export',false),undefined);
  for(const name of ['compact','review','init','plan'])assert.match(commandDisabled(name,true)??'',/running turn/);
  for(const name of ['new','diff','cls','brief','detailed','status','memory','hooks','mcp','help'])assert.equal(commandDisabled(name,true),undefined);
  assert.equal(chatCommand('not-a-command'),undefined);assert.equal(slashQuery('/rev'),'rev');assert.equal(slashQuery('normal / text'),undefined);
  const html=popupContent('commands',{state:designChat(),models:[],stepsView:'brief',commandQuery:'review'});
  assert.ok(html.includes('data-value="review"'));assert.ok(!html.includes('data-value="compact"'));
  assert.match(INIT_PROMPT,/Generate a file named AGENTS.md/);assert.match(INIT_PROMPT,/do not overwrite or modify it/);
});
test('review and compact load a saved chat first; reviews render inline and compaction completes normally',async()=>{
  const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow']});
  const service=new ChatService(client,()=>({model:'',effort:'low',sandbox:'read-only',approvalPolicy:'on-request',reviewer:'user'}));
  const calls:string[]=[];const request=client.request.bind(client);client.request=(method,params,response)=>{calls.push(method);return request(method,params,response);};
  try {
    await service.operation('saved-thread','review');assert.ok(calls.indexOf('thread/resume')<calls.indexOf('review/start'));
    assert.match(service.chats.get('saved-thread')!.rows.at(-1)!.text,/Review finished/);
    client.emit('notification',{method:'thread/closed',params:{threadId:'saved-thread'}});
    calls.length=0;await service.operation('saved-thread','compact');assert.ok(calls.indexOf('thread/resume')<calls.indexOf('thread/compact/start'));
    assert.equal(service.chats.get('saved-thread')!.running,false);
    await service.send('saved-thread','wait');await assert.rejects(service.operation('saved-thread','review'),/running turn/);
  } finally {service.dispose();}
});
test('thread-not-found failures are actionable and never expose raw thread ids in the user message',()=>{
  const error=friendlyError(new Error('thread not found: 01a23aff-0f9c-7ec0-9118-6de8ff1cf674'));
  assert.match(error.message,/Reopen.*Chats/);assert.ok(!error.message.includes('01a23aff'));assert.ok(error.detail.includes('01a23aff'));
});
