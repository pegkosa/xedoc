import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { ChatService, GENERAL_CHAT_DISABLED_FEATURES } from '../src/chat/service';

const defaults = () => ({ model: '', effort: 'medium', sandbox: 'workspace-write' as const, approvalPolicy: 'on-request' as const, reviewer: 'user' as const });

test('0.8.0: a quick chat (no folder) starts read-only, without terminal, code or computer tools, and with a note for Codex', async () => {
  const client = new AppServerClient({ executable: process.execPath, args: [resolve('tests/fake-server.mjs'), 'workflow-m3'] });
  const service = new ChatService(client, defaults); service.generalFolder = '/storage/general-chat';
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  const request = client.request.bind(client); client.request = ((method: string, params: never, response?: never) => { sent.push({ method, params }); return request(method as never, params, response); }) as typeof client.request;
  try {
    const general = await service.newChat('/storage/general-chat');
    const start = sent.find(item => item.method === 'thread/start')!.params as { config: Record<string, unknown>; developerInstructions: string };
    for (const name of GENERAL_CHAT_DISABLED_FEATURES) assert.equal(start.config[`features.${name}`], false, name);
    assert.equal(start.config.sandbox_mode, 'read-only', 'always read-only, whatever the default mode');
    assert.match(start.developerInstructions, /quick chat without a project folder/);
    assert.equal(general.settings.sandbox, 'read-only');
    sent.length = 0; await service.newChat('/workspace');
    const normal = sent.find(item => item.method === 'thread/start')!.params as { config: Record<string, unknown>; developerInstructions: string };
    assert.equal(normal.config['features.shell_tool'], undefined, 'a project chat keeps its tools');
    assert.equal(normal.config['features.default_mode_request_user_input'], true, 'questions with choices in every chat');
    assert.equal(start.config['features.default_mode_request_user_input'], true);
    assert.doesNotMatch(normal.developerInstructions, /quick chat/);
  } finally { service.dispose(); }
});
