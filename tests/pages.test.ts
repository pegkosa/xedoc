import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { accountContent } from '../src/ui/accountContent';

test('Account uses native sections, safe program details and backend-only key handling', () => {
  const html = accountContent({ signedIn: true, version: '0.173.0', keyHint: 'sk-••••••••1234', program: { source: 'setting', path: '/custom/<native>&codex' }, feedbackPolicyLocked: true }, { home: '/profile', configured: 5, running: 4 });
  for (const label of ['API key', 'Codex program', 'MCP servers', 'Usage', 'Sounds', 'sk-••••••••1234']) assert.ok(html.includes(label), label);
  assert.ok(html.includes('/custom/&lt;native&gt;&amp;codex')); assert.ok(!html.includes('<native>'));
  assert.ok(!html.includes('Ready when')); assert.ok(!html.includes('type="password"'));
  assert.ok(html.includes('data-setting="sound.enabled"')); assert.ok(html.includes('data-action="usage"'));
  const restored = accountContent({ signedIn: true, version: '0.172.0' }, { home: '/profile', configured: 0, running: 0 });
  assert.ok(restored.includes('API key is set')); assert.ok(restored.includes('Tested: 0.173.0'));
});
test('all pages and chats always use VS Code colours; old theme option removed', () => {
  const css = readFileSync('media/pages.css', 'utf8');
  assert.ok(!/#[\da-f]{3,8}\b|rgba?\(|linear-gradient/i.test(css));
  assert.ok(css.includes('--vscode-editor-background')); assert.ok(css.includes('--vscode-button-secondaryBackground'));
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(manifest.contributes.configuration.properties['xedoc.chatTheme'],undefined);
});
test('Activity Bar, view and original command ids and every menu reference stay stable', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')); const contributions = manifest.contributes;
  assert.equal(contributions.viewsContainers.activitybar[0].id, 'xedoc');
  assert.deepEqual(contributions.views.xedoc.map((view: { id: string }) => view.id), ['xedoc.chats', 'xedoc.mcp']);
  const ids = new Set<string>();
  for (const command of contributions.commands) { ids.add(command.command); assert.equal(command.category, 'Xedoc'); assert.ok(!command.title.startsWith('Xedoc:')); }
  const originalIds = ['newChat','openChat','refresh','account','sounds','setCodexPath','importMcp','search','clearSearch','rename','pin','unpin','archive','unarchive','delete','moveToGroup','fork','newGroup','renameGroup','groupAppearance','deleteGroup','mcpRefresh','mcpReload','mcpSettings','mcpSignIn','mcpToolDetails','mcpReadResource','toggleFolders','restart','stop','clearScreen','model','effort','mode','usage','mcpOpenPanel'];
  // 0.5.5: plural twins for the side-bar menu only ("Delete Chat" for one chat, "Delete Chats" for several); hidden from the palette.
  const pluralMenuTwins = ['archiveChats','unarchiveChats','deleteChats','moveChatsToGroup'];
  // 0.7.5: Import MCP servers from Claude.
  const added = ['importMcpClaude', 'voiceToggle', 'newQuickChat'];
  assert.deepEqual([...ids].sort(), [...originalIds, ...pluralMenuTwins, ...added].map(id => `xedoc.${id}`).sort());
  for (const twin of pluralMenuTwins) { assert.ok(contributions.menus.commandPalette.some((row: { command: string; when?: string }) => row.command === `xedoc.${twin}` && row.when === 'false'), twin + ' hidden from the palette'); assert.match(contributions.commands.find((row: { command: string }) => row.command === `xedoc.${twin}`).title, /Chats/); }
  for (const single of ['archive','unarchive','delete','moveToGroup']) assert.doesNotMatch(contributions.commands.find((row: { command: string }) => row.command === `xedoc.${single}`).title, /Chats/, 'one chat = singular words');
  for (const rows of Object.values(contributions.menus) as { command: string; when?: string }[][]) for (const row of rows) assert.ok(ids.has(row.command), row.command);
  for (const row of contributions.menus['view/item/context']) if (['xedoc.renameGroup', 'xedoc.groupAppearance', 'xedoc.deleteGroup'].includes(row.command)) assert.ok(row.when.endsWith('viewItem == xedoc.section'));
});

test('Account offers separate CLI installation, recovery and tested-list warnings', () => {
  const details = { home: '/profile', configured: 0, running: 0 };
  const missing = accountContent({ error: 'Codex CLI not found' }, details);
  for (const text of ['Codex CLI not found', 'npm install -g @openai/codex@0.173.0', 'Node.js', 'Official release page', 'IT team', 'Set Codex path', 'Try again']) assert.ok(missing.includes(text), text);
  for (const source of ['setting', 'PATH', 'npm'] as const) {
    const tested = accountContent({ version: '0.173.0', program: { path: '/codex', source } }, details);
    assert.ok(tested.includes(source));
    assert.ok(!tested.includes('This Codex version was not tested'));
  }
  const unknown = accountContent({ version: '0.174.0' }, details);
  assert.ok(unknown.includes('This Codex version was not tested with Xedoc; some features may not work'));
  assert.ok(unknown.includes('class="warning"'));
});

test('MCP Servers has one title refresh and a separate Open MCP panel icon, with no duplicate in-view row',async()=>{
  const {mcpSidebarContent}=await import('../src/ui/sidebarContent');const html=mcpSidebarContent([]);assert.ok(!html.includes('Open MCP panel'));assert.ok(!html.includes('mcp-actions'));assert.ok(!html.includes('mcpReload'));
  const manifest=JSON.parse(readFileSync('package.json','utf8'));const rows=manifest.contributes.menus['view/title'].filter((row:{when:string;group:string})=>row.when==='view == xedoc.mcp'&&row.group==='navigation');
  assert.deepEqual(rows.map((row:{command:string})=>row.command).sort(),['xedoc.mcpOpenPanel','xedoc.mcpRefresh']);
  const open=manifest.contributes.commands.find((command:{command:string})=>command.command==='xedoc.mcpOpenPanel');assert.equal(open.title,'MCP settings');assert.ok(open.icon);
  assert.ok(manifest.contributes.keybindings.some((binding:{command:string;args?:string;key:string})=>binding.command==='xedoc.search'&&binding.args==='inChat'&&binding.key==='ctrl+f'));
});
