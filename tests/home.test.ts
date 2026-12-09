import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, rm, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { parse } from 'smol-toml';
import { prepareHome, xedocHome, importCandidates, importMcp } from '../src/backend/home';

test('Xedoc has its own home with private files and privacy defaults, keeping other configuration', async () => {
  const home = await mkdtemp(resolve('.test-build/profile-'));
  try {
    await writeFile(join(home, 'config.toml'), 'model = "keep-model"\n[analytics]\nenabled = true\n[otel]\nexporter = "statsig"\n');
    await prepareHome(home);
    const text = await readFile(join(home, 'config.toml'), 'utf8'); const config = JSON.parse(JSON.stringify(parse(text)));
    assert.equal(config.model, 'keep-model'); assert.deepEqual(config.analytics, { enabled: false }); assert.deepEqual(config.feedback, { enabled: false });
    assert.deepEqual(config.otel, { exporter: 'none', trace_exporter: 'none', metrics_exporter: 'none' });
    await prepareHome(home); assert.equal(await readFile(join(home, 'config.toml'), 'utf8'), text);
    if (process.platform !== 'win32') { assert.equal((await stat(home)).mode & 0o777, 0o700); assert.equal((await stat(join(home, 'config.toml'))).mode & 0o777, 0o600); }
    assert.equal(xedocHome('', '/user'), '/user/.xedoc'); assert.equal(xedocHome('~/custom', '/user'), '/user/custom'); assert.throws(() => xedocHome('relative'), /absolute/);
  } finally { await rm(home, { recursive: true, force: true }); }
});
test('MCP import copies only selected server values, keeps existing servers, never copies login or chats', async () => {
  const root = await mkdtemp(resolve('.test-build/import-')); const source = join(root, 'source'); const destination = join(root, 'xedoc');
  try {
    await mkdir(source); await prepareHome(destination);
    await writeFile(join(source, 'config.toml'), 'model="not-imported"\n[mcp_servers.first]\ncommand="tool"\nargs=["arg"]\n[mcp_servers.first.env]\nTOKEN="sensitive-server-setting"\n[mcp_servers.second]\nurl="https://example.test/mcp"\n');
    await writeFile(join(source, 'auth.json'), 'never copy this');
    assert.equal((await importCandidates(source, destination)).length, 2);
    assert.equal(await importMcp(source, destination, ['first']), 1);
    assert.equal(await importMcp(source, destination, ['first']), 0);
    const config = JSON.parse(JSON.stringify(parse(await readFile(join(destination, 'config.toml'), 'utf8'))));
    assert.deepEqual(config.mcp_servers, { first: { command: 'tool', args: ['arg'], env: { TOKEN: 'sensitive-server-setting' } } }); assert.equal(config.model, undefined);
    await assert.rejects(readFile(join(destination, 'auth.json')), /ENOENT/);
    const candidates = await importCandidates(source, destination); assert.equal(candidates.find(value => value.name === 'first')?.exists, true);
    await importMcp(source, destination, ['second']); assert.ok(parse(await readFile(join(destination, 'config.toml'), 'utf8')).mcp_servers);
  } finally { await rm(root, { recursive: true, force: true }); }
});
