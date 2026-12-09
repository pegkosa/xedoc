import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { prepareHome, PRIVACY_OVERRIDES } from '../src/backend/home';
import { discoverCodex, codexVersion } from '../src/backend/discovery';
import { isTestedCodexVersion } from '../src/backend/cli';
import { subAgentArgs, effectiveSubAgentLimit, SUB_AGENT_LIMIT_KEY, type MaxSubAgents } from '../src/backend/subAgents';

async function main(): Promise<void> {
  const executable = await discoverCodex(process.env.CODEX_PATH);
  console.log(`Installed CLI: ${executable}`);
  const version = await codexVersion(executable);
  assert.ok(isTestedCodexVersion(version));
  console.log(`Tested Codex CLI version: ${version}`);
  const home = await mkdtemp(resolve('.test-build/installed-home-'));
  await prepareHome(home);
  const originalConfig = await readFile(join(home,'config.toml'),'utf8');
  const client = new AppServerClient({ executable, args: ['app-server', ...PRIVACY_OVERRIDES.flatMap(value => ['-c', value]), ...subAgentArgs(3)], cwd: home, env: { ...process.env, PATH: '', CODEX_HOME: home }, timeoutMs: 30000 });
  try {
    assert.equal((await client.start()).codexHome, home);
    const result = await client.request('config/read', { includeLayers: false }); const config = result.config;
    assert.equal(effectiveSubAgentLimit(config),3);
    assert.equal(result.origins[SUB_AGENT_LIMIT_KEY]?.name.type,'sessionFlags');
    assert.equal(config.forced_login_method, 'api');
    assert.equal(config.analytics?.enabled, false);
    assert.deepEqual(config.feedback, { enabled: false });
    assert.equal((config.otel as { exporter?: string })?.exporter, 'none');
    assert.equal((config.otel as { trace_exporter?: string })?.trace_exporter, 'none');
    assert.equal((config.otel as { metrics_exporter?: string })?.metrics_exporter, 'none');
    assert.ok(Array.isArray((await client.request('mcpServerStatus/list', { detail: 'full' })).data));
    await client.request('config/mcpServer/reload', undefined);
    assert.equal((await client.request('account/read', { refreshToken: false })).account, null);
    assert.ok(Array.isArray((await client.request('thread/list', { limit: 1 })).data));
    console.log('PASS separately installed native CLI with empty PATH: initialize, isolated home/privacy config, API-key enforcement, MCP list/reload, account/read, thread/list. No key, node launcher or model turn.');
    await client.shutdown();
    for (const entry of [{choice:'Codex default',expected:null},{choice:1,expected:1},{choice:12,expected:12},{choice:3,expected:3,legacy:true}] as {choice:MaxSubAgents;expected:number|null;legacy?:boolean}[]) {
      const overrides=entry.legacy?['-c','agents.max_threads=3']:subAgentArgs(entry.choice);
      const probe=new AppServerClient({executable,args:['app-server',...overrides],cwd:home,env:{...process.env,PATH:'',CODEX_HOME:home},timeoutMs:10000});
      try {
        const config=(await probe.request('config/read',{includeLayers:false})).config;
        assert.equal(effectiveSubAgentLimit(config),entry.expected);
        assert.equal((config.agents as {max_depth?:number}|null)?.max_depth??null,null,'Nesting depth must not be overridden');
      } finally { await probe.shutdown(); }
    }
    assert.equal(await readFile(join(home,'config.toml'),'utf8'),originalConfig,'Startup overrides must never persist in config.toml');
    console.log('PASS real sub-agent limits: canonical key and max_threads alias accepted; effective values 1/3/12; Codex default sends nothing and reports an unset numeric default. config.toml and nesting depth unchanged. No model call.');
  } finally { await client.shutdown(); await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
