import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { McpService } from '../src/backend/mcp';
import { ChatService } from '../src/chat/service';
import { elicitationCard, questionAnswers, questionCard, validateElicitation } from '../src/chat/elicitation';

const fake = (mode = 'workflow'): AppServerClient => new AppServerClient({ executable: process.execPath, args: [resolve('tests/fake-server.mjs'), mode], timeoutMs: 3000 });
test('MCP panel discovery/reload/resources/OAuth never depend on an open, closed or unloaded chat', async () => {
  const client=fake('workflow-mcp-global'); const calls:{method:string;params:unknown}[]=[];
  const request=client.request.bind(client); client.request=(method,params,response)=>{calls.push({method,params});return request(method,params,response);};
  try {
    let mcp=new McpService(client); await mcp.refresh(); // No chat open.
    const chats=new ChatService(client,()=>({model:'',effort:'medium',sandbox:'read-only',approvalPolicy:'on-request',reviewer:'user'}));
    const chat=await chats.newChat('/workspace'); chats.chats.delete(chat.id); // Closed/unloaded tab.
    await mcp.reload(); await mcp.refresh();
    mcp=new McpService(client); await mcp.refresh(); // Fresh view after window reload.
    const server=[...mcp.servers.values()][0]!;
    await mcp.resource(server.id,'fake://readme'); await mcp.startOAuth(server.id);
    const methods=calls.filter(call=>call.method.startsWith('mcpServer'));
    assert.ok(methods.length>=5);
    for(const call of methods) assert.ok(!('threadId' in (call.params as object)),`${call.method} must use global inventory`);
  } finally {client.dispose();}
});
test('MCP inventory, reload, resource preview and an early OAuth completion remain correlated', async () => {
  const client = fake(); const mcp = new McpService(client);
  try {
    await mcp.refresh(); const server = [...mcp.servers.values()][0]!;
    assert.equal(Object.keys(server.details?.tools ?? {}).length, 1);
    assert.equal(server.details?.resources[0]?.uri, 'fake://readme');
    const result = await mcp.resource(server.id, 'fake://readme'); assert.equal(result.contents[0] && 'text' in result.contents[0] ? result.contents[0].text : '', 'Simulated MCP resource');
    await mcp.reload();
    const complete = once(mcp, 'oauthCompleted');
    assert.equal(await mcp.startOAuth(server.id), 'https://example.test/mcp-oauth');
    assert.equal((await complete)[0].success, true);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(mcp.servers.get(server.id)?.loginPending, false);
  } finally { client.dispose(); }
});
test('MCP OAuth errors are visible on the affected server', async () => {
  const client = fake('workflow-mcp-oauth-error'); const mcp = new McpService(client);
  try { await mcp.refresh(); const server = [...mcp.servers.values()][0]!; await mcp.startOAuth(server.id); assert.match(mcp.servers.get(server.id)?.error ?? '', /failure/); }
  finally { client.dispose(); }
});
test('elicitation validates scalar, enum and multi-select values without accepting unknown properties', () => {
  const card = elicitationCard(1, { threadId: 'thread', turnId: null, serverName: 'test', environmentId: null, mode: 'form', _meta: null, message: 'Form', requestedSchema: { type: 'object', properties: { count: { type: 'integer', minimum: 1, maximum: 3 }, choice: { type: 'string', enum: ['a', 'b'] }, flags: { type: 'array', items: { type: 'string', enum: ['x', 'y'] }, minItems: 1n }, confirm: { type: 'boolean' } }, required: ['count'] } });
  assert.throws(() => validateElicitation(card, { count: 0 }), /count/);
  assert.throws(() => validateElicitation(card, { count: 1, choice: 'c' }), /choice/);
  assert.throws(() => validateElicitation(card, { count: 1, flags: ['x', 'x'] }), /flags/);
  const result = validateElicitation(card, { count: 2, choice: 'a', flags: ['x'], confirm: false, extra: 'ignored' });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { count: 2, choice: 'a', flags: ['x'], confirm: false });
});
test('form cards accept, decline and cancel using original request IDs and resolve once', async () => {
  for (const action of ['accept', 'decline', 'cancel'] as const) {
    const client = fake(); const service = new ChatService(client, () => ({ model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }));
    try {
      const state = await service.newChat('/workspace'); await service.send(state.id, 'elicitation');
      const card = state.elicitations?.[0]; assert.ok(card);
      if (action === 'accept') assert.throws(() => service.answerElicitation(state.id, card.id, action, {}), /required/);
      const reply = once(client, 'notification');
      service.answerElicitation(state.id, card.id, action, { name: 'test', count: 2, allow: false, choice: 'one' });
      const response = (await reply)[0].params;
      assert.equal(response.id, card.id); assert.equal(response.result.action, action);
      assert.equal(state.elicitations?.length, 0);
      assert.throws(() => service.answerElicitation(state.id, card.id, action, {}), /no longer pending/);
    } finally { service.dispose(); }
  }
});
test('URL elicitation cards expose only the pending request URL', async () => {
  const client = fake(); const service = new ChatService(client, () => ({ model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }));
  try {
    const state = await service.newChat('/workspace'); await service.send(state.id, 'elicitation-url');
    const card = state.elicitations?.[0]; assert.ok(card);
    assert.equal(service.elicitationUrl(state.id, card.id), 'https://example.test/request');
    service.answerElicitation(state.id, card.id, 'cancel');
  } finally { service.dispose(); }
});

test('additional permission approvals grant only requested permissions and denial grants none', async () => {
  for (const decision of ['acceptForSession', 'decline'] as const) {
    const client = fake(); const service = new ChatService(client, () => ({ model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }));
    try {
      const state = await service.newChat('/workspace'); await service.send(state.id, 'permissions');
      const reply = once(client, 'notification'); service.decide(state.id, 'permission-approval', decision);
      assert.deepEqual((await reply)[0].params.result, decision === 'decline' ? { permissions: {}, scope: 'turn' } : { permissions: { network: { enabled: true } }, scope: 'session' });
      assert.equal(state.approvals.length, 0);
    } finally { service.dispose(); }
  }
});

test('0.8.0: Codex questions show as a card; the answer goes back as the chosen label or the own text', async () => {
  const client = fake(); const service = new ChatService(client, () => ({ model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }));
  try {
    const state = await service.newChat('/workspace'); await service.send(state.id, 'questions');
    const card = state.elicitations?.[0]; assert.ok(card?.questions);
    assert.deepEqual(card.questions.map(question => [question.id, question.options.length, question.other]), [['db', 2, true], ['name', 0, true]]);
    assert.throws(() => service.answerElicitation(state.id, card.id, 'accept', { db: 'SQLite (Recommended)' }), /Choose an answer/);
    const reply = once(client, 'notification');
    service.answerElicitation(state.id, card.id, 'accept', { db: 'SQLite (Recommended)', name: 'books' });
    const response = (await reply)[0].params;
    assert.equal(response.id, card.id);
    assert.deepEqual(response.result, { answers: { db: { answers: ['SQLite (Recommended)'] }, name: { answers: ['books'] } } });
    assert.equal(state.elicitations?.length, 0);
  } finally { service.dispose(); }
});

test('0.8.0: Codex question answers are checked; Skip sends no answers', () => {
  const card = questionCard(7, { threadId: 't', turnId: 'u', itemId: 'i', isBlocking: true, autoResolutionMs: null, questions: [
    { id: 'pick', header: 'Pick', question: 'One?', isOther: false, isSecret: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] });
  assert.deepEqual(questionAnswers(card, { pick: 'B' }), { answers: { pick: { answers: ['B'] } } });
  assert.throws(() => questionAnswers(card, { pick: 'C' }), /offered answers/);
  assert.throws(() => questionAnswers(card, { pick: '  ' }), /Choose an answer/);
  assert.deepEqual(questionAnswers(card, null, true), { answers: {} });
});
