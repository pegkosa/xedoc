import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, chmod, rm, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { discoverCodex, resolveCodex } from '../src/backend/discovery';

test('discovery order is explicit setting, PATH, then npm; missing CLI explains separate installation', async () => {
  const root = await mkdtemp(resolve('.test-build/discovery-'));
  try {
    const folder = join(root, 'global/bin'); await mkdir(folder, { recursive: true });
    const global = join(folder, 'codex'); await writeFile(global, ''); await chmod(global, 0o755);
    const options = { home: root, npmPrefix: join(root, 'global'), path: '', platform: 'linux', arch: 'x64' };
    assert.deepEqual(await resolveCodex('', options), { path: global, source: 'npm' });
    const bin = join(root, 'codex'); await writeFile(bin, ''); await chmod(bin, 0o755);
    assert.deepEqual(await resolveCodex('', { ...options, path: root }), { path: bin, source: 'PATH' });
    assert.deepEqual(await resolveCodex(global, { ...options, path: root }), { path: global, source: 'setting' });
    await assert.rejects(discoverCodex(join(root, 'missing'), options), /codexPath/);
    await assert.rejects(discoverCodex('', { ...options, npmPrefix: join(root, 'missing') }), error => {
      assert.ok(error instanceof Error);
      for (const text of ['Codex CLI not found', 'npm install -g @openai/codex@0.173.0', 'Node.js', 'https://github.com/openai/codex/releases', 'IT team', 'Set Codex path', 'Try again']) assert.ok(error.message.includes(text), text);
      return true;
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('NOTE 9: an npm native executable wins over its node launcher, even without node or npm on PATH', async () => {
  const root = await mkdtemp(resolve('.test-build/native-discovery-'));
  try {
    const prefix = join(root, '.local/node');
    const packageRoot = join(prefix, 'lib/node_modules/@openai/codex');
    const native = join(packageRoot, 'node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex');
    await mkdir(join(prefix, 'bin'), { recursive: true }); await mkdir(join(packageRoot, 'bin'), { recursive: true }); await mkdir(join(native, '..'), { recursive: true });
    await writeFile(join(packageRoot, 'bin/codex.js'), '#!/usr/bin/env node\n');
    await writeFile(native, 'native'); await chmod(native, 0o755);
    const launcher = join(prefix, 'bin/codex'); await symlink(join(packageRoot, 'bin/codex.js'), launcher);
    const options = { home: root, npmPrefix: '', path: '', platform: 'linux', arch: 'x64' };
    assert.deepEqual(await resolveCodex('', options), { path: native, source: 'npm' });
    assert.equal(await discoverCodex('', { ...options, path: join(prefix, 'bin') }), native);
    assert.equal(await discoverCodex(launcher, options), native);
    const custom = join(prefix, 'bin/custom-codex'); await writeFile(custom, 'native custom'); await chmod(custom, 0o755);
    assert.equal(await discoverCodex(custom, options), custom);
    const standalone = join(root, 'standalone'); await mkdir(standalone); const standaloneBin = join(standalone, 'codex'); await writeFile(standaloneBin, 'native standalone'); await chmod(standaloneBin, 0o755);
    assert.equal(await discoverCodex('', { ...options, path: standalone }), standaloneBin);
  } finally { await rm(root, { recursive: true, force: true }); }
});
