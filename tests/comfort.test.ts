import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { ChatService } from '../src/chat/service';
import { UsageLedger, tokensLabel } from '../src/chat/usage';
import { patchDiff } from '../src/chat/diff';
import { soundSettings, soundFor } from '../src/chat/sounds';

const fake = (): ChatService => new ChatService(new AppServerClient({ executable: process.execPath, args: [resolve('tests/fake-server.mjs'), 'workflow'], timeoutMs: 2000 }), () => ({ model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }));
test('messages queued during a turn run once in FIFO order after normal completion', async () => {
  const service = fake();
  try {
    const state = await service.newChat('/workspace');
    await service.send(state.id, 'slow-nosteer'); // a run Codex cannot steer: later messages are queued
    await service.send(state.id, 'second'); await service.send(state.id, 'third');
    assert.deepEqual(state.queued, ['second', 'third']);
    const allDone = new Promise<void>(resolve => { service.on('turnFinished', () => { if (state.rows.filter(row => row.kind === 'user').length === 3) resolve(); }); });
    await allDone;
    assert.deepEqual(state.rows.filter(row => row.kind === 'user').map(row => row.text), ['slow-nosteer', 'second', 'third']);
    assert.deepEqual(state.queued, []);
  } finally { service.dispose(); }
});
test('crash retains the unsent queue, pauses it, and never retries a paid turn', async () => {
  const service = fake();
  try {
    const state = await service.newChat('/workspace'); await service.send(state.id, 'nosteer'); await service.send(state.id, 'later');
    service.client.emit('crash', new Error('simulated disconnect'));
    assert.deepEqual(state.queued, ['later']); assert.equal(state.queuePaused, true); assert.equal(state.backendUnavailable,true);
    assert.throws(() => service.resumeQueue(state.id), /Reconnect/);
    service.clearQueue(state.id); assert.deepEqual(state.queued, []);
  } finally { service.dispose(); }
});
test('token counters accumulate all calls of a turn, deduplicate replay, persist and split UTC days', () => {
  const usage = (total: number, last: number) => ({ total: { totalTokens: total, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 }, last: { totalTokens: last, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 }, modelContextWindow: null });
  const ledger = new UsageLedger(); const first = new Date('2026-12-01T23:59:00Z'); const second = new Date('2026-12-02T00:01:00Z');
  ledger.record('thread', 'turn', usage(1010, 10), first); ledger.record('thread', 'turn', usage(1020, 10), first);
  ledger.record('thread', 'turn', usage(1020, 10), first); assert.equal(ledger.today(first), 20);
  const restored = new UsageLedger(JSON.parse(JSON.stringify(ledger.data)));
  restored.record('thread', 'turn2', usage(1040, 20), second); restored.record('other', 'turn', usage(5, 5), second);
  assert.equal(restored.today(first), 20); assert.equal(restored.today(second), 25); assert.equal(restored.data.chats.thread, 1040);
  assert.equal(tokensLabel(41000), '41k tokens');
  restored.record('old-history', 'old-turn', usage(2000, 500), second, false); assert.equal(restored.today(second), 25);
});
test('diff previews reverse completed patches, apply pending changes and label nonmatching history as excerpts', () => {
  const change = { path: 'test.txt', kind: { type: 'update' as const, move_path: null }, diff: '@@ -1,2 +1,2 @@\n same\n-old\n+new\n' };
  assert.deepEqual(patchDiff(change, 'same\nnew\n', true), { before: 'same\nold\n', after: 'same\nnew\n', excerpt: false });
  assert.deepEqual(patchDiff(change, 'same\r\nold\r\n', false), { before: 'same\r\nold\r\n', after: 'same\r\nnew\r\n', excerpt: false });
  assert.equal(patchDiff(change, 'edited since then\n', true).excerpt, true);
  assert.equal(patchDiff({ ...change, kind: { type: 'update', move_path: 'new.txt' } }, 'same\nnew\n', true).before, 'same\nold\n');
  assert.equal(patchDiff({ path: 'new.txt', kind: { type: 'add' }, diff: 'hello\n' }, undefined, false).after, 'hello\n');
  assert.equal(patchDiff({ path: 'old.txt', kind: { type: 'delete' }, diff: '@@ -1 +0,0 @@\n-old\n' }, undefined, true).before, 'old');
});
test('sound switches, per-event choices, visibility and volume have predictable effects', () => {
  assert.equal(soundFor(soundSettings({}), 'finish', false), 'none');
  const settings = soundSettings({ enabled: true, onFinish: 'soft', onApproval: 'none', onError: 'custom', volume: 200 });
  assert.equal(settings.volume, 100); assert.equal(soundFor(settings, 'finish', true), 'none');
  assert.equal(soundFor(settings, 'finish', false), 'soft'); assert.equal(soundFor(settings, 'approval', false), 'none'); assert.equal(soundFor(settings, 'error', false), 'custom');
  assert.equal(soundFor({ ...settings, onlyWhenHidden: false }, 'finish', true), 'soft');
});
