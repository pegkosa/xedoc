import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { claudeDesktopConfig, claudeMcpServers, claudeToCodex, codexServerName } from '../src/backend/claudeImport';
import { appendMcpServers, configuredMcpNames } from '../src/backend/home';

test('0.7.5: server entries of Claude Code and Claude Desktop become Codex settings', () => {
  assert.deepEqual(claudeToCodex({ command: 'npx', args: ['-y', 'some-server'], env: { API_KEY: 'k1', HOME_DIR: '${HOME_DIR}' } }).table,
    { command: 'npx', args: ['-y', 'some-server'], env: { API_KEY: 'k1' }, env_vars: ['HOME_DIR'] }, '${NAME} passes the variable through');
  assert.deepEqual(claudeToCodex({ type: 'stdio', command: 'tool' }).table, { command: 'tool' });
  assert.deepEqual(claudeToCodex({ type: 'http', url: 'https://mcp.example.test/mcp', headers: { Authorization: 'Bearer ${DOCS_TOKEN}', 'X-Team': '${TEAM}', 'X-Mode': 'read' } }).table,
    { url: 'https://mcp.example.test/mcp', bearer_token_env_var: 'DOCS_TOKEN', http_headers: { 'X-Mode': 'read' }, env_http_headers: { 'X-Team': 'TEAM' } });
  assert.deepEqual(claudeToCodex({ type: 'sse', url: 'https://old.example.test/sse' }), { skip: 'SSE servers are not supported by Codex', summary: 'https://old.example.test/sse' });
  assert.equal(claudeToCodex({}).skip, 'No command or web address');
  assert.equal(claudeToCodex({ url: 'ftp://x' }).skip, 'No command or web address');
  assert.equal(claudeToCodex({ command: 'npx', args: ['-y', 'a b'] }).summary, 'npx -y a b');
});

test('0.7.5: names are valid for Codex, and Claude Desktop is found on every system', () => {
  assert.equal(codexServerName('My Server!'), 'My-Server'); assert.equal(codexServerName('docs_v2'), 'docs_v2'); assert.equal(codexServerName('***'), 'server');
  assert.equal(claudeDesktopConfig('/h', 'linux'), join('/h', '.config', 'Claude', 'claude_desktop_config.json'));
  assert.equal(claudeDesktopConfig('/h', 'darwin'), join('/h', 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'));
  assert.equal(claudeDesktopConfig('/h', 'win32', 'C:\\Users\\u\\AppData\\Roaming'), join('C:\\Users\\u\\AppData\\Roaming', 'Claude', 'claude_desktop_config.json'));
});

test('0.7.5: servers are read from this folder, the project file, the user and Claude Desktop; each name once, most specific first', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xedoc-import-'));
  try {
    const home = join(root, 'home'), folder = join(root, 'project');
    await mkdir(join(home, '.config', 'Claude'), { recursive: true }); await mkdir(folder);
    await writeFile(join(home, '.claude.json'), JSON.stringify({ numStartups: 3, mcpServers: { docs: { command: 'user-docs' }, web: { type: 'http', url: 'https://web.example.test/mcp' } },
      projects: { [folder]: { mcpServers: { docs: { command: 'folder-docs' } } }, '/other': { mcpServers: { other: { command: 'x' } } } } }));
    await writeFile(join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { team: { command: 'team-tool' }, old: { type: 'sse', url: 'https://old.example.test/sse' } } }));
    await writeFile(join(home, '.config', 'Claude', 'claude_desktop_config.json'), JSON.stringify({ mcpServers: { 'desk top': { command: 'desk' }, web: { command: 'not-used' } } }));
    const servers = await claudeMcpServers(home, [folder], 'linux');
    assert.deepEqual(servers.map(server => [server.name, server.source, server.skip ?? server.summary]), [
      ['docs', 'Claude Code · this folder', 'folder-docs'], ['team', 'Claude Code · .mcp.json', 'team-tool'], ['old', 'Claude Code · .mcp.json', 'SSE servers are not supported by Codex'],
      ['web', 'Claude Code', 'https://web.example.test/mcp'], ['desk-top', 'Claude Desktop', 'desk']]);
    assert.deepEqual(await claudeMcpServers(join(root, 'nobody'), [], 'linux'), [], 'no Claude Code or Claude Desktop settings: nothing found');
    await writeFile(join(folder, '.mcp.json'), '{broken'); await assert.rejects(claudeMcpServers(home, [folder], 'linux'), /not valid JSON/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('0.7.5: new servers are appended to config.toml; existing servers and settings are kept', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xedoc-append-'));
  try {
    await writeFile(join(root, 'config.toml'), '# mine\nmodel = "m"\n\n[mcp_servers.docs]\ncommand = "keep"\n');
    assert.equal(await appendMcpServers(root, { docs: { command: 'replace' }, team: { command: 'team-tool', args: ['-v'] } }), 1);
    const text = await readFile(join(root, 'config.toml'), 'utf8'); const data = parse(text) as { model: string; mcp_servers: Record<string, { command: string }> };
    assert.ok(text.startsWith('# mine\n')); assert.equal(data.model, 'm'); assert.equal(data.mcp_servers.docs!.command, 'keep'); assert.equal(data.mcp_servers.team!.command, 'team-tool');
    assert.deepEqual([...await configuredMcpNames(root)], ['docs', 'team']);
    assert.equal(await appendMcpServers(join(root, 'new-home'), { first: { url: 'https://a.example.test/mcp' } }), 1, 'a missing home is created');
  } finally { await rm(root, { recursive: true, force: true }); }
});
