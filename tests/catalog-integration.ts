import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { discoverCodex } from '../src/backend/discovery';
import { ChatCatalog } from '../src/chat/catalog';
import { CODEX_PINNED_SECTION_ID } from '../src/chat/pins';
import { catalogTree } from '../src/chat/catalogTree';

async function main(): Promise<void> {
  const home = await mkdtemp(resolve('.test-build/catalog-home-'));
  const executable = await discoverCodex(process.env.CODEX_PATH);
  console.log(`Installed CLI: ${executable}`);
  const client = new AppServerClient({ executable, env: { ...process.env, CODEX_HOME: home }, timeoutMs: 30000 });
  const catalog = new ChatCatalog(client, new Map(), new Map());
  try {
    await catalog.refresh([process.cwd()]);
    const section = await catalog.createSection('Test group');
    await catalog.updateSection(section.id, 'Updated group', { color: '#D97757', icon: 'code' });
    const started = await client.request('thread/start', { cwd: process.cwd(), sandbox: 'read-only', approvalPolicy: 'on-request' });
    await catalog.rename(started.thread.id, 'Catalog test');
    await catalog.move([started.thread.id], section.id);
    const listed = await client.request('thread/list', { cwd: [process.cwd()], sectionId: section.id, sortKey: 'section_position', sortDirection: 'asc', searchTerm: 'Catalog' });
    assert.ok(Array.isArray(listed.data));
    await catalog.deleteSection(section.id);
    assert.ok(!catalog.sections.has(section.id));
    const rawSections = (await client.request('threadSection/list', {})).data;
    assert.ok(rawSections.some(section => section.id === CODEX_PINNED_SECTION_ID && section.name === 'Pinned'));
    assert.ok(!catalog.sections.has(CODEX_PINNED_SECTION_ID));
    // Probe the upstream protection only in this disposable profile, never in
    // a user's real home. A normal group with the same name is deletable.
    await assert.rejects(client.request('threadSection/delete', { sectionId: CODEX_PINNED_SECTION_ID }), /built-in pinned section cannot be deleted/);
    const sameName = (await client.request('threadSection/create', { name: 'Pinned' })).section;
    await catalog.deleteSection(sameName.id);
    assert.notEqual(sameName.id, CODEX_PINNED_SECTION_ID);
    const nodes = catalogTree([], [], rawSections, [], [], true);
    assert.ok(!nodes.some(node => node.kind === 'section' && node.section.id === CODEX_PINNED_SECTION_ID));
    console.log('PASS real id-based protection: reserved Pinned stays hidden; a same-named ordinary group can be deleted.');
    console.log('PASS real group CRUD, rename/move of an empty thread, section-position and cwd/search parameters. Persistent-history actions use fake-server tests; no model turn.');
  } finally { await client.shutdown(); await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
