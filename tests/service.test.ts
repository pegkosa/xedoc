import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { ChatService } from '../src/chat/service';
import type { ChatSettings } from '../src/chat/state';

const defaults: ChatSettings = { model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' };
function fake(mode = 'workflow', settings = defaults): ChatService {
  return new ChatService(new AppServerClient({ executable: process.execPath, args: [resolve('tests/fake-server.mjs'), mode], timeoutMs: 2000 }), () => ({ ...settings }));
}

test('lists all thread pages and opens one shared chat state with saved history', async () => {
  const service = fake();
  try {
    await service.list(); assert.equal(service.threads.size, 2);
    const [a, b] = await Promise.all([service.open('thread'), service.open('thread')]);
    assert.equal(a, b); assert.equal(a.rows[0]?.text, 'Saved history');
    assert.equal(a.settings.model, 'fake-model');
    assert.equal((await service.models())[0]?.supportedReasoningEfforts[0]?.reasoningEffort, 'low');
  } finally { service.dispose(); }
});

test('snapshot boundary preserves post-response deltas without duplicating earlier deltas', async () => {
  const service = fake('workflow-history');
  try {
    const state = await service.open('thread');
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(state.rows[0]?.text, 'Before after');
    assert.equal(state.turnId, 'history'); assert.equal(state.running, true);
  } finally { service.dispose(); }
});

test('new chat streams rows and a completion before start response cannot resurrect a turn', async () => {
  const service = fake();
  try {
    const state = await service.newChat('/workspace');
    await service.send(state.id, 'hello');
    assert.equal(state.title, 'hello');
    assert.equal(state.rows.find(row => row.kind === 'assistant')?.text, 'Hello world');
    assert.equal(state.rows.find(row => row.kind === 'reasoning')?.text, 'A short summary');
    assert.equal(state.running, false); assert.equal(state.turnId, undefined);
  } finally { service.dispose(); }
});

test('Stop sends the active turn id, pauses queued messages and rejects settings edits', async () => {
  const service = fake();
  try {
    const state = await service.newChat('/workspace');
    service.setMode(state.id, 'write'); service.updateSettings(state.id, { effort: 'low' });
    assert.equal(state.sandboxPolicy.type, 'workspaceWrite');
    await service.send(state.id, 'wait');
    assert.equal(state.running, true);
    // 0.5.5 steer: a message sent during a running answer goes INTO that answer (no queue).
    const running = state.turnId; await service.send(state.id, 'added while running');
    assert.deepEqual(state.queued ?? [], [], 'steered, not queued');
    assert.deepEqual(state.steering, ['added while running'], '0.5.6: shown as "waiting for the next step" until Codex takes it');
    for (let i = 0; i < 100 && state.steering?.length; i++) await new Promise(done => setTimeout(done, 20));
    assert.deepEqual(state.steering, [], 'taken by Codex');
    assert.ok(state.rows.some(row => row.kind === 'user' && row.text === 'added while running' && row.turnId === running), 'the message is part of the running answer');
    assert.throws(() => service.updateSettings(state.id, { effort: 'low' }), /Wait/);
    await service.stop(state.id);
    // A run Codex cannot steer (review / compact) keeps the queue, in order.
    await service.send(state.id, 'nosteer'); assert.equal(state.running, true);
    await service.send(state.id, 'another'); assert.deepEqual(state.queued, ['another']);
    await service.send(state.id, 'second'); assert.deepEqual(state.queued, ['another', 'second'], 'once something is queued, later messages queue too (order kept)');
    await service.stop(state.id);
    assert.equal(state.running, false); assert.equal(state.turnId, undefined);
    assert.equal(state.queuePaused, true); assert.deepEqual(state.queued, ['another', 'second']);
    service.resumeQueue(state.id);
    for (let i = 0; i < 100 && (state.queued?.length || state.running); i++) await new Promise(done => setTimeout(done, 20));
    assert.deepEqual(state.queued, []); assert.equal(state.running, false);
  } finally { service.dispose(); }
});

test('command and patch cards route decisions with original ids, including chat scoped approval', async () => {
  const service = fake();
  try {
    const state = await service.newChat('/workspace');
    await service.send(state.id, 'approvals'); assert.equal(state.approvals.length, 2);
    let reply = once(service.client, 'notification');
    service.decide(state.id, 'command-approval', 'acceptForSession');
    assert.equal((await reply)[0].params.result.decision, 'acceptForSession');
    reply = once(service.client, 'notification');
    service.decide(state.id, 91, 'decline');
    assert.equal((await reply)[0].params.result.decision, 'decline');
    assert.equal(state.approvals.length, 0);
    assert.throws(() => service.decide(state.id, 91, 'accept'), /no longer pending/);
  } finally { service.dispose(); }
});

test('human command allows only one-time approval', async () => {
  const service = fake();
  try {
    const state = await service.newChat('/workspace'); await service.send(state.id, 'human');
    assert.equal(state.approvals[0]?.canSession, false);
    assert.throws(() => service.decide(state.id, 'human-approval', 'acceptForSession'), /one-time/);
    service.decide(state.id, 'human-approval', 'accept');
  } finally { service.dispose(); }
});

test('crash retains rendered history and disables sends without retrying a turn', async () => {
  const service = fake();
  try {
    const state = await service.open('thread');
    await assert.rejects(service.send(state.id, 'crash'));
    assert.equal(state.rows[0]?.text, 'Saved history'); assert.equal(state.disconnected, true);
    await assert.rejects(service.send(state.id, 'retry'), /Restart/);
  } finally { service.dispose(); }
});

test('two chats share one backend and Stop affects only the selected chat', async () => {
  const service = fake();
  try {
    const first = await service.newChat('/workspace'); const second = await service.newChat('/workspace');
    assert.notEqual(first.id, second.id);
    await Promise.all([service.send(first.id, 'wait'), service.send(second.id, 'wait')]);
    assert.ok(first.running && second.running);
    await service.stop(first.id); assert.equal(first.running, false); assert.equal(second.running, true);
    await service.stop(second.id); assert.equal(second.running, false);
  } finally { service.dispose(); }
});

test('an older start-response snapshot cannot overwrite text already streamed', async () => {
  const service = fake();
  try {
    const state = await service.newChat('/workspace');
    await service.send(state.id, 'overlap');
    assert.equal(state.rows.find(row => row.kind === 'assistant')?.text, 'Hello world');
    assert.equal(state.running, true);
    await service.stop(state.id);
  } finally { service.dispose(); }
});

test('paginated item hydration preserves updates to an earlier item while a later page loads', async () => {
  const service = fake('workflow-items');
  try {
    const state = await service.open('thread');
    assert.equal(state.rows.length, 2);
    assert.equal(state.rows[0]?.text, 'Before after');
    assert.equal(state.rows[1]?.text, 'Second saved item');
  } finally { service.dispose(); }
});

test('folder filtering is sent on every page and does not retain open chats from another folder', async () => {
  const service = fake();
  try {
    await service.list(); await service.open('other');
    await service.list(['/workspace']);
    assert.deepEqual([...service.threads.keys()], ['thread']);
    assert.ok(service.chats.has('other'));
    await service.list(); assert.equal(service.threads.size, 2);
  } finally { service.dispose(); }
});

test('0.5.5: an idle chat is released (Codex can stop its MCP servers); a busy one is not; opening it again resumes it', async () => {
  const service = fake();
  const calls: string[] = []; const request = service.client.request.bind(service.client);
  service.client.request = ((method: string, params: unknown, response?: unknown) => { calls.push(method); return request(method as never, params as never, response as never); }) as typeof service.client.request;
  try {
    const state = await service.newChat('/workspace');
    await service.send(state.id, 'wait'); assert.equal(await service.release(state.id), false, 'never release a running chat');
    assert.ok(!calls.includes('thread/unsubscribe'));
    await service.stop(state.id);
    const closed = new Promise<void>(done => service.client.on('notification', (event: { method: string }) => { if (event.method === 'thread/closed') done(); }));
    assert.equal(await service.release(state.id), true); assert.ok(calls.includes('thread/unsubscribe'));
    await closed;
    const resumes = calls.filter(method => method === 'thread/resume').length;
    await service.open(state.id); assert.equal(calls.filter(method => method === 'thread/resume').length, resumes + 1, 'a released chat is resumed (and subscribed) again when opened');
    assert.equal(await service.release('missing'), false);
  } finally { service.dispose(); }
});

test('0.5.6: a steered message the answer did not take is sent next, once (never lost, never twice)', async () => {
  const service = fake();
  try {
    const state = await service.newChat('/workspace');
    await service.send(state.id, 'slow'); const first = state.turnId; // ends after 50 ms, before Codex would take the message (400 ms)
    await service.send(state.id, 'late steer'); assert.deepEqual(state.steering, ['late steer']);
    for (let i = 0; i < 150 && !state.rows.some(row => row.kind === 'user' && row.text === 'late steer'); i++) await new Promise(done => setTimeout(done, 20));
    for (let i = 0; i < 100 && (state.running || state.queued?.length); i++) await new Promise(done => setTimeout(done, 20));
    await new Promise(done => setTimeout(done, 500));
    const sent = state.rows.filter(row => row.kind === 'user' && row.text === 'late steer');
    assert.equal(sent.length, 1, 'exactly once'); assert.notEqual(sent[0]!.turnId, first, 'sent as the next message');
    assert.deepEqual(state.steering, []); assert.deepEqual(state.queued ?? [], []);
  } finally { service.dispose(); }
});

test('0.6.0 "B": Alt+Enter (queue option) queues a message even while the answer could take it', async () => {
  const service = fake(); const calls: string[] = []; const request = service.client.request.bind(service.client);
  service.client.request = ((method: string, params: unknown, response?: unknown) => { calls.push(method); return request(method as never, params as never, response as never); }) as typeof service.client.request;
  try {
    const state = await service.newChat('/workspace'); await service.send(state.id, 'wait');
    await service.send(state.id, 'as a new message', [], { queue: true });
    assert.deepEqual(state.queued, ['as a new message']); assert.ok(!calls.includes('turn/steer'), 'not steered');
    await service.stop(state.id);
  } finally { service.dispose(); }
});
