import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { discoverCodex } from '../src/backend/discovery';
import { AppServerClient } from '../src/backend/rpc';
import { ChatService, XEDOC_IDENTITY } from '../src/chat/service';
import { MODES, modeSettings, restoredMode } from '../src/chat/modes';
import { sandboxMode } from '../src/chat/state';

async function main(): Promise<void> {
  const executable = await discoverCodex(process.env.CODEX_PATH);
  console.log(`Installed CLI: ${executable}`);
  const home = await mkdtemp(resolve('.test-build/modes-home-'));
  const client = new AppServerClient({ executable, args: ['app-server','-c','approvals_reviewer="auto_review"'], cwd: process.cwd(), env: { ...process.env, CODEX_HOME: home }, timeoutMs: 30000 });
  try {
    for (const mode of MODES) {
      const response = await client.request('thread/start', { cwd: process.cwd(), developerInstructions: XEDOC_IDENTITY, sandbox: mode.sandbox, approvalPolicy: mode.approvalPolicy, approvalsReviewer: mode.reviewer, ephemeral: true, config: { model_reasoning_effort: 'medium' } });
      assert.equal(sandboxMode(response.sandbox), mode.sandbox);
      assert.equal(response.reasoningEffort, 'medium');
      assert.equal(response.approvalPolicy, mode.approvalPolicy);
      assert.equal(response.approvalsReviewer, mode.reviewer);
      console.log(`PASS real configuration: ${mode.label}. No turn started.`);
    }
    const capped=await client.request('thread/start',{cwd:process.cwd(),sandbox:'workspace-write',approvalPolicy:'on-request',approvalsReviewer:'user',ephemeral:true,config:{sandbox_workspace_write:{writable_roots:[process.cwd()],network_access:false,exclude_tmpdir_env_var:true,exclude_slash_tmp:true}}});
    assert.equal(capped.sandbox.type,'workspaceWrite');if(capped.sandbox.type==='workspaceWrite'){assert.equal(capped.sandbox.networkAccess,false);assert.equal(capped.sandbox.excludeTmpdirEnvVar,true);assert.equal(capped.sandbox.excludeSlashTmp,true);}
    console.log('PASS real policy sandbox overrides: workspace roots only, no network or implicit temporary-directory access. No turn started.');
    const service=new ChatService(client,()=>({model:'',effort:'medium',...modeSettings('auto')}));
    const auto=await service.newChat(process.cwd(),'auto');
    const readOnly=await service.newChat(process.cwd(),'read-only');
    assert.deepEqual(restoredMode(auto.settings),modeSettings('auto'));
    assert.deepEqual(restoredMode(readOnly.settings),modeSettings('read-only'));
    console.log('PASS Auto -> new Read only under a process-wide auto_review default. No turn started. Saved-history resume is checked by the loopback runtime script.');
  } finally { await client.shutdown(); await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
