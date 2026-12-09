import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTokenUsage, UsageStore, USAGE_STORAGE_KEY, type UsageStorage, type UsageState } from '../src/engine/usage';
import type { TokenUsageBreakdown } from '../src/protocol/v2/TokenUsageBreakdown';
import type { ThreadTokenUsageUpdatedNotification } from '../src/protocol/v2/ThreadTokenUsageUpdatedNotification';

class MemoryStorage implements UsageStorage {
  value: unknown; writes = 0; fail = false;
  get<T>(_key: string): T | undefined { return structuredClone(this.value) as T | undefined; }
  async update(key: string, value: unknown): Promise<void> {
    assert.equal(key, USAGE_STORAGE_KEY);
    if (this.fail) throw new Error('disk full');
    await Promise.resolve();
    this.value = structuredClone(value); this.writes++;
  }
}
function counters(input: number, output: number, cached = 0, reasoning = 0, written = 0): TokenUsageBreakdown {
  return { totalTokens: input + output, inputTokens: input, outputTokens: output, cachedInputTokens: cached, cacheWriteInputTokens: written, reasoningOutputTokens: reasoning };
}
function event(turnId: string, total: TokenUsageBreakdown, threadId = 'chat', last = counters(1, 0)): ThreadTokenUsageUpdatedNotification {
  return { threadId, turnId, tokenUsage: { total, last, modelContextWindow: 100_000 } };
}
const at = (value: string) => new Date(value);
const now = at('2026-12-03T12:00:00Z');

test('usage stores every call in a turn once, separately by turn/chat, including after reload', async () => {
  const storage = new MemoryStorage(); const store = new UsageStore(storage);
  await store.beginTurn('chat', 'one', { baseline: counters(1000, 100), model: 'test', at: now });
  await Promise.all([
    store.record(event('one', counters(1100, 110)), { source: 'live', at: now }),
    store.record(event('one', counters(1200, 130)), { source: 'live', at: now }),
  ]);
  assert.equal(await store.record(event('one', counters(1200, 130)), { source: 'live', at: now }), false);
  assert.equal(await store.record(event('one', counters(1100, 110)), { source: 'live', at: now }), false);
  const restored = new UsageStore(storage);
  assert.equal(await restored.beginTurn('chat', 'one', { baseline: emptyTokenUsage() }), false);
  await restored.record(event('one', counters(1250, 140)), { source: 'live', at: now });
  await restored.beginTurn('chat', 'two', { baseline: counters(1250, 140), at: now });
  await restored.record(event('two', counters(1270, 150)), { source: 'live', at: now });
  await restored.beginTurn('other', 'one', { baseline: emptyTokenUsage(), at: now });
  await restored.record(event('one', counters(20, 5), 'other'), { source: 'live', at: now });
  assert.equal(restored.summary({ now }).all.totalTokens, 345);
  assert.equal(restored.summary({ now, threadId: 'chat' }).all.totalTokens, 320);
  const snapshot = restored.snapshot();
  assert.equal(snapshot.turns.length, 3);
  assert.equal(snapshot.turns[0]?.samples.reduce((sum, sample) => sum + sample.tokens.totalTokens, 0), 290);
  snapshot.turns.length = 0;
  assert.equal(restored.snapshot().turns.length, 3);
});

test('history costs nothing, missing baseline fails clearly, and rewind uses its own lower baseline', async () => {
  const storage = new MemoryStorage(); const store = new UsageStore(storage);
  assert.equal(await store.record(event('past', counters(5000, 900)), { source: 'history', at: now }), false);
  assert.equal(storage.writes, 0);
  await assert.rejects(store.record(event('unknown', counters(1, 1)), { source: 'live' }), /beginTurn/);
  await store.beginTurn('chat', 'old', { baseline: counters(100, 10) });
  await store.record(event('old', counters(200, 20)), { source: 'live', at: now });
  await store.beginTurn('chat', 'rewound', { baseline: counters(50, 5) });
  await store.record(event('rewound', counters(70, 10)), { source: 'live', at: now });
  assert.equal(store.summary({ now }).all.totalTokens, 135);
});

test('UTC periods use Monday weeks, omit future samples, and split a turn crossing midnight', async () => {
  const store = new UsageStore(new MemoryStorage());
  await store.beginTurn('chat', 'turn', { baseline: emptyTokenUsage() });
  const times = ['2026-11-29T23:59:59Z', '2026-11-30T00:00:00Z', '2026-12-01T00:00:00Z', '2026-12-02T23:59:59Z', '2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z'];
  for (const [index, time] of times.entries()) await store.record(event('turn', counters((index + 1) * 10, 0)), { source: 'live', at: at(time) });
  const sum = store.summary({ now, zone: 'utc' });
  assert.equal(sum.today.totalTokens, 10);
  assert.equal(sum.week.totalTokens, 40);
  assert.equal(sum.month.totalTokens, 30);
  assert.equal(sum.all.totalTokens, 50);
  assert.equal(store.summary({ now, threadId: 'absent' }).all.estimatedCost, 0);
});

test('local calendar periods use host timezone boundaries across DST rather than fixed 24h days', async () => {
  const previousTZ = process.env.TZ;
  process.env.TZ = 'Europe/Helsinki'; // the same summer-time rules as other EET zones
  try {
    const store = new UsageStore(new MemoryStorage());
    await store.beginTurn('chat', 'turn', { baseline: emptyTokenUsage() });
    for (const [index, time] of ['2026-10-24T20:59:59Z', '2026-10-24T21:00:00Z', '2026-10-25T01:30:00Z'].entries()) await store.record(event('turn', counters((index + 1) * 10, 0)), { source: 'live', at: at(time) });
    const endDST = at('2026-10-25T22:00:00Z'); // Midnight Oct 26 locally, after a 25-hour Sunday.
    assert.equal(store.summary({ now: at('2026-10-25T21:59:59Z'), zone: 'local' }).today.totalTokens, 20);
    assert.equal(store.summary({ now: endDST, zone: 'local' }).today.totalTokens, 0);
    assert.equal(store.summary({ now: endDST, zone: 'local' }).week.totalTokens, 0);
    assert.equal(store.summary({ now: at('2026-10-24T22:00:00Z'), zone: 'utc' }).today.totalTokens, 20);
    assert.equal(store.summary({ now: at('2026-10-24T22:00:00Z'), zone: 'local' }).today.totalTokens, 10);
  } finally { if (previousTZ === undefined) delete process.env.TZ; else process.env.TZ = previousTZ; }
});

test('costs use explicit model prices with cached/reasoning subsets counted once; unknown/incomplete prices stay unavailable', async () => {
  const store = new UsageStore(new MemoryStorage());
  await store.beginTurn('chat', 'one', { baseline: emptyTokenUsage(), model: 'model-a' });
  await store.record(event('one', counters(1000, 200, 500, 100, 100)), { source: 'live', at: now });
  const rates = { 'model-a': { input: 2, cachedInput: 0.5, cacheWriteInput: 3, output: 10 }, 'model-b': { input: 5, output: 20 } };
  assert.equal(store.summary({ now, rates }).all.estimatedCost, 0.00335);
  assert.equal(store.summary({ now, rates: { 'model-a': { input: 2, output: 10 } } }).all.estimatedCost, null);
  await store.record(event('one', counters(1100, 210, 500, 100, 100)), { source: 'live', model: 'model-b', at: now });
  assert.equal(store.summary({ now, rates }).all.estimatedCost, 0.00405);
  await store.beginTurn('unknown', 'two', { baseline: emptyTokenUsage() });
  await store.record(event('two', counters(10, 0), 'unknown'), { source: 'live', at: now });
  const sum = store.summary({ now, rates }).all;
  assert.equal(sum.estimatedCost, null); assert.equal(sum.pricedTokens, 1310); assert.equal(sum.unpricedTokens, 10);
  assert.equal(store.summary({ now, rates: { 'model-a': { input: -1, cachedInput: 1, cacheWriteInput: 1, output: 1 } } }).all.estimatedCost, null);
});

test('daily/weekly optional warnings default off and never modify counters', async () => {
  const store = new UsageStore(new MemoryStorage());
  await store.beginTurn('chat', 'one', { baseline: emptyTokenUsage() });
  await store.record(event('one', counters(50, 10)), { source: 'live', at: now });
  assert.equal(store.warning(undefined, { now }), null);
  assert.equal(store.warning({ period: 'day', tokens: 100 }, { now }), null);
  assert.deepEqual(store.warning({ period: 'week', tokens: 60 }, { now }), { period: 'week', tokens: 60, limit: 60 });
  assert.equal(store.warning({ period: 'day', tokens: 0 }, { now }), null);
  assert.equal(store.summary({ now }).all.totalTokens, 60);
});

test('incomplete provider breakdowns keep total tokens without presenting a zero cost estimate', async () => {
  const store = new UsageStore(new MemoryStorage());
  await store.beginTurn('chat', 'one', { baseline: emptyTokenUsage(), model: 'model' });
  await store.record(event('one', { ...emptyTokenUsage(), totalTokens: 100 }), { source: 'live', at: now });
  const summary = store.summary({ now, rates: { model: { input: 1, output: 1 } } });
  assert.equal(summary.today.totalTokens, 100);
  assert.equal(summary.today.estimatedCost, null);
});

test('failed persistence is retryable without counting twice; invalid data is never silently overwritten', async () => {
  const storage = new MemoryStorage(); const store = new UsageStore(storage);
  await store.beginTurn('chat', 'turn', { baseline: emptyTokenUsage() });
  storage.fail = true;
  await assert.rejects(store.record(event('turn', counters(20, 2)), { source: 'live', at: now }), /disk full/);
  assert.equal(store.summary({ now }).all.totalTokens, 0);
  storage.fail = false;
  await store.record(event('turn', counters(20, 2)), { source: 'live', at: now });
  assert.equal(new UsageStore(storage).summary({ now }).all.totalTokens, 22);
  assert.throws(() => store.beginTurn('chat', 'bad', { baseline: { ...emptyTokenUsage(), totalTokens: NaN } }), /safe integers/);
  assert.throws(() => store.record(event('turn', { ...emptyTokenUsage(), totalTokens: -1 }), { source: 'live' }), /safe integers/);
  assert.throws(() => store.summary({ now: new Date('bad') }), /valid date/);
  storage.value = { version: 42, turns: [] };
  assert.throws(() => new UsageStore(storage), /not overwritten/);
  storage.value = { version: 1, turns: [{ threadId: 'bad' }] } as unknown as UsageState;
  assert.throws(() => new UsageStore(storage), /not overwritten/);
});

test('P8: a chat\'s recorded tokens are cached, equal the summary, and follow every new record', async () => {
  const store = new UsageStore(new MemoryStorage());
  await store.beginTurn('chat', 'one', { baseline: emptyTokenUsage(), at: now });
  await store.record(event('one', counters(100, 10)), { source: 'live', at: now });
  await store.beginTurn('other', 'one', { baseline: emptyTokenUsage(), at: now });
  await store.record(event('one', counters(50, 5), 'other'), { source: 'live', at: now });
  const later = at('2026-12-03T13:00:00Z');
  for (const id of ['chat', 'other', 'missing']) assert.equal(store.threadTokens(id, later), store.summary({ threadId: id, now: later }).all.totalTokens);
  assert.equal(store.threadTokens('chat', later), 110);
  await store.record(event('one', counters(200, 20)), { source: 'live', at: now });
  assert.equal(store.threadTokens('chat', later), 220, 'a new record is counted at once');
  // A sample from the future (clock change) counts only once its time has come, like the summary.
  await store.beginTurn('chat', 'two', { baseline: counters(200, 20), at: later });
  await store.record(event('two', counters(300, 30)), { source: 'live', at: at('2026-12-03T14:00:00Z') });
  assert.equal(store.threadTokens('chat', later), 220);
  const after = at('2026-12-03T15:00:00Z');
  assert.equal(store.threadTokens('chat', after), 330);
  assert.equal(store.threadTokens('chat', after), store.summary({ threadId: 'chat', now: after }).all.totalTokens);
});
