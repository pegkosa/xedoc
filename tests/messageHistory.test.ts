import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowFromItem } from '../src/chat/state';
import { turnInputs } from '../src/chat/contextInputs';

test('0.7.7: a user row keeps only the typed text for the ↑ key; files, images and skills stay in the shown text', () => {
  const content = turnInputs('Explain the login\nand the logout', [
    { type: 'mention', name: 'CLogin.cpp', path: '/work/app/src/CLogin.cpp' },
    { type: 'localImage', path: '/tmp/screen.png' },
    { type: 'skill', name: 'release-notes', path: '/opt/skills/release-notes/SKILL.md' },
  ]);
  const row = rowFromItem('turn', { type: 'userMessage', id: 'u', clientId: null, content } as never, true);
  assert.equal(row.kind, 'user');
  assert.equal(row.prompt, 'Explain the login\nand the logout', 'only what the user typed, without the file reference text Xedoc adds');
  assert.match(row.text, /@CLogin\.cpp/);
  assert.match(row.text, /\[Image\]/);
  assert.match(row.text, /Skill · release-notes/);
  assert.doesNotMatch(row.text, /File references/, 'the hidden reference block is not shown');
});

test('0.7.7: a user row without typed text has an empty prompt, so ↑ skips it', () => {
  const row = rowFromItem('turn', { type: 'userMessage', id: 'u', clientId: null, content: [{ type: 'localImage', path: '/tmp/a.png' }] } as never, true);
  assert.equal(row.prompt, '');
  assert.equal(row.text, '[Image]');
});

test('0.7.7: step lines - Codex command kinds become Read, Search, List or Run, with what went in and came out', async () => {
  const { commandStep, editStep } = await import('../src/chat/state');
  assert.deepEqual(commandStep('/bin/bash -lc "sed -n 1,40p src/a.ts"', [{ type: 'read', command: 'sed -n 1,40p src/a.ts', name: 'a.ts', path: 'src/a.ts' } as never], 'line', 0),
    { input: 'sed -n 1,40p src/a.ts', output: 'line', kind: 'read', detail: 'src/a.ts' });
  assert.equal(commandStep('rg x', [{ type: 'search', command: 'rg -n expired src', query: 'expired', path: 'src' }], '', 0).detail, '"expired" in src');
  assert.equal(commandStep('ls', [{ type: 'listFiles', command: 'ls', path: null }], '', 0).kind, 'list');
  const run = commandStep('/bin/bash -lc "npm test"', [{ type: 'unknown', command: 'npm test' }], '12 passed', 1);
  assert.deepEqual([run.kind, run.detail, run.input, run.output], ['run', 'npm test', 'npm test', '12 passed\nExit code: 1'], 'a failed exit code is shown after the output');
  assert.equal(commandStep('a && b', [{ type: 'read', command: 'cat a', name: 'a', path: 'a' }, { type: 'unknown', command: 'b' }], null, 0).kind, 'run', 'mixed actions: Run with the whole command');
  const edit = editStep([{ path: 'src/a.ts', kind: { type: 'update', move_path: null }, diff: '@@ -1,2 +1,2 @@\n same\n-old\n+new\n' }, { path: 'src/b.ts', kind: { type: 'add' }, diff: 'one\ntwo\n' }]);
  assert.deepEqual([edit.kind, edit.detail, edit.added, edit.removed], ['edit', 'src/a.ts, src/b.ts', 3, 1], 'a new file counts all its lines as added');
  assert.match(edit.output ?? '', /^\+one$/m);
});
