import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RowStore, RowSync } from '../src/chat/rowSync';
import type { ChatRow } from '../src/chat/state';

const row = (id: string, text: string, extra: Partial<ChatRow> = {}): ChatRow => ({ id, turnId: 't', kind: 'assistant', title: 'Assistant', text, status: 'ok', ...extra });
test('0.6.0 P1: only new or changed messages are masked and sent; nothing is sent when nothing changed', () => {
  const sync = new RowSync(); const store = new RowStore(); let masked = 0; const mask = (value: ChatRow): ChatRow => { masked++; return { ...value, text: value.text.replace('secret', '••••') }; };
  const rows = Array.from({ length: 300 }, (_, index) => row(`r${index}`, `message ${index} secret`));
  const first = sync.diff(rows, mask)!; assert.equal(first.full, true); assert.equal(first.rows.length, 300); assert.equal(masked, 300);
  assert.deepEqual(store.apply(first)!.map(item => item.text).slice(0, 2), ['message 0 ••••', 'message 1 ••••']);
  assert.equal(sync.diff(rows, mask), undefined, 'nothing changed -> nothing sent'); assert.equal(masked, 300);
  rows[299]!.text += ' streamed'; // streaming appends in place
  const update = sync.diff(rows, mask)!; assert.equal(update.rows.length, 1, 'only the streaming message'); assert.equal(update.order, undefined, 'order unchanged -> not sent'); assert.equal(masked, 301);
  const rebuilt = store.apply(update)!; assert.equal(rebuilt.length, 300); assert.equal(rebuilt[299]!.text, 'message 299 •••• streamed');
  rows.push(row('new', 'new row')); rows.splice(0, 1);
  const moved = sync.diff(rows, mask)!; assert.ok(moved.order); assert.deepEqual(moved.rows.map(item => item.id), ['new']);
  const again = store.apply(moved)!; assert.equal(again.length, 300); assert.equal(again[0]!.id, 'r1'); assert.equal(again.at(-1)!.id, 'new');
  rows[5]!.status = 'failed'; assert.deepEqual(sync.diff(rows, mask)!.rows.map(item => item.id), ['r6'], 'a status change is sent');
  rows[6]!.summary = ['a']; assert.equal(sync.diff(rows, mask)!.rows.length, 1); rows[6]!.summary![0] += 'b'; assert.equal(sync.diff(rows, mask)!.rows.length, 1, 'reasoning parts growing in place are sent');
  sync.reset(); assert.equal(sync.diff(rows, mask)!.full, true, 'a reloaded tab gets everything again');
});
test('0.6.0 P1: the page asks for the full chat when a piece is missing (safety net)', () => {
  const store = new RowStore(); assert.equal(store.apply({ full: false, order: ['a', 'b'], rows: [row('a', 'x')] }), undefined);
  assert.deepEqual(store.apply(undefined, [row('a', 'x')])!.map(item => item.id), ['a'], 'a full state (old format) still works');
});
