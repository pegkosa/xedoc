import assert from 'node:assert/strict';
import { discoverCodex } from '../src/backend/discovery';
import { AppServerClient } from '../src/backend/rpc';
import { PRIVACY_OVERRIDES } from '../src/backend/home';
import { ChatService } from '../src/chat/service';
import {isUsedChat,isXedocThread} from '../src/chat/visibility';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

async function main(): Promise<void> {
  const executable = await discoverCodex(process.env.CODEX_PATH);
  console.log(`Installed CLI: ${executable}`);
  const home = await mkdtemp(resolve('.test-build/codex-home-'));
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: home };
  delete env.OPENAI_API_KEY;
  const client = new AppServerClient({ executable, cwd: process.cwd(), timeoutMs: 30000, env, args: ['app-server', ...PRIVACY_OVERRIDES.flatMap(value => ['-c', value]), '-c', 'forced_login_method="api"'] });
  try {
    const initialized = await client.start();
    assert.equal(typeof initialized.userAgent, 'string');
    const threads = await client.request('thread/list', { limit: 1, sortKey: 'updated_at', sortDirection: 'desc', modelProviders: [], cwd: [process.cwd()] });
    assert.ok(Array.isArray(threads.data));
    assert.ok(threads.nextCursor === null || typeof threads.nextCursor === 'string');
    console.log(`PASS real app-server: initialize + initialized + thread/list (${threads.data.length} returned).`);
    assert.equal((await client.request('account/read', { refreshToken: false })).account, null);
    const service = new ChatService(client, () => ({ model: '', effort: 'medium', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }));
    const chat = await service.newChat(home, 'read-only');
    assert.ok(chat.id);
    assert.equal(chat.rows.length, 0);
    assert.equal(chat.running, false);
    console.log('PASS real CLI: signed-out New chat metadata accepted; no turn/start or model call.');
    const thread=service.threads.get(chat.id)!;
    assert.equal(isXedocThread(thread),true,JSON.stringify({source:thread.source,originator:thread.originator,threadSource:thread.threadSource}));
    assert.equal(isUsedChat(thread,chat),false);
    assert.equal(await service.discardUnused(chat.id),true);
    assert.equal(service.chats.has(chat.id),false);
    assert.equal((await client.request('thread/list',{limit:100})).data.some(thread=>thread.id===chat.id),false);
    console.log('PASS real CLI: Xedoc origin/source metadata and unused-chat discard; zero inference.');
  } finally { await client.shutdown(); await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
