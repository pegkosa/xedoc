// Real app-server + a loopback SSE fixture copied in shape from the pinned
// upstream core/tests/common/responses.rs. No OpenAI endpoint or model is used.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { discoverCodex } from '../src/backend/discovery';
import { prepareHome, PRIVACY_OVERRIDES } from '../src/backend/home';
import type { ServerNotification } from '../src/protocol/ServerNotification';
import type { ThreadTokenUsage } from '../src/protocol/v2/ThreadTokenUsage';
import { contextInfo } from '../src/chat/composer';
import { AttachmentStore, attachmentInputs } from '../src/chat/attachments';
import { designImage } from './designFixtures';
import { ChatService } from '../src/chat/service';
import { modeSettings,restoredMode } from '../src/chat/modes';
import { turnInputs } from '../src/chat/contextInputs';

async function main(): Promise<void> {
  const root = await mkdtemp(resolve('.test-build/code-mode-')); const home = join(root, 'home'); const cwd = join(root, 'work'); await mkdir(cwd);
  let requests = 0; let executed = false; let explicitEffort = false; let failure = '';let imageReceived=false;let mentionReceived=false;let planReceived=false;let planItem=false;let replayUsage=0;let checkingReplay=false;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []; request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if(body.includes('data:image/png;base64,'))imageReceived=true;
      if(body.includes('Plan Mode (Conversational)'))planReceived=true;
      if(body.includes('xedoc-attachment-note'))mentionReceived=true;
      if (request.method === 'POST') {
        const payload = JSON.parse(body) as { input?: { type?: string; output?: unknown }[]; reasoning?: { effort?: string } };
        if (payload.reasoning?.effort === 'high') explicitEffort = true;
        const outputs = JSON.stringify((payload.input ?? []).filter(item => item.type === 'custom_tool_call_output' || item.type === 'function_call_output').map(item => item.output));
        if (outputs.includes('xedoc-code-mode-ok')) executed = true;
        if (outputs.includes('failed to spawn code-mode host') || outputs.includes('Code Mode is unavailable')) failure = 'Code Mode host is unavailable';
        if (requests > 0 && !executed && outputs !== '[]') failure ||= outputs.slice(0, 900);
      }
      if (request.method !== 'POST') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end('{"data":[]}'); return; }
      const id = `fixture-${++requests}`;
      const items = requests === 1 ? [{ type: 'response.output_item.done', item: { type: 'custom_tool_call', call_id: 'call-code', name: 'exec', input: 'text("xedoc-code-mode-ok");' } }] : [{ type: 'response.output_item.done', item: { type: 'message', id: 'answer', role: 'assistant', content: [{ type: 'output_text', text: '<proposed_plan>\n## Local fixture plan\n1. Inspect the saved file.\n2. Apply the approved change.\n</proposed_plan>' }] } }];
      const events = [{ type: 'response.created', response: { id } }, ...items, { type: 'response.completed', response: { id, usage: { input_tokens: 38000, input_tokens_details: { cached_tokens:30000 }, output_tokens: 2000, output_tokens_details: { reasoning_tokens:1000 }, total_tokens: 40000 } } }];
      response.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' });
      response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); const address = server.address(); assert.ok(address && typeof address !== 'string');
  const executable = await discoverCodex(process.env.CODEX_PATH);
  console.log(`Installed CLI: ${executable}`);
  const env = { ...process.env }; for (const key of Object.keys(env)) if (key.startsWith('CODEX_') || key === 'OPENAI_API_KEY') delete env[key];
  env.CODEX_HOME = home; env.PATH = process.platform === 'win32' ? process.env.PATH ?? '' : '/usr/bin:/bin';
  const client = new AppServerClient({ executable, args: ['app-server', ...PRIVACY_OVERRIDES.flatMap(value => ['-c', value])], env, cwd, timeoutMs: 20000 });
  try {
    await prepareHome(home);
    const privacy = await readFile(join(home, 'config.toml'), 'utf8');
    await writeFile(join(home, 'config.toml'), `model_provider = "xedoc_fixture"\napprovals_reviewer = "auto_review"\n` + privacy + `\n[model_providers.xedoc_fixture]\nname = "Xedoc local fixture"\nbase_url = "http://127.0.0.1:${address.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\nsupports_websockets = false\n[features]\ncode_mode = true\n[features.code_mode_host]\nenabled = true\ndisable_in_process_fallback = true\n`);
    const auto = await client.request('thread/start', { cwd, model: 'gpt-5.1-codex', modelProvider: 'xedoc_fixture', sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', ephemeral: true });
    assert.equal(auto.approvalsReviewer,'auto_review');
    const thread = await client.request('thread/start', { cwd, model: 'gpt-5.1-codex', modelProvider: 'xedoc_fixture', sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer:'user', ephemeral: false, config: { model_reasoning_effort: 'medium', sandbox_mode:'read-only', approval_policy:'on-request', approvals_reviewer:'user' } });
    assert.equal(thread.reasoningEffort, 'medium');
    assert.equal(thread.modelProvider, 'xedoc_fixture');
    assert.equal(thread.sandbox.type,'readOnly'); assert.equal(thread.approvalPolicy,'on-request'); assert.equal(thread.approvalsReviewer,'user');
    const config = (await client.request('config/read', { includeLayers: false })).config;
    const providers = config.model_providers as Record<string, { base_url?: string }>;
    const features = config.features as Record<string, { disable_in_process_fallback?: boolean }>;
    assert.equal(features.code_mode_host?.disable_in_process_fallback, true);
    assert.equal(providers.xedoc_fixture?.base_url, `http://127.0.0.1:${address.port}/v1`, 'Refuse any non-loopback inference endpoint');
    let usage: ThreadTokenUsage | undefined;
    const complete = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Local Code Mode fixture timed out')), 25000);
      client.on('notification', (event: ServerNotification) => {
        if(event.method==='thread/tokenUsage/updated'&&checkingReplay)replayUsage++;
        if(event.method==='item/completed'&&event.params.item.type==='plan')planItem=true;
        if (event.method === 'thread/tokenUsage/updated' && event.params.threadId === thread.thread.id) usage=event.params.tokenUsage;
        if (event.method === 'turn/completed') { clearTimeout(timeout); resolve(); }
      });
    });
    const attachments=new AttachmentStore(home,()=>1024*1024);
    const image=await attachments.add(thread.thread.id,'image.png',Buffer.from(designImage,'base64'),true);
    const file=await attachments.add(thread.thread.id,'xedoc-attachment-note.txt',Buffer.from('Local test attachment.'));
    await client.request('turn/start', { threadId: thread.thread.id, sandboxPolicy:thread.sandbox, approvalPolicy:'on-request', approvalsReviewer:'user', effort: 'high', collaborationMode:{mode:'plan',settings:{model:'gpt-5.1-codex',reasoning_effort:'high',developer_instructions:null}}, input: turnInputs('Run the deterministic local fixture.',attachmentInputs([image,file])) });
    await complete;
    assert.ok(requests >= 2, 'Code Mode did not produce a tool result');
    assert.ok(executed, failure || 'Code Mode marker missing from tool output');
    assert.ok(explicitEffort, 'Loopback provider did not receive the explicit turn effort');
    assert.ok(imageReceived,'Native localImage input must reach the loopback provider');
    assert.ok(mentionReceived,'Native mention input must make the file reference available to the model');
    assert.ok(usage); assert.equal(usage.last.totalTokens,40000); assert.equal(usage.last.cachedInputTokens,30000); assert.equal(usage.last.inputTokens,38000); assert.equal(usage.last.outputTokens,2000);
    assert.ok(usage.total.totalTokens>usage.last.totalTokens,'Cumulative usage must differ from the latest context count');
    const info=contextInfo({tokenUsage:usage,cwd,title:'Fixture'});
    assert.equal(info.percent,Math.min(100,40000/usage.modelContextWindow!*100));
    const resumed=await client.request('thread/resume',{threadId:thread.thread.id,excludeTurns:true});
    assert.equal(resumed.sandbox.type,'readOnly'); assert.equal(resumed.approvalPolicy,'on-request'); assert.equal(resumed.approvalsReviewer,'user');
    checkingReplay=true;await client.request('thread/resume',{threadId:thread.thread.id,excludeTurns:false});await client.request('thread/turns/list',{threadId:thread.thread.id,limit:1,itemsView:'summary'});assert.ok(replayUsage>0,'Full resume must replay a current usage baseline without inference');checkingReplay=false;
    assert.equal(resumed.collaborationMode?.mode,'plan');assert.ok(planReceived,'Built-in Plan collaboration instructions must reach the local provider');assert.ok(planItem,'Proposed plan must arrive as a protocol Plan item');
    const history=await client.request('thread/turns/list',{threadId:thread.thread.id,itemsView:'full',sortDirection:'asc'});const sourceTurn=history.data[0]!;
    const fork=await client.request('thread/fork',{threadId:thread.thread.id,lastTurnId:sourceTurn.id,excludeTurns:true});
    const forkHistory=await client.request('thread/turns/list',{threadId:fork.thread.id,itemsView:'full',sortDirection:'asc'});assert.equal(forkHistory.data.length,1);
    await client.request('thread/revert',{threadId:fork.thread.id,beforeTurnId:sourceTurn.id});
    assert.equal((await client.request('thread/turns/list',{threadId:fork.thread.id,itemsView:'full',sortDirection:'asc'})).data.length,0);
    assert.equal((await client.request('thread/turns/list',{threadId:thread.thread.id,itemsView:'full',sortDirection:'asc'})).data.length,history.data.length);
    // Leaving Plan uses the same explicit default-collaboration packet as the UI.
    const finished=new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Default-mode fixture timed out')),20000);const listener=(event:ServerNotification)=>{if(event.method==='turn/completed'&&event.params.threadId===thread.thread.id){clearTimeout(timeout);client.off('notification',listener);resolve();}};client.on('notification',listener);});
    await client.request('turn/start',{threadId:thread.thread.id,model:'gpt-5.1-codex',effort:'high',sandboxPolicy:thread.sandbox,approvalPolicy:'on-request',approvalsReviewer:'user',collaborationMode:{mode:'default',settings:{model:'gpt-5.1-codex',reasoning_effort:'high',developer_instructions:null}},input:turnInputs('Local default-mode check.',[])});
    await finished;
    const afterDefault=await client.request('thread/resume',{threadId:thread.thread.id,excludeTurns:true});
    assert.equal(afterDefault.approvalsReviewer,'user','Default collaboration must retain the complete Read only preset');assert.equal(afterDefault.sandbox.type,'readOnly');
    const service=new ChatService(client,()=>({model:'',effort:'high',...modeSettings('read-only')}));
    const ownAuto=await service.newChat(cwd,'auto');await service.send(ownAuto.id,'Local Auto fixture.');await service.waitIdle(ownAuto.id);
    const ownRead=await service.newChat(cwd);assert.deepEqual(restoredMode(ownRead.settings),modeSettings('read-only'));
    await service.send(ownRead.id,'Local Read only fixture.');await service.waitIdle(ownRead.id);
    service.chats.delete(ownRead.id);const ownResume=await service.open(ownRead.id);assert.deepEqual(restoredMode(ownResume.settings),modeSettings('read-only'));
    service.setPlan(ownAuto.id);await service.send(ownAuto.id,'Local Plan fixture.');await service.waitIdle(ownAuto.id);
    await service.doPlan(ownAuto.id);await service.waitIdle(ownAuto.id);assert.deepEqual(restoredMode(ownAuto.settings),modeSettings('auto'));
    console.log('PASS real ChatService: Auto -> new Read only -> own resume; Auto -> Plan -> Do it restores exact Auto. Local responses only.');
    console.log('PASS official experimental Plan collaboration, read-only execution, Plan items, fork-through-message and conversation-only revert. Loopback responses only.');
    await client.shutdown();
    const sessionFiles = await readdir(join(home, 'sessions'), { recursive: true });
    const rollouts = await Promise.all(sessionFiles.filter(path => path.endsWith('.jsonl')).map(path => readFile(join(home, 'sessions', path), 'utf8')));
    const contexts = rollouts.flatMap(text => text.trim().split('\n').map(line => JSON.parse(line) as { type: string; payload?: { effort?: string; approval_policy?:string; approvals_reviewer?:string } })).filter(event => event.type === 'turn_context');
    assert.ok(contexts.some(event => event.payload?.effort === 'high'), 'Saved session turn_context must contain explicit effort');
    assert.ok(contexts.some(event=>event.payload?.approval_policy==='on-request'&&event.payload.approvals_reviewer==='user'),'Saved read-only context must never inherit the earlier Auto reviewer');
    const autoRollout=sessionFiles.find(path=>path.endsWith('.jsonl')&&path.includes(ownAuto.id));assert.ok(autoRollout);
    const autoContexts=(await readFile(join(home,'sessions',autoRollout),'utf8')).trim().split('\n').map(line=>JSON.parse(line) as {type:string;payload?:{approvals_reviewer:string}}).filter(row=>row.type==='turn_context');
    assert.deepEqual(autoContexts.map(row=>row.payload?.approvals_reviewer),['auto_review','user','auto_review']);
    console.log('PASS real thread-start effort, turn effort at loopback provider, and saved session metadata (effort=high).');
    console.log('PASS Auto -> Read only start/turn/saved metadata/resume, plus latest-context token usage including cached input and output. No hosted inference.');
    console.log('PASS real Code Mode host execution through a loopback response fixture. Zero paid/external inference.');
    console.log('PASS native localImage and mention turn inputs: image bytes and file reference reach the local provider. No hosted model call.');
  } finally { await client.shutdown(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.stack : String(error)); process.exitCode = 1; });
