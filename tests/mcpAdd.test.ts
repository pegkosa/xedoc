import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mcpServerFromForm, splitCommandLine } from '../src/backend/mcpAdd';

test('0.7.5: a command line is split like a shell', () => {
  assert.deepEqual(splitCommandLine('npx -y @scope/server --dir "/my files" \'a b\' c\\ d'), ['npx', '-y', '@scope/server', '--dir', '/my files', 'a b', 'c d']);
  assert.deepEqual(splitCommandLine('  uvx   tool  '), ['uvx', 'tool']); assert.deepEqual(splitCommandLine(''), []);
  assert.deepEqual(splitCommandLine('echo ""'), ['echo', ''], 'an empty quoted argument is kept');
  assert.equal(splitCommandLine('node "open'), undefined, 'an open quote is an error');
});

test('0.7.5: the Add server form becomes Codex settings for a program or a web address', () => {
  assert.deepEqual(mcpServerFromForm({ name: 'docs', kind: 'stdio', command: 'npx -y docs-server', env: 'API_KEY=abc\n\nMODE=read' }, new Set()),
    { ok: true, name: 'docs', table: { command: 'npx', args: ['-y', 'docs-server'], env: { API_KEY: 'abc', MODE: 'read' } } });
  assert.deepEqual(mcpServerFromForm({ name: 'tool', command: 'tool' }, new Set()), { ok: true, name: 'tool', table: { command: 'tool' } });
  assert.deepEqual(mcpServerFromForm({ name: 'web', kind: 'http', url: ' https://mcp.example.test/mcp ', token: 'DOCS_TOKEN', headers: 'X-Team: blue' }, new Set()),
    { ok: true, name: 'web', table: { url: 'https://mcp.example.test/mcp', bearer_token_env_var: 'DOCS_TOKEN', http_headers: { 'X-Team': 'blue' } } });
});

test('0.7.5: wrong form values say what to fix, and in which field', () => {
  const error = (input: Record<string, string>, existing = new Set<string>()) => { const result = mcpServerFromForm(input, existing); return result.ok ? 'ok' : `${result.field}: ${result.error}`; };
  assert.match(error({ name: 'my server', command: 'x' }), /^name: Use letters/);
  assert.match(error({ name: 'docs', command: 'x' }, new Set(['docs'])), /^name: A server named docs already exists/);
  assert.match(error({ name: 'a', command: '   ' }), /^command: Enter the command/);
  assert.match(error({ name: 'a', command: 'node "x' }), /^command: A quote is not closed/);
  assert.match(error({ name: 'a', command: 'x', env: 'OK=1\nnot valid' }), /^env: Line 2/);
  assert.match(error({ name: 'a', kind: 'http', url: 'ftp://x' }), /^url: Enter a web address/);
  assert.match(error({ name: 'a', kind: 'http', url: 'not a url' }), /^url:/);
  assert.match(error({ name: 'a', kind: 'http', url: 'https://x.test', token: 'Bearer abc' }), /^token:/);
  assert.match(error({ name: 'a', kind: 'http', url: 'https://x.test', headers: 'no colon' }), /^headers: Line 1/);
});
