import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { exportState, exportStateSync, importState, migrationFile, NEW_EXTENSION_ID, OLD_EXTENSION_ID, type Memento } from '../src/migration';

class MapMemento implements Memento {
  constructor(readonly values = new Map<string, unknown>()) {}
  keys(): readonly string[] { return [...this.values.keys()]; }
  get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
  async update(key: string, value: unknown): Promise<void> { if (value === undefined) this.values.delete(key); else this.values.set(key, structuredClone(value)); }
}
const state = (entries: Record<string, unknown> = {}) => new MapMemento(new Map(Object.entries(entries)));

test('the old id exports its saved data privately; windows of other folders add their own drafts', async () => {
  const home = await mkdtemp(join(tmpdir(), 'xedoc-migration-'));
  try {
    const global = state({ pinnedChats: ['a', 'b'], 'xedoc.usage.v1': { turns: [1] } });
    assert.equal(await exportState({ extensionId: OLD_EXTENSION_ID, globalState: global, workspaceState: state({ attachmentDrafts: { a: [1] } }), workspaceKey: 'file:///one' }, home), true);
    assert.equal(exportStateSync({ extensionId: OLD_EXTENSION_ID, globalState: global, workspaceState: state({ queuedDrafts: { b: ['x'] } }), workspaceKey: 'file:///two' }, home), true);
    const file = migrationFile(home); const data = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(data.global, { pinnedChats: ['a', 'b'], 'xedoc.usage.v1': { turns: [1] } });
    assert.deepEqual(Object.keys(data.workspaces).sort(), ['file:///one', 'file:///two']);
    if (process.platform !== 'win32') { assert.equal((await stat(file)).mode & 0o777, 0o600); assert.equal((await stat(dirname(file))).mode & 0o777, 0o700); }
    assert.equal(await exportState({ extensionId: NEW_EXTENSION_ID, globalState: global, workspaceState: state() }, home), false, 'the new id never exports');
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('the new id imports once, never overwrites what it saved itself, and each folder gets its own drafts', async () => {
  const home = await mkdtemp(join(tmpdir(), 'xedoc-migration-'));
  try {
    await exportState({ extensionId: OLD_EXTENSION_ID, globalState: state({ pinnedChats: ['a'], chatPreferences: { a: { stepsView: 'detailed' } }, usageZone: 'local' }), workspaceState: state({ attachmentDrafts: { a: [1] } }), workspaceKey: 'file:///one' }, home);
    const global = state({ usageZone: 'utc' }); const one = state();
    assert.deepEqual(await importState({ extensionId: NEW_EXTENSION_ID, globalState: global, workspaceState: one, workspaceKey: 'file:///one' }, home), { global: 2, workspace: 1 });
    assert.deepEqual(global.get('pinnedChats'), ['a']); assert.equal(global.get('usageZone'), 'utc', 'a value the new id saved itself wins');
    assert.deepEqual(one.get('attachmentDrafts'), { a: [1] });
    global.values.set('pinnedChats', []);
    assert.deepEqual(await importState({ extensionId: NEW_EXTENSION_ID, globalState: global, workspaceState: one, workspaceKey: 'file:///one' }, home), { global: 0, workspace: 0 }, 'only once');
    assert.deepEqual(global.get('pinnedChats'), [], 'a later change (unpin all) is not undone');
    const other = state();
    assert.deepEqual(await importState({ extensionId: NEW_EXTENSION_ID, globalState: global, workspaceState: other, workspaceKey: 'file:///other' }, home), { global: 0, workspace: 0 }, 'a folder without exported drafts');
    assert.deepEqual(await importState({ extensionId: OLD_EXTENSION_ID, globalState: state(), workspaceState: state() }, home), { global: 0, workspace: 0 }, 'the old id never imports');
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('no export or a damaged file changes nothing and is tried again at the next start', async () => {
  const home = await mkdtemp(join(tmpdir(), 'xedoc-migration-'));
  try {
    const global = state();
    assert.deepEqual(await importState({ extensionId: NEW_EXTENSION_ID, globalState: global, workspaceState: state() }, home), { global: 0, workspace: 0 });
    await mkdir(dirname(migrationFile(home)), { recursive: true }); await writeFile(migrationFile(home), '{broken');
    assert.deepEqual(await importState({ extensionId: NEW_EXTENSION_ID, globalState: global, workspaceState: state() }, home), { global: 0, workspace: 0 });
    assert.deepEqual(global.keys(), [], 'nothing is marked as imported');
    await exportState({ extensionId: OLD_EXTENSION_ID, globalState: state({ pinnedChats: ['late'] }), workspaceState: state() }, home);
    assert.deepEqual((await importState({ extensionId: NEW_EXTENSION_ID, globalState: global, workspaceState: state() }, home)).global, 1);
    assert.deepEqual(global.get('pinnedChats'), ['late']);
  } finally { await rm(home, { recursive: true, force: true }); }
});
