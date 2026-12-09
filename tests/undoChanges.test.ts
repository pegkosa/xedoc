import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { applyUndo, changesFrom, planUndo, reverseHunks, StaleUndoError } from '../src/engine/undoChanges';
import type { FileUpdateChange } from '../src/protocol/v2/FileUpdateChange';
import type { Turn } from '../src/protocol/v2/Turn';

// Shapes recorded from the REAL codex 0.173.0 app-server on 2026-12-05:
// add = full content, update = hunks, delete = full old content, move = hunks + "\n\nMoved to: <abs path>".
function realChanges(root: string): FileUpdateChange[] {
  const p = (name: string) => path.join(root, name);
  return [
    { path: p('added.txt'), kind: { type: 'add' }, diff: 'new line 1\nnew line 2\n' },
    { path: p('changed.txt'), kind: { type: 'update', move_path: null }, diff: '@@ -1,3 +1,3 @@\n keep 1\n-old 2\n+new 2\n keep 3\n' },
    { path: p('deleted.txt'), kind: { type: 'delete' }, diff: 'deleted line A\ndeleted line B\n' },
    { path: p('moved_from.txt'), kind: { type: 'update', move_path: p('moved_to.txt') }, diff: `@@ -1,2 +1,2 @@\n move keep\n-move old\n+move new\n\n\nMoved to: ${p('moved_to.txt')}` },
  ];
}
async function folder(t: { after(fn: () => Promise<void>): void }): Promise<string> {
  await mkdir('.test-build', { recursive: true }); const root = await mkdtemp(path.resolve('.test-build/undo-')); t.after(() => rm(root, { recursive: true, force: true }));
  // The state AFTER Codex applied the patch.
  await writeFile(path.join(root, 'added.txt'), 'new line 1\nnew line 2\n');
  await writeFile(path.join(root, 'changed.txt'), 'keep 1\nnew 2\nkeep 3\n');
  await writeFile(path.join(root, 'moved_to.txt'), 'move keep\nmove new\n');
  return root;
}
const exists = (file: string) => access(file).then(() => true, () => false);

test('real Codex add / update / delete / move are all undone without any folder copy', async t => {
  const root = await folder(t); const changes = realChanges(root);
  const plan = await planUndo(changes, root);
  assert.deepEqual(plan.entries.map(e => [e.path, e.action, e.ok, e.from ?? '']).sort(), [
    ['added.txt', 'delete', true, ''], ['changed.txt', 'undo', true, ''], ['deleted.txt', 'restore', true, ''], ['moved_from.txt', 'moveBack', true, 'moved_to.txt'],
  ]);
  assert.deepEqual(await applyUndo(changes, root, plan, new Set()), { undone: 4, skipped: 0 });
  assert.equal(await exists(path.join(root, 'added.txt')), false);
  assert.equal(await readFile(path.join(root, 'changed.txt'), 'utf8'), 'keep 1\nold 2\nkeep 3\n');
  assert.equal(await readFile(path.join(root, 'deleted.txt'), 'utf8'), 'deleted line A\ndeleted line B\n');
  assert.equal(await readFile(path.join(root, 'moved_from.txt'), 'utf8'), 'move keep\nmove old\n');
  assert.equal(await exists(path.join(root, 'moved_to.txt')), false);
});

test('your later edit on the same lines is never overwritten; other files are still undone', async t => {
  const root = await folder(t); await writeFile(path.join(root, 'changed.txt'), 'keep 1\nMY OWN 2\nkeep 3\n');
  const changes = realChanges(root); const plan = await planUndo(changes, root);
  const changed = plan.entries.find(e => e.path === 'changed.txt')!; assert.equal(changed.ok, false); assert.match(changed.reason!, /changed again later/);
  assert.deepEqual(await applyUndo(changes, root, plan, new Set()), { undone: 3, skipped: 1 });
  assert.equal(await readFile(path.join(root, 'changed.txt'), 'utf8'), 'keep 1\nMY OWN 2\nkeep 3\n');
  assert.equal(await exists(path.join(root, 'deleted.txt')), true);
});

test('your later edit in OTHER lines is kept while the Codex lines are put back', async t => {
  const root = await folder(t); await writeFile(path.join(root, 'changed.txt'), 'my new first line\nkeep 1\nnew 2\nkeep 3\nmy last line\n');
  const changes = realChanges(root).filter(c => c.path.endsWith('changed.txt')); const plan = await planUndo(changes, root);
  await applyUndo(changes, root, plan, new Set());
  assert.equal(await readFile(path.join(root, 'changed.txt'), 'utf8'), 'my new first line\nkeep 1\nold 2\nkeep 3\nmy last line\n');
});

test('unticked files stay as they are; a change after the list was shown is refused', async t => {
  const root = await folder(t); const changes = realChanges(root); const plan = await planUndo(changes, root);
  const keep = plan.entries.find(e => e.path === 'changed.txt')!.key;
  await writeFile(path.join(root, 'added.txt'), 'edited while the dialog was open\n');
  await assert.rejects(applyUndo(changes, root, plan, new Set([keep])), StaleUndoError);
  const fresh = await planUndo(changes, root); await applyUndo(changes, root, fresh, new Set([keep]));
  assert.equal(await readFile(path.join(root, 'changed.txt'), 'utf8'), 'keep 1\nnew 2\nkeep 3\n', 'unticked file kept');
  assert.equal(await readFile(path.join(root, 'added.txt'), 'utf8'), 'edited while the dialog was open\n', 'a file changed after Codex created it is not deleted');
});

test('two messages changing the same file are undone in the right order; history order and status are respected', async t => {
  const root = await folder(t); const file = path.join(root, 'a.txt'); await writeFile(file, 'one\nTWO\nTHREE\n');
  const first: FileUpdateChange = { path: file, kind: { type: 'update', move_path: null }, diff: '@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n' };
  const second: FileUpdateChange = { path: file, kind: { type: 'update', move_path: null }, diff: '@@ -1,3 +1,3 @@\n one\n TWO\n-three\n+THREE\n' };
  const turn = (id: string, change: FileUpdateChange, status: 'completed' | 'failed' = 'completed') => ({ id, items: [{ type: 'fileChange', id: 'p' + id, changes: [change], status }] }) as unknown as Turn;
  const turns = [turn('t0', { path: file, kind: { type: 'add' }, diff: 'x' }, 'failed'), turn('t1', first), turn('t2', second)];
  assert.equal(changesFrom(turns, 't1').length, 2); assert.equal(changesFrom(turns, 't2').length, 1); assert.equal(changesFrom(turns, 'missing').length, 0);
  const all = changesFrom(turns, 't1'); await applyUndo(all, root, await planUndo(all, root), new Set());
  assert.equal(await readFile(file, 'utf8'), 'one\ntwo\nthree\n');
});

test('files outside the chat folder are never touched; create-then-delete needs nothing', async t => {
  const root = await folder(t); const outside = path.resolve(root, '..', 'outside.txt');
  const changes: FileUpdateChange[] = [
    { path: outside, kind: { type: 'add' }, diff: 'x\n' },
    { path: path.join(root, 'tmp.txt'), kind: { type: 'add' }, diff: 'temp\n' }, { path: path.join(root, 'tmp.txt'), kind: { type: 'delete' }, diff: 'temp\n' },
  ];
  const plan = await planUndo(changes, root);
  assert.deepEqual(plan.entries.map(e => [e.ok, e.reason ?? '']), [[false, 'Cannot undo: the file is outside this chat folder.']]);
});

test('reverse hunks: no newline at end, empty result, and a moved block that is not unique is refused', () => {
  assert.equal(reverseHunks('a\nB', '@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+B\n\\ No newline at end of file\n'), 'a\nb');
  assert.equal(reverseHunks('x\n', '@@ -0,0 +1 @@\n+x\n'), '');
  assert.equal(reverseHunks('z\nnew\nz\nnew\n', '@@ -5,1 +5,1 @@\n-old\n+new\n'), undefined);
});
