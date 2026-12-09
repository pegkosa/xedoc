import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearPreferences, presentChat, visibleRows, type ChatUiPreferences } from '../src/chat/presentation';
import { sandboxPolicy, type ChatRow, type ChatState } from '../src/chat/state';

function chat(rows: ChatRow[]): ChatState {
  return { id: 'chat', title: 'Test', cwd: '/workspace', rows, settings: { model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }, sandboxPolicy: sandboxPolicy('read-only', '/workspace'), approvals: [], running: false, starting: false, disconnected: false, turns: { turn: { status: 'completed', durationMs: 72000 } } };
}
function row(id: string, kind: ChatRow['kind'], extra: Partial<ChatRow> = {}): ChatRow { return { id: `turn/${id}`, turnId: 'turn', kind, title: id, text: id, status: 'ok', ...extra }; }

test('Brief groups steps once, counts unique changed files and failed steps while preserving auto decisions', () => {
  const state = chat([row('user', 'user'), row('reason', 'reasoning'), row('patch', 'tool', { changes: [{ path: 'file.ts', kind: { type: 'add' }, diff: '+hello' }] }), row('failure', 'tool', { status: 'failed' }), row('auto', 'tool', { alwaysVisible: true }), row('answer', 'assistant')]);
  const compact = presentChat(state, {});
  const group = compact.find(entry => entry.kind === 'steps');
  assert.ok(group?.kind === 'steps'); assert.equal(group.rows.length, 3);
  assert.match(group.summary, /1 min 12 s.*3 steps.*1 file changed/);
  assert.equal(group.failed, 1); assert.ok(group.summary.includes('1 failed'));
  assert.ok(!compact.some(entry => entry.kind === 'row' && entry.row.id === 'turn/failure'));
  assert.ok(compact.some(entry => entry.kind === 'row' && entry.row.id === 'turn/auto'));
  assert.equal(presentChat(state, { stepsView: 'detailed' }).length, 6);
});

test('running Brief view says what Codex does in short words, never the raw command (no fabricated duration)', () => {
  const longCommand = 'Command · /bin/bash -lc "cat src/server/config/settings.json python3 - <<\'PY\'\nimport subprocess,re\n' + 'x'.repeat(400) + '"';
  const state = chat([row('reason', 'reasoning'), row(longCommand, 'tool', { status: 'running' })]);
  state.running = true; state.turnId = 'turn';
  const entry = presentChat(state, {})[0];
  assert.ok(entry?.kind === 'steps'); assert.equal(entry.summary, 'Working… · running a command · 2 steps'); assert.ok(!entry.summary.includes('/bin/bash'));
  state.rows[1]!.status = 'ok'; const between = presentChat(state, {})[0]; assert.ok(between?.kind === 'steps'); assert.equal(between.summary, 'Thinking… · 2 steps', 'between steps Codex is thinking');
  state.rows[1] = row('Tool · issues / search', 'tool', { status: 'running' }); const mcp = presentChat(state, {})[0]; assert.ok(mcp?.kind === 'steps'); assert.equal(mcp.summary, 'Working… · using issues · 2 steps');
  state.rows[1] = row('Agents · Wait for 6 agents', 'tool', { status: 'running' }); const agents = presentChat(state, {})[0]; assert.ok(agents?.kind === 'steps'); assert.equal(agents.summary, 'Working… · waiting for agents · 2 steps');
});

test('Clear screen survives UI-state serialization and does not mutate conversation rows', () => {
  const rows = [row('user', 'user'), row('answer', 'assistant')];
  const original = JSON.stringify(rows);
  const preferences = JSON.parse(JSON.stringify(clearPreferences(rows, { stepsView: 'detailed' }))) as ChatUiPreferences;
  assert.equal(visibleRows(rows, preferences).length, 0);
  const extended = [...rows, row('next', 'user')];
  assert.deepEqual(visibleRows(extended, preferences).map(row => row.id), ['turn/next']);
  assert.equal(JSON.stringify(rows), original);
  assert.equal(visibleRows(extended, { ...preferences, clearAfter: undefined }).length, 3);
});

test('text streamed after clearing an in-progress message remains visible', () => {
  const rows = [row('answer', 'assistant', { text: 'Before', status: 'running' })];
  const preferences = clearPreferences(rows, {});
  rows[0]!.text += ' after';
  assert.equal(visibleRows(rows, preferences)[0]?.text, ' after');
});

test('chat colors follow VS Code and old warm palette is removed',()=>{
 const css=readFileSync('media/chat.css','utf8');assert.ok(css.includes('var(--vscode-editor-background)'));assert.ok(css.includes('var(--vscode-button-background)'));assert.ok(!css.includes('data-chat-theme=warm'));
});

test('the extension icon is a 128x128 PNG and the selected vector remains icon E', () => {
  const icon = readFileSync('media/xedoc-icon.png');
  assert.equal(icon.subarray(1, 4).toString(), 'PNG');
  assert.equal(icon.readUInt32BE(16), 128); assert.equal(icon.readUInt32BE(20), 128);
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(manifest.icon, 'media/xedoc-icon.png');
  assert.equal(manifest.contributes.viewsContainers.activitybar[0].icon, 'media/xedoc-icon-E.svg');
});

test('0.6.0: one finished step says "1 step", not "1 steps"', () => {
  const state = chat([row('user', 'user'), row('only', 'tool')]);
  const entry = presentChat(state, {}).find(item => item.kind === 'steps');
  assert.ok(entry?.kind === 'steps'); assert.match(entry.summary, /· 1 step$/); assert.ok(!entry.summary.includes('1 steps'));
});
