import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { prepareHome, PRIVACY_OVERRIDES } from '../src/backend/home';
import { discoverCodex } from '../src/backend/discovery';
import { MODES } from '../src/chat/modes';
import { XEDOC_IDENTITY } from '../src/chat/service';
import { McpService } from '../src/backend/mcp';

async function main(): Promise<void> {
  const root = await mkdtemp(resolve('.test-build/runtime-')); const home = join(root, 'home'); const cwd = join(root, 'work'); await mkdir(cwd);
  const executable = await discoverCodex(process.env.CODEX_PATH);
  console.log(`Installed CLI: ${executable}`);
  const env = { ...process.env }; for (const key of Object.keys(env)) if (key.startsWith('CODEX_') || key === 'OPENAI_API_KEY') delete env[key];
  env.CODEX_HOME = home; env.PATH = process.platform === 'win32' ? process.env.PATH ?? '' : '/usr/bin:/bin';
  const client = new AppServerClient({ executable, args: ['app-server', ...PRIVACY_OVERRIDES.flatMap(value => ['-c', value])], env, cwd, timeoutMs: 20000 });
  client.on('serverRequest', request => client.rejectRequest((request as { id: string }).id, 'No interactive approvals in the runtime fixture.'));
  try {
    await prepareHome(home);
    await writeFile(join(home, 'config.toml'), (await readFile(join(home, 'config.toml'), 'utf8')) + `\n[mcp_servers.xedoc_fixture]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(resolve('tests/fake-mcp.mjs'))}]\n`);
    await client.start(); await client.request('thread/list', { limit: 1 });
    const globalMcp=new McpService(client);await globalMcp.refresh();
    const globalServer=[...globalMcp.servers.values()].find(server=>server.name==='xedoc_fixture');assert.ok(globalServer);
    assert.ok(JSON.stringify((await globalMcp.resource(globalServer.id,'xedoc-test://resource')).contents).includes('xedoc-resource-ok'));
    await globalMcp.reload();
    console.log('PASS global MCP inventory/resource/reload without creating or loading any chat.');
    const command = await client.request('command/exec', { command: [process.execPath, '-e', "process.stdout.write('xedoc-command-ok')"], cwd, sandboxPolicy: { type: 'dangerFullAccess' } });
    assert.equal(command.exitCode, 0, command.stderr); assert.equal(command.stdout, 'xedoc-command-ok');
    console.log('PASS real command/exec');
    // The native apply-patch dispatch is documented by the pinned upstream arg0
    // source. Run it through the real app-server command path, without inference.
    const patch = '*** Begin Patch\n*** Add File: patched.txt\n+patched by runtime fixture\n*** End Patch';
    const applied = await client.request('command/exec', { command: [executable, '--codex-run-as-apply-patch', patch], cwd, sandboxPolicy: { type: 'dangerFullAccess' } });
    assert.equal(applied.exitCode, 0, applied.stderr); assert.equal(await readFile(join(cwd, 'patched.txt'), 'utf8'), 'patched by runtime fixture\n');
    console.log('PASS native patch through real command/exec');
    let threadId = '';
    for (const mode of MODES) {
      const started = await client.request('thread/start', { cwd, ephemeral: true, developerInstructions: XEDOC_IDENTITY, sandbox: mode.sandbox, approvalPolicy: mode.approvalPolicy, approvalsReviewer: mode.reviewer });
      assert.equal(started.approvalPolicy, mode.approvalPolicy); assert.equal(started.approvalsReviewer, mode.reviewer); threadId = started.thread.id;
    }
    const mcp = await client.request('mcpServerStatus/list', { threadId, detail: 'full' });
    const fixture = mcp.data.find(server => server.name === 'xedoc_fixture'); assert.ok(fixture, 'MCP fixture not listed'); assert.ok(fixture.tools.echo, JSON.stringify(fixture));
    const resource = await client.request('mcpServer/resource/read', { threadId, server: 'xedoc_fixture', uri: 'xedoc-test://resource' });
    assert.ok(JSON.stringify(resource.contents).includes('xedoc-resource-ok'));
    const tool = await client.request('mcpServer/tool/call', { threadId, server: 'xedoc_fixture', tool: 'echo', arguments: { text: 'xedoc-tool-ok' } });
    assert.ok(!tool.isError); assert.ok(JSON.stringify(tool.content).includes('xedoc-tool-ok'));
    await client.request('config/mcpServer/reload', undefined);
    await globalMcp.refresh();
    console.log('PASS four modes, MCP stdio startup, inventory, resource read, tool call and reload. Zero inference/model turns.');
  } finally { await client.shutdown(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.stack : String(error)); process.exitCode = 1; });
