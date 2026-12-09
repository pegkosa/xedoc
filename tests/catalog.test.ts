import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { ChatCatalog } from '../src/chat/catalog';
import { catalogTree } from '../src/chat/catalogTree';
import { CODEX_PINNED_SECTION_ID } from '../src/chat/pins';

function fixture(): ChatCatalog { return new ChatCatalog(new AppServerClient({ executable: process.execPath, args: [resolve('tests/fake-server.mjs'), 'workflow'], timeoutMs: 3000 }), new Map(), new Map()); }

test('catalog groups, ordering, rename, fork, archive and delete use persisted protocol operations', async () => {
  const catalog = fixture();
  try {
    await catalog.refresh(); assert.equal(catalog.threads.size, 2);
    const section = await catalog.createSection('Group'); await catalog.updateSection(section.id, 'Renamed', { color: '#D97757', icon: 'code' });
    await catalog.move(['thread', 'other'], section.id); await catalog.move(['other'], section.id, 'thread');
    await catalog.refresh();
    assert.deepEqual([...catalog.threads.values()].filter(thread => thread.section?.id === section.id).map(thread => thread.id), ['other', 'thread']);
    await catalog.rename('thread', 'Custom title'); assert.equal(catalog.threads.get('thread')?.name, 'Custom title');
    const fork = await catalog.fork('thread'); assert.equal(fork.forkedFromId, 'thread');
    await catalog.archive(['thread'], true); assert.ok(catalog.archived.has('thread')); assert.ok(!catalog.threads.has('thread'));
    await catalog.archive(['thread'], false); assert.ok(catalog.threads.has('thread'));
    await catalog.deleteSection(section.id); assert.equal(catalog.threads.get('thread')?.section, null);
    // 0.5.5: Codex refuses to delete a chat while its fork exists; Xedoc reports it instead of failing, and deletes forks first.
    assert.deepEqual(await catalog.delete(['thread']), { deleted: [], blocked: [{ id: 'thread', forks: [fork.id] }] }); assert.ok(catalog.threads.has('thread'));
    assert.deepEqual(await catalog.delete(['thread', fork.id]), { deleted: [fork.id, 'thread'], blocked: [] }, 'the fork is deleted first, whatever the selection order');
    assert.ok(!catalog.threads.has('thread'));
  } finally { catalog.client.dispose(); }
});

test('search matches saved content when the indexed title does not contain the query', async () => {
  const catalog = fixture();
  try {
    await catalog.refresh(undefined, 'Saved history');
    assert.ok(catalog.searchMatches.has('thread')); assert.ok(catalog.searchMatches.has('other'));
    await catalog.refresh(['/workspace'], 'Saved history'); assert.ok(!catalog.threads.has('other'));
  } finally { catalog.client.dispose(); }
});

test('tree projection keeps pins first, global groups, other chats and collapsed-archive bucket last', async () => {
  const catalog = fixture();
  try {
    await catalog.refresh(); const section = await catalog.createSection('Group'); await catalog.move(['thread'], section.id);
    const nodes = catalogTree([...catalog.threads.values()], [], [section], ['thread'], [], true);
    assert.equal(nodes[0]?.kind, 'bucket'); assert.ok(nodes[0]?.kind === 'bucket' && nodes[0].bucket === 'pinned');
    assert.ok(nodes[1]?.kind === 'section' && nodes[1].count === 1 && nodes[1].children.length === 0);
    assert.ok(nodes.at(-1)?.kind === 'bucket');
    const multi = catalogTree([...catalog.threads.values()], [], [section], [], [{ name: 'One', path: '/workspace' }, { name: 'Two', path: '/elsewhere' }], false);
    assert.equal(multi.length, 2); assert.ok(multi.every(node => node.kind === 'workspace'));
    assert.ok(multi[1]?.kind === 'workspace' && !multi[1].children.some(node => node.kind === 'section'));
  } finally { catalog.client.dispose(); }
});

test('built-in sections always exist in both folder scopes, including empty workspaces', () => {
  const buckets = (nodes: ReturnType<typeof catalogTree>): string[] => nodes.filter(node => node.kind === 'bucket').map(node => node.kind === 'bucket' ? node.label : '');
  assert.deepEqual(buckets(catalogTree([], [], [], [], [], true)), ['Pinned', 'Other chats', 'Archived']);
  assert.deepEqual(buckets(catalogTree([], [], [], [], [{ name: 'Folder', path: '/workspace' }], false)), ['Pinned', 'Other chats', 'Archived']);
  const multi = catalogTree([], [], [], [], [{ name: 'One', path: '/one' }, { name: 'Two', path: '/two' }], false);
  for (const node of multi) { assert.equal(node.kind, 'workspace'); if (node.kind === 'workspace') assert.deepEqual(buckets(node.children), ['Pinned', 'Other chats', 'Archived']); }
});
test('reserved names cannot create or rename a user group into a built-in section', async () => {
  const catalog = fixture();
  try {
    for (const name of ['Pinned', 'Other chats', 'Archived', 'Ungrouped', 'Archived chats', ' pinned ']) await assert.rejects(catalog.createSection(name), /built-in/);
    const section = await catalog.createSection('Real group'); await assert.rejects(catalog.updateSection(section.id, 'Archived'), /built-in/);
  } finally { catalog.client.dispose(); }
});
test('built-in sections are protected by id; an ordinary Codex group with the same name can be deleted', async () => {
  const catalog = fixture();
  try {
    const group = (await catalog.client.request('threadSection/create', { name: 'Pinned' })).section;
    await catalog.refresh();
    assert.ok(!catalog.sections.has(CODEX_PINNED_SECTION_ID));
    await catalog.deleteSection(group.id);
    for (const id of ['pinned:*', 'other:/workspace', 'archived:*', CODEX_PINNED_SECTION_ID]) await assert.rejects(catalog.deleteSection(id), /built-in/);
    await assert.rejects(catalog.updateSection(CODEX_PINNED_SECTION_ID, 'Rename'), /built-in/);
  } finally { catalog.client.dispose(); }
});
