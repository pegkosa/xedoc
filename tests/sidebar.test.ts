import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { designNow, designSidebar } from './designFixtures';
import { sidebarContent, mcpSidebarContent, sidebarGroups, relativeTime, threadContext, sidebarMove } from '../src/ui/sidebarContent';
import { CODEX_PINNED_SECTION_ID } from '../src/chat/pins';

test('sidebar sections, counts, scoped folders and nonempty Pinned follow the approved order', () => {
  const model = designSidebar();
  const groups = sidebarGroups(model);
  assert.deepEqual(groups.map(group => group.name), ['Pinned', 'Project documents', 'Misc', 'Ungrouped', 'Archived chats']);
  assert.deepEqual(groups.map(group => group.chats.length), [1,5,2,1,1]);
  model.chats[0]!.pinned = false; assert.ok(!sidebarGroups(model).some(group => group.kind === 'pinned'));
  model.sections.push({ id: CODEX_PINNED_SECTION_ID, name: 'Pinned' });
  assert.ok(!sidebarGroups(model).some(group => group.section?.id === CODEX_PINNED_SECTION_ID));
  model.chats.push({ ...model.chats[1]!, id: 'foreign', cwd: '/other' });
  assert.ok(!sidebarGroups(model).flatMap(group => group.chats).some(chat => chat.id === 'foreign'));
  model.allFolders = true; assert.ok(sidebarGroups(model).flatMap(group => group.chats).some(chat => chat.id === 'foreign'));
  model.allFolders = false;
  model.sections.push({ id: 'new-empty', name: 'New group' });
  assert.equal(sidebarGroups(model).find(group => group.section?.id === 'new-empty')?.chats.length, 0);
  model.folders.push({ name: 'Other', path: '/other' }); assert.equal(sidebarGroups(model).length, 2);
});
test('Pinned appears only with visible pinned chats in This folder and All folders, retaining built-in protection', () => {
  for (const allFolders of [false, true]) {
    const model = designSidebar(); model.allFolders = allFolders;
    model.chats.forEach(chat => { chat.pinned = false; });
    const foreign = { ...model.chats[0]!, id: 'foreign-pin', cwd: '/other', pinned: false };
    model.chats.push(foreign);
    const check = (count: number): void => {
      const groups = sidebarGroups(model); const pinned = groups.find(group => group.kind === 'pinned');
      assert.equal(!!pinned, count > 0);
      assert.equal(pinned?.chats.length ?? 0, count);
      assert.equal(pinned?.section, undefined, 'Pinned must remain virtual, without group-edit context');
      assert.ok(groups.some(group => group.kind === 'other'));
      assert.ok(groups.some(group => group.kind === 'archived'));
      const html = sidebarContent(model, {}, designNow);
      assert.equal(html.includes(`data-collapse="pinned:${allFolders ? '*' : '/workspace'}"`), count > 0);
    };
    check(0);
    foreign.pinned = true; check(allFolders ? 1 : 0);
    model.chats[0]!.pinned = true; check(allFolders ? 2 : 1);
    model.chats[1]!.pinned = true; check(allFolders ? 3 : 2);
    model.chats[0]!.pinned = false; model.chats[1]!.pinned = false; check(allFolders ? 1 : 0);
    foreign.pinned = false; check(0);
    model.chats[9]!.pinned = true; check(0); // Archived pins belong only to Archived.
  }
  const model = designSidebar(); model.chats[0]!.cwd = '/other';
  model.folders.push({ name: 'Other', path: '/other' });
  const roots = sidebarGroups(model);
  assert.ok(!roots[0]!.groups!.some(group => group.kind === 'pinned'));
  assert.equal(roots[1]!.groups!.find(group => group.kind === 'pinned')?.chats.length, 1);
});
test('status and active filters, server-assisted search and relative times use real values', () => {
  const model = designSidebar();
  for (const filter of ['running', 'waiting', 'error'] as const) { model.filter = filter; assert.equal(sidebarGroups(model).flatMap(group => group.chats).length, 1); }
  model.filter = 'all'; model.activeOnly = true; assert.deepEqual(sidebarGroups(model).flatMap(group => group.chats).map(chat => chat.id), ['chat-1']);
  model.activeOnly = false; model.query = 'history-only phrase'; model.chats[2]!.matchesSearch = true; assert.deepEqual(sidebarGroups(model).flatMap(group => group.chats).map(chat => chat.id), ['chat-2']);
  for (const [seconds, expected] of [[0,'now'],[660,'11m'],[39600,'11h'],[86400,'1d']] as const) assert.equal(relativeTime(designNow/1000-seconds, designNow), expected);
});
test('sidebar rendering has segmented scope controls, one-line filter, context actions and safe names', () => {
  const model = designSidebar(); model.chats[0]!.title = '<script>bad()</script>';
  const html = sidebarContent(model, {}, designNow);
  assert.match(sidebarContent({...model,account:{signedIn:false,busy:true}}, {}, designNow),/data-command="signIn" disabled aria-busy="true"/);
  assert.match(sidebarContent({...model,account:{signedIn:false,busy:false}}, {}, designNow),/data-command="signIn">Sign in/);
  for (const label of ['Settings','New chat','This folder','All folders','Filter chats','<span class="active-word">Active</span><span class="active-count">1</span>','New group','Ungrouped','Archived chats']) assert.ok(html.includes(label), label);
  assert.ok(!html.includes('id="section-mcp"')); assert.ok(mcpSidebarContent(model.servers).includes('Plans')); assert.ok(html.includes('data-folder="this" aria-pressed="true"'));
  assert.ok(html.includes('aria-multiselectable="true"')); assert.ok(html.includes('&lt;script&gt;')); assert.ok(!html.includes('<script>'));
  const context = threadContext(model.chats[1]!, ['chat-1','chat-2']);
  assert.deepEqual(context.xedocSelectedIds, ['chat-1','chat-2']); assert.equal(context.webviewSection, 'xedoc.thread');
  assert.deepEqual(threadContext(model.chats[1]!, ['chat-2']).xedocSelectedIds, ['chat-1']);
  const pkg = JSON.parse(readFileSync('package.json','utf8'));
  assert.equal(pkg.contributes.views.xedoc[0].type, 'webview'); assert.equal(pkg.contributes.views.xedoc[1].visibility, 'hidden'); assert.ok(!pkg.contributes.views.xedoc[1].when);
  for (const name of ['openChat','rename','pin','unpin','archive','unarchive','delete','moveToGroup','fork','renameGroup','groupAppearance','deleteGroup']) assert.ok(pkg.contributes.menus['webview/context'].some((row: {command: string}) => row.command === `xedoc.${name}`), name);
});

test('drag/drop validates real thread/group ids, rejects archives and cross-root drops, and preserves ordering', () => {
  const model = designSidebar();
  assert.deepEqual(sidebarMove({ids:['chat-1'],sectionId:'misc',cwd:'/workspace'},model), {ids:['chat-1'],sectionId:'misc',beforeThreadId:undefined});
  assert.equal(sidebarMove({ids:['chat-9'],sectionId:'misc'},model),undefined);
  assert.equal(sidebarMove({ids:['not-a-chat'],sectionId:null},model),undefined);
  assert.equal(sidebarMove({ids:['chat-1'],sectionId:CODEX_PINNED_SECTION_ID},model),undefined);
  assert.equal(sidebarMove({ids:['chat-1'],sectionId:'forged'},model),undefined);
  assert.equal(sidebarMove({ids:['chat-1'],sectionId:null,cwd:'/other'},model),undefined);
  assert.equal(sidebarMove({ids:['chat-1'],sectionId:'misc',beforeThreadId:'chat-2'},model),undefined);
  assert.equal(sidebarMove({ids:['chat-2'],sectionId:'documents',beforeThreadId:'chat-1'},model)?.beforeThreadId,'chat-1');
});

test('0.8.0: quick chats (no folder) are listed with the normal chats, can be pinned and grouped, and show a bolt', () => {
  const model = designSidebar(); const now = model.chats[0]!.updatedAt;
  const quick = { ...model.chats[0]!, id: 'g1', title: 'Explain callbacks in C', cwd: '/storage/general-chat', general: true, pinned: false, archived: false, sectionId: null, updatedAt: now + 5 };
  const pinned = { ...quick, id: 'g2', title: 'Pinned quick', pinned: true };
  const grouped = { ...quick, id: 'g3', title: 'Grouped quick', sectionId: model.sections[0]!.id };
  const old = { ...quick, id: 'g4', title: 'Old quick', archived: true };
  const groups = sidebarGroups({ ...model, chats: [...model.chats, quick, pinned, grouped, old] });
  const where = (id: string) => groups.find(group => group.chats.some(chat => chat.id === id))?.name;
  assert.deepEqual([where('g1'), where('g2'), where('g3'), where('g4')], ['Ungrouped', 'Pinned', model.sections[0]!.name, 'Archived chats']);
  assert.ok(!groups.some(group => group.name === 'Quick chats'), 'no separate group');
  assert.match(sidebarContent({ ...model, chats: model.chats.map(chat => ({ ...chat, status: 'idle' as const })) }), /<span class="active-dot" aria-hidden="true"><\/span><span class="active-word">Active<\/span><span class="active-count">0<\/span>/, 'grey dot at 0');
  const html = sidebarContent({ ...model, chats: [...model.chats, quick] });
  assert.match(html, /<span class="chat-name"><span class="quick-mark" title="Quick chat \(no folder\)"[^>]*>⚡️<\/span>Explain callbacks in C/);
});
