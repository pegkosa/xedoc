import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { CheckpointStore, StaleCheckpointPreviewError } from '../src/engine/checkpoints';

const exec = promisify(execFile);
// Non-Git fixtures must not discover the containing project's read-only .git.
process.env.GIT_CEILING_DIRECTORIES = path.resolve('.test-build');
async function git(cwd: string, ...args: string[]): Promise<string> { return (await exec('git', args, { cwd })).stdout; }
async function fixture(t: { after(fn: () => Promise<void>): void }, withGit = true) {
  await mkdir('.test-build', { recursive: true });
  const base = await mkdtemp(path.resolve('.test-build/checkpoints-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'workspace'); await mkdir(root);
  if (withGit) {
    await git(root, 'init', '-q'); await git(root, 'config', 'user.name', 'Test'); await git(root, 'config', 'user.email', 'test@example.invalid');
    await writeFile(path.join(root, 'tracked.txt'), 'committed\n');
    await git(root, 'add', '.'); await git(root, 'commit', '-qm', 'Initial');
  }
  const storageRoot = path.join(base, 'storage');
  const store = await CheckpointStore.open({ workspaceRoot: root, storageRoot });
  return { root, base, store, storageRoot };
}

test('Git checkpoint preserves staged/unstaged/untracked/hidden files without touching index, branch or stash', async t => {
  const { root, store } = await fixture(t);
  await writeFile(path.join(root, 'tracked.txt'), 'staged\n'); await git(root, 'add', 'tracked.txt');
  await writeFile(path.join(root, 'tracked.txt'), 'working\n');
  await writeFile(path.join(root, '.hidden'), 'hidden contents');
  await mkdir(path.join(root, 'new')); await writeFile(path.join(root, 'new/file\nwith-tab\t.bin'), Buffer.from([0, 255, 3]));
  await writeFile(path.join(root, '.gitignore'), 'ignored\n'); await writeFile(path.join(root, 'ignored'), 'not included');
  const index = await readFile(path.join(root, '.git/index')); const indexTime = (await lstat(path.join(root, '.git/index'))).mtimeMs;
  const head = await git(root, 'rev-parse', 'HEAD'); const stash = await git(root, 'stash', 'list'); const branch = await git(root, 'symbolic-ref', 'HEAD');
  const cp = await store.create({ threadId: 'thread/unsafe', turnId: '../../turn' });
  assert.ok(cp.git?.ref.startsWith('refs/xedoc/checkpoints/'));
  assert.deepEqual(Object.keys(cp.files), ['.gitignore', '.hidden', 'new/file\nwith-tab\t.bin', 'tracked.txt']);
  assert.equal(await git(root, 'show', `${cp.git!.ref}:tracked.txt`), 'working\n');
  await writeFile(path.join(root, 'tracked.txt'), 'turn result'); await unlink(path.join(root, '.hidden'));
  await writeFile(path.join(root, 'added-by-turn'), 'new'); await store.finishTurn(cp.id);
  const preview = await store.preview(cp.id);
  assert.deepEqual(preview.files.map(file => [file.path, file.changedAfterTurn]), [['.hidden', false], ['added-by-turn', false], ['tracked.txt', false]]);
  await store.restore(cp.id, { preview });
  assert.equal(await readFile(path.join(root, 'tracked.txt'), 'utf8'), 'working\n');
  assert.equal(await readFile(path.join(root, '.hidden'), 'utf8'), 'hidden contents');
  assert.equal(await readFile(path.join(root, 'ignored'), 'utf8'), 'not included');
  assert.deepEqual(await readFile(path.join(root, 'new/file\nwith-tab\t.bin')), Buffer.from([0, 255, 3]));
  assert.equal(await git(root, 'rev-parse', 'HEAD'), head); assert.equal(await git(root, 'symbolic-ref', 'HEAD'), branch); assert.equal(await git(root, 'stash', 'list'), stash);
  assert.deepEqual(await readFile(path.join(root, '.git/index')), index); assert.equal((await lstat(path.join(root, '.git/index'))).mtimeMs, indexTime);
});

test('checkpoint supports unborn repositories, staged ignored files and exact CRLF bytes', async t => {
  const { root, store } = await fixture(t);
  await writeFile(path.join(root, '.gitignore'), 'forced\n'); await writeFile(path.join(root, 'forced'), 'kept\r\n');
  await git(root, 'add', '-f', 'forced');
  await git(root, 'config', 'core.autocrlf', 'true');
  const cp = await store.create({ threadId: 'thread', turnId: 'one' });
  await writeFile(path.join(root, 'forced'), 'changed');
  await store.restore(cp.id, { preview: await store.preview(cp.id) });
  assert.equal(await readFile(path.join(root, 'forced'), 'utf8'), 'kept\r\n');
  const unborn = path.join(root, 'unborn'); await mkdir(unborn); await git(unborn, 'init', '-q');
  await writeFile(path.join(unborn, 'only.txt'), 'untracked');
  const unbornStore = await CheckpointStore.open({ workspaceRoot: unborn, storageRoot: path.join(root, '..', 'unborn-storage') });
  const first = await unbornStore.create({ threadId: 'empty', turnId: 'one' });
  assert.equal(await git(unborn, 'show', `${first.git!.ref}:only.txt`), 'untracked');
  await assert.rejects(readFile(path.join(unborn, '.git/index')), { code: 'ENOENT' });
});

test('checkpoint of a Git subfolder never includes or rewinds sibling files', async t => {
  const { root, storageRoot } = await fixture(t);
  const nested = path.join(root, 'nested'); await mkdir(nested); await writeFile(path.join(nested, 'file'), 'before');
  const store = await CheckpointStore.open({ workspaceRoot: nested, storageRoot });
  const cp = await store.create({ threadId: 'thread', turnId: 'subfolder' });
  assert.deepEqual(Object.keys(cp.files), ['file']);
  await writeFile(path.join(root, 'tracked.txt'), 'sibling user edit'); await writeFile(path.join(nested, 'file'), 'after');
  await store.restore(cp.id, { preview: await store.preview(cp.id) });
  assert.equal(await readFile(path.join(root, 'tracked.txt'), 'utf8'), 'sibling user edit');
  assert.equal(await readFile(path.join(nested, 'file'), 'utf8'), 'before');
});

test('later edits are warned and skipped, and stale previews refuse all writes', async t => {
  const { root, store } = await fixture(t);
  await writeFile(path.join(root, 'other'), 'before');
  const cp = await store.create({ threadId: 'thread', turnId: 'turn' });
  await writeFile(path.join(root, 'tracked.txt'), 'agent'); await writeFile(path.join(root, 'other'), 'agent'); await store.finishTurn(cp.id);
  await writeFile(path.join(root, 'tracked.txt'), 'later user edit');
  const preview = await store.preview(cp.id);
  assert.equal(preview.files.find(file => file.path === 'tracked.txt')!.changedAfterTurn, true);
  assert.equal(preview.files.find(file => file.path === 'other')!.changedAfterTurn, false);
  await writeFile(path.join(root, 'other'), 'changed during confirmation');
  await assert.rejects(store.restore(cp.id, { preview }), StaleCheckpointPreviewError);
  assert.equal(await readFile(path.join(root, 'tracked.txt'), 'utf8'), 'later user edit');
  assert.equal(await readFile(path.join(root, 'other'), 'utf8'), 'changed during confirmation');
  const result = await store.restore(cp.id, { preview: await store.preview(cp.id), skip: ['tracked.txt'] });
  assert.deepEqual(result.skipped, ['tracked.txt']); assert.equal(await readFile(path.join(root, 'tracked.txt'), 'utf8'), 'later user edit');
  assert.equal(await readFile(path.join(root, 'other'), 'utf8'), 'before');
});

test('non-Git copies survive reload and rewind later turns, renames, deletions and creations', async t => {
  const { root, storageRoot, store } = await fixture(t, false);
  await mkdir(path.join(root, 'dir')); await writeFile(path.join(root, 'dir/original'), 'before');
  const old = await store.create({ threadId: 'thread', turnId: 'one' });
  await rename(path.join(root, 'dir/original'), path.join(root, 'dir/renamed')); await store.finishTurn(old.id);
  const newer = await store.create({ threadId: 'thread', turnId: 'two' });
  await unlink(path.join(root, 'dir/renamed')); await writeFile(path.join(root, 'new'), 'turn two'); await store.finishTurn(newer.id);
  const reopened = await CheckpointStore.open({ workspaceRoot: root, storageRoot });
  assert.equal((await reopened.list('thread')).length, 2);
  const preview = await reopened.preview(old.id);
  assert.deepEqual(preview.files.map(file => file.path), ['dir/original', 'new']);
  await reopened.restore(old.id, { preview });
  assert.equal(await readFile(path.join(root, 'dir/original'), 'utf8'), 'before');
  await assert.rejects(lstat(path.join(root, 'new')), { code: 'ENOENT' });
});

test('non-Git shared copies are private and storage inside the workspace excludes itself', async t => {
  const { root } = await fixture(t, false);
  await writeFile(path.join(root, 'file'), 'baseline');
  const storageRoot = path.join(root, '.checkpoints');
  const store = await CheckpointStore.open({ workspaceRoot: root, storageRoot });
  const one = await store.create({ threadId: 'thread', turnId: 'one' });
  const two = await store.create({ threadId: 'thread', turnId: 'two' });
  assert.deepEqual(Object.keys(one.files), ['file']); assert.deepEqual(Object.keys(two.files), ['file']);
  const [folder] = await readdir(storageRoot); const directory = path.join(storageRoot, folder!);
  assert.equal((await readdir(path.join(directory, 'copies'))).length, 1);
  assert.equal((await lstat(path.join(directory, `${one.id}.json`))).mode & 0o777, 0o600);
  assert.equal((await lstat(directory)).mode & 0o777, 0o700);
});

test('symlinks and executable bits round trip without writing through links', async t => {
  const { root, base, store } = await fixture(t);
  const outside = path.join(base, 'outside'); await writeFile(outside, 'outside safe');
  await writeFile(path.join(root, 'run.sh'), '#!/bin/sh\n'); await chmod(path.join(root, 'run.sh'), 0o755);
  await symlink('../outside', path.join(root, 'link'));
  const cp = await store.create({ threadId: 'thread', turnId: 'links' });
  await chmod(path.join(root, 'run.sh'), 0o644); await unlink(path.join(root, 'link')); await writeFile(path.join(root, 'link'), 'turn');
  await unlink(path.join(root, 'tracked.txt')); await symlink(outside, path.join(root, 'tracked.txt'));
  await store.restore(cp.id, { preview: await store.preview(cp.id) });
  assert.equal((await lstat(path.join(root, 'run.sh'))).mode & 0o777, 0o755);
  assert.equal(await readlink(path.join(root, 'link')), '../outside');
  assert.equal(await readFile(path.join(root, 'tracked.txt'), 'utf8'), 'committed\n');
  assert.equal(await readFile(outside, 'utf8'), 'outside safe');
});

test('rewind refuses to traverse a later symlink when its removal is skipped', async t => {
  const { root, base, store } = await fixture(t);
  await mkdir(path.join(root, 'dir')); await writeFile(path.join(root, 'dir/file'), 'before');
  const cp = await store.create({ threadId: 'thread', turnId: 'safe' });
  await rm(path.join(root, 'dir'), { recursive: true });
  await mkdir(path.join(base, 'external')); await writeFile(path.join(base, 'external/file'), 'external safe');
  await symlink(path.join(base, 'external'), path.join(root, 'dir'));
  const preview = await store.preview(cp.id);
  await assert.rejects(store.restore(cp.id, { preview, skip: ['dir'] }), /blocked/);
  assert.equal(await readFile(path.join(base, 'external/file'), 'utf8'), 'external safe');
  await store.restore(cp.id, { preview });
  assert.equal(await readFile(path.join(root, 'dir/file'), 'utf8'), 'before');
});

test('file-directory transitions round trip and dependent skips cause no writes', async t => {
  const { root, store } = await fixture(t, false);
  await writeFile(path.join(root, 'wasFile'), 'before file'); await mkdir(path.join(root, 'wasDir')); await writeFile(path.join(root, 'wasDir/file'), 'before dir');
  const cp = await store.create({ threadId: 'thread', turnId: 'types' });
  await unlink(path.join(root, 'wasFile')); await mkdir(path.join(root, 'wasFile')); await writeFile(path.join(root, 'wasFile/child'), 'later');
  await rm(path.join(root, 'wasDir'), { recursive: true }); await writeFile(path.join(root, 'wasDir'), 'later file');
  const preview = await store.preview(cp.id);
  await assert.rejects(store.restore(cp.id, { preview, skip: ['wasFile/child'] }), /skipped or ignored/);
  assert.equal(await readFile(path.join(root, 'wasDir'), 'utf8'), 'later file');
  await store.restore(cp.id, { preview });
  assert.equal(await readFile(path.join(root, 'wasFile'), 'utf8'), 'before file'); assert.equal(await readFile(path.join(root, 'wasDir/file'), 'utf8'), 'before dir');
});

test('cleanup removes only expired private refs and copies, preserving user stash and retained checkpoints', async t => {
  const { root, store } = await fixture(t);
  await writeFile(path.join(root, 'tracked.txt'), 'user stash'); await git(root, 'stash', 'push', '-qm', 'User stash');
  const stash = await git(root, 'stash', 'list'); const head = await git(root, 'rev-parse', 'HEAD');
  const old = await store.create({ threadId: 'thread', turnId: 'old', now: new Date('2026-11-01Z') });
  const keep = await store.create({ threadId: 'thread', turnId: 'keep', now: new Date('2026-12-02Z') });
  assert.deepEqual(await store.cleanup(7, new Date('2026-12-03Z')), [old.id]);
  assert.deepEqual((await store.list()).map(cp => cp.id), [keep.id]);
  await assert.rejects(git(root, 'rev-parse', '--verify', old.git!.ref));
  assert.equal((await git(root, 'rev-parse', '--verify', keep.git!.ref)).trim(), keep.git!.commit);
  assert.equal(await git(root, 'stash', 'list'), stash); assert.equal(await git(root, 'rev-parse', 'HEAD'), head);
  await assert.rejects(store.cleanup(0), /positive/);
});

test('duplicate create and finish events preserve original state and pending keys bind to server turn ids', async t => {
  const { root, store } = await fixture(t);
  const cp = await store.create({ threadId: 'thread', turnId: 'pending' });
  await writeFile(path.join(root, 'tracked.txt'), 'turn result');
  const duplicate = await store.create({ threadId: 'thread', turnId: 'pending' }); assert.deepEqual(duplicate.files, cp.files);
  const bound = await store.bindTurn(cp.id, 'server/turn'); assert.equal(bound.turnId, 'server/turn');
  await assert.rejects(git(root, 'rev-parse', '--verify', cp.git!.ref)); assert.equal((await git(root, 'rev-parse', bound.git!.ref)).trim(), bound.git!.commit);
  await store.finishTurn(cp.id); await writeFile(path.join(root, 'tracked.txt'), 'user edit'); await store.finishTurn(cp.id);
  assert.equal((await store.preview(cp.id)).files[0]!.changedAfterTurn, true);
  await assert.rejects(store.preview('../escape'), /Invalid checkpoint/);
});

test('copy cleanup retains shared content until its final checkpoint expires', async t => {
  const { root, storageRoot, store } = await fixture(t, false);
  await writeFile(path.join(root, 'file'), 'shared');
  const old = await store.create({ threadId: 'thread', turnId: 'old', now: new Date('2026-11-01Z') });
  const keep = await store.create({ threadId: 'thread', turnId: 'new', now: new Date('2026-12-02Z') });
  const [folder] = await readdir(storageRoot); const copies = path.join(storageRoot, folder!, 'copies');
  await store.cleanup(7, new Date('2026-12-03Z')); assert.equal((await readdir(copies)).length, 1);
  await writeFile(path.join(root, 'file'), 'changed'); await store.restore(keep.id, { preview: await store.preview(keep.id) }); assert.equal(await readFile(path.join(root, 'file'), 'utf8'), 'shared');
  assert.deepEqual(await store.cleanup(7, new Date('2027-01-01Z')), [keep.id]); assert.deepEqual(await readdir(copies), []);
  await assert.rejects(store.preview(old.id), { code: 'ENOENT' });
});

test('ordinary filenames matching Object.prototype survive manifest reload and remain removable', async t => {
  const { root, storageRoot, store } = await fixture(t, false);
  const empty = await store.create({ threadId: 'thread', turnId: 'empty' });
  for (const name of ['toString', 'constructor', '__proto__']) await writeFile(path.join(root, name), name);
  const reopened = await CheckpointStore.open({ workspaceRoot: root, storageRoot });
  const preview = await reopened.preview(empty.id);
  assert.ok(preview.files.every(file => file.change === 'added'));
  const populated = await reopened.create({ threadId: 'thread', turnId: 'populated' });
  await reopened.restore(empty.id, { preview }); assert.deepEqual(await readdir(root), []);
  await reopened.restore(populated.id, { preview: await reopened.preview(populated.id) });
  for (const name of ['toString', 'constructor', '__proto__']) assert.equal(await readFile(path.join(root, name), 'utf8'), name);
});

test('Git checkpoint writes disable reference hooks and cleanup never dereferences private symbolic refs', async t => {
  const { root, store } = await fixture(t);
  const hook = path.join(root, '.git/hooks/reference-transaction');
  await writeFile(hook, '#!/bin/sh\nprintf ran > hook-ran\n'); await chmod(hook, 0o755);
  const cp = await store.create({ threadId: 'thread', turnId: 'hook', now: new Date('2026-11-01Z') });
  await assert.rejects(lstat(path.join(root, 'hook-ran')), { code: 'ENOENT' });
  await git(root, 'update-ref', 'refs/heads/user-branch', cp.git!.commit);
  await git(root, 'symbolic-ref', cp.git!.ref, 'refs/heads/user-branch');
  await unlink(path.join(root, 'hook-ran'));
  await store.cleanup(1, new Date('2026-12-03Z'));
  assert.equal((await git(root, 'rev-parse', 'refs/heads/user-branch')).trim(), cp.git!.commit);
  await assert.rejects(git(root, 'symbolic-ref', cp.git!.ref));
  await assert.rejects(lstat(path.join(root, 'hook-ran')), { code: 'ENOENT' });
});

test('corrupt manifests fail before restore and cannot escape the working folder or defeat retention', async t => {
  const { root, storageRoot, store } = await fixture(t, false);
  await writeFile(path.join(root, 'file'), 'before');
  const cp = await store.create({ threadId: 'thread', turnId: 'corruption' });
  const [folder] = await readdir(storageRoot); const manifest = path.join(storageRoot, folder!, `${cp.id}.json`);
  for (const patch of [{ createdAt: 'bad' }, { files: [] }, { threadId: null }, { files: { '../escape': cp.files.file } }]) {
    await writeFile(manifest, JSON.stringify({ ...cp, ...patch }));
    await assert.rejects(store.preview(cp.id), /Invalid checkpoint|Checkpoint path/);
    assert.equal(await readFile(path.join(root, 'file'), 'utf8'), 'before');
  }
});

test('directory-to-file restore refuses hidden Git metadata and newly ignored files before all writes', async t => {
  const { root, store } = await fixture(t);
  await writeFile(path.join(root, 'block'), 'before');
  const cp = await store.create({ threadId: 'thread', turnId: 'blockers' });
  await unlink(path.join(root, 'block')); await mkdir(path.join(root, 'block'));
  await mkdir(path.join(root, 'block/.git'));
  await assert.rejects(store.restore(cp.id, { preview: await store.preview(cp.id) }), /protected metadata/);
  await rm(path.join(root, 'block/.git'), { recursive: true });
  await writeFile(path.join(root, 'block/ignored'), 'user file'); await writeFile(path.join(root, '.gitignore'), 'block/ignored\n');
  await assert.rejects(store.restore(cp.id, { preview: await store.preview(cp.id) }), /skipped or ignored/);
  assert.equal(await readFile(path.join(root, 'block/ignored'), 'utf8'), 'user file');
});

test('a linked Git worktree keeps its own index and branch unchanged', async t => {
  const { root, base, storageRoot } = await fixture(t);
  const linked = path.join(base, 'linked');
  await git(root, 'worktree', 'add', '-qb', 'linked-test', linked);
  await writeFile(path.join(linked, 'tracked.txt'), 'linked working tree');
  const indexPath = (await git(linked, 'rev-parse', '--git-path', 'index')).trim();
  const index = await readFile(indexPath); const head = await git(linked, 'rev-parse', 'HEAD');
  const store = await CheckpointStore.open({ workspaceRoot: linked, storageRoot });
  const cp = await store.create({ threadId: 'thread', turnId: 'linked' });
  await writeFile(path.join(linked, 'tracked.txt'), 'turn changed');
  await store.restore(cp.id, { preview: await store.preview(cp.id) });
  assert.equal(await readFile(path.join(linked, 'tracked.txt'), 'utf8'), 'linked working tree');
  assert.deepEqual(await readFile(indexPath), index); assert.equal(await git(linked, 'rev-parse', 'HEAD'), head);
  assert.equal((await git(linked, 'symbolic-ref', 'HEAD')).trim(), 'refs/heads/linked-test');
  assert.equal(await readFile(path.join(root, 'tracked.txt'), 'utf8'), 'committed\n');
});

// 0.5.3: a real workspace can be a very large source tree with multi-GB git packs. A snapshot must refuse it
// quickly, before reading or copying any file, instead of failing with "File size ... is greater than 2 GiB".
test('snapshot refuses a huge folder fast: sparse 3 GB file, 2.5 GB .repo pack, no file read or copied', async t => {
  const { root, store, storageRoot } = await fixture(t, false);
  const { open } = await import('node:fs/promises');
  const sparse = async (file: string, size: number) => { await mkdir(path.dirname(file), { recursive: true }); const h = await open(file, 'w'); await h.truncate(size); await h.close(); };
  await mkdir(path.join(root, 'src'), { recursive: true });
  for (let i = 0; i < 50; i++) await writeFile(path.join(root, 'src', `f${i}.c`), `int f${i};\n`);
  await sparse(path.join(root, '.repo', 'project-objects', 'big.git', 'objects', 'pack', 'pack-1.pack'), 2_500_000_000);
  const { walkFiles, SnapshotTooLargeError } = await import('../src/engine/checkpointFiles');
  // .repo is skipped entirely, so the 2.5 GB pack alone does not stop a normal folder.
  assert.ok(!(await walkFiles(root, storageRoot)).some(name => name.startsWith('.repo/')));
  const ok = await store.create({ threadId: 'thread', turnId: 'small' });
  assert.equal(Object.keys(ok.files).length, 50);
  await sparse(path.join(root, 'build', 'image.wic'), 3_000_000_000);
  const started = Date.now();
  await assert.rejects(store.create({ threadId: 'thread', turnId: 'huge' }), (error: unknown) => error instanceof SnapshotTooLargeError && /image\.wic is larger than 50 MB/.test((error as Error).message));
  assert.ok(Date.now() - started < 1000, 'refusal must be fast');
  // Nothing of the big file was copied into the private storage.
  const copies = await readdir(path.join(storageRoot, (await readdir(storageRoot)).find(name => /^[a-f0-9]{64}$/.test(name))!, 'copies'));
  assert.equal(copies.length, 50);
});

test('walk stops at the file limit instead of walking a huge tree to the end', async t => {
  const { root, storageRoot } = await fixture(t, false);
  await mkdir(path.join(root, 'tree', 'deep'), { recursive: true });
  for (let i = 0; i < 30; i++) await writeFile(path.join(root, 'tree', 'deep', `n${i}`), 'x');
  const { walkFiles, SnapshotTooLargeError } = await import('../src/engine/checkpointFiles');
  await assert.rejects(walkFiles(root, storageRoot, 10), (error: unknown) => error instanceof SnapshotTooLargeError && /more than 10 files/.test((error as Error).message));
  assert.equal((await walkFiles(root, storageRoot, 100)).length, 30);
});
