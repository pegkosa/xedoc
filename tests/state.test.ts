import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyNotification, rowFromItem, sandboxPolicy, type ChatState } from '../src/chat/state';
import type { ThreadItem } from '../src/protocol/v2/ThreadItem';

function state(): ChatState {
  return { id: 'thread', title: 'Test', cwd: '/workspace', settings: { model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }, sandboxPolicy: sandboxPolicy('read-only', '/workspace'), rows: [], running: false, starting: false, approvals: [], disconnected: false };
}

test('tool output streams and final command status replaces aggregate without duplication', () => {
  const chat = state();
  const command: ThreadItem = { type: 'commandExecution', id: 'cmd', command: 'pwd', cwd: '/workspace', pluginId: null, scriptPath: null, processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
  applyNotification(chat, { method: 'item/started', params: { threadId: 'thread', turnId: 'turn', item: command, startedAtMs: 1 } });
  applyNotification(chat, { method: 'item/commandExecution/outputDelta', params: { threadId: 'thread', turnId: 'turn', itemId: 'cmd', delta: 'output\n' } });
  assert.equal(chat.rows[0]?.status, 'running'); assert.ok(chat.rows[0]?.text.endsWith('output\n'));
  applyNotification(chat, { method: 'item/completed', params: { threadId: 'thread', turnId: 'turn', item: { ...command, status: 'failed', aggregatedOutput: 'output\n', exitCode: 1 }, completedAtMs: 2 } });
  assert.equal(chat.rows[0]?.status, 'failed'); assert.equal(chat.rows[0]?.text.match(/output/g)?.length, 1);
});

test('reasoning indexes retain separate parts and foreign-thread events are ignored', () => {
  const chat = state();
  for (const [summaryIndex, delta] of [[0, 'First'], [1, 'Second'], [0, ' part']] as const) applyNotification(chat, { method: 'item/reasoning/summaryTextDelta', params: { threadId: 'thread', turnId: 'turn', itemId: 'reason', summaryIndex, delta } });
  assert.equal(chat.rows[0]?.text, 'First part\n\nSecond');
  applyNotification(chat, { method: 'item/agentMessage/delta', params: { threadId: 'other', turnId: 'turn', itemId: 'answer', delta: 'not for this chat' } });
  assert.equal(chat.rows.length, 1);
});
test('a thread settings notification replaces sandbox, approval policy and reviewer together', () => {
  const chat=state(); chat.settings={...chat.settings,sandbox:'workspace-write',reviewer:'auto_review'};
  applyNotification(chat,{method:'thread/settings/updated',params:{threadId:chat.id,threadSettings:{disabledPluginIds:[],cwd:'/workspace',approvalPolicy:'on-request',approvalsReviewer:'user',sandboxPolicy:{type:'readOnly',networkAccess:false},activePermissionProfile:null,model:'fake-model',modelProvider:'fake',serviceTier:null,effort:'medium',summary:null,collaborationMode:{mode:'default',settings:{model:'fake-model',reasoning_effort:'medium',developer_instructions:null}},personality:null}}});
  assert.equal(chat.settings.sandbox,'read-only'); assert.equal(chat.settings.approvalPolicy,'on-request'); assert.equal(chat.settings.reviewer,'user');
  assert.deepEqual(chat.sandboxPolicy,{type:'readOnly',networkAccess:false});
});

test('file patches, MCP failures and web searches map to compact tool rows', () => {
  const patch = rowFromItem('turn', { type: 'fileChange', id: 'patch', status: 'completed', changes: [{ path: '/workspace/file.ts', kind: { type: 'add' }, diff: '+hello' }] }, true);
  assert.equal(patch.kind, 'tool'); assert.equal(patch.status, 'ok'); assert.ok(patch.text.includes('+hello'));
  const search = rowFromItem('turn', { type: 'webSearch', id: 'search', query: 'test', action: null, results: null }, true);
  assert.equal(search.title, 'Web search · test');
  const mcp = rowFromItem('turn', { type: 'mcpToolCall', id: 'mcp', server: 'test', environmentId: null, tool: 'read', status: 'failed', arguments: {}, appContext: null, mcpAppUi: null, pluginId: null, readOnlyHint: true, result: null, error: { message: 'Failed' }, durationMs: null }, true);
  assert.equal(mcp.kind, 'tool'); assert.equal(mcp.status, 'failed'); assert.ok(mcp.text.includes('Failed'));
});

test('sandbox presets grant only the selected mode and roots', () => {
  assert.deepEqual(sandboxPolicy('read-only', '/workspace'), { type: 'readOnly', networkAccess: false });
  assert.deepEqual(sandboxPolicy('workspace-write', '/workspace'), { type: 'workspaceWrite', writableRoots: ['/workspace'], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false });
  assert.deepEqual(sandboxPolicy('danger-full-access', '/workspace'), { type: 'dangerFullAccess' });
});

test('MCP progress streams into a tool row and its final result completes the same row', () => {
  const chat = state();
  const item: Extract<ThreadItem, { type: 'mcpToolCall' }> = { type: 'mcpToolCall', id: 'mcp', server: 'fake-server', environmentId: null, tool: 'read', status: 'inProgress', arguments: { path: 'README.md' }, appContext: null, mcpAppUi: null, pluginId: null, readOnlyHint: true, result: null, error: null, durationMs: null };
  applyNotification(chat, { method: 'item/started', params: { threadId: 'thread', turnId: 'turn', item, startedAtMs: 1 } });
  applyNotification(chat, { method: 'item/mcpToolCall/progress', params: { threadId: 'thread', turnId: 'turn', itemId: 'mcp', message: 'Reading simulated resource' } });
  assert.equal(chat.rows[0]?.kind, 'tool'); assert.equal(chat.rows[0]?.status, 'running');
  assert.ok(chat.rows[0]?.title.includes('fake-server / read')); assert.ok(chat.rows[0]?.text.includes('Reading simulated resource'));
  applyNotification(chat, { method: 'item/completed', params: { threadId: 'thread', turnId: 'turn', completedAtMs: 2, item: { ...item, status: 'completed', result: { content: [{ type: 'text', text: 'Simulated result' }], structuredContent: null, _meta: null } } } });
  assert.equal(chat.rows.length, 1); assert.equal(chat.rows[0]?.status, 'ok'); assert.ok(chat.rows[0]?.text.includes('Simulated result'));
});

test('auto review decisions update one folded tool row and show denial rationale', () => {
  const chat = state();
  const params = { threadId: 'thread', turnId: 'turn', reviewId: 'review', targetItemId: 'cmd', startedAtMs: 1, action: { type: 'command' as const, source: 'shell' as const, command: 'pwd', cwd: '/workspace' } };
  applyNotification(chat, { method: 'item/autoApprovalReview/started', params: { ...params, review: { status: 'inProgress', riskLevel: null, userAuthorization: null, rationale: null } } });
  applyNotification(chat, { method: 'item/autoApprovalReview/completed', params: { ...params, completedAtMs: 2, decisionSource: 'agent', review: { status: 'denied', riskLevel: 'high', userAuthorization: 'low', rationale: 'Outside the approved scope' } } });
  assert.equal(chat.rows.length, 1); assert.equal(chat.rows[0]?.kind, 'tool'); assert.equal(chat.rows[0]?.status, 'failed');
  assert.equal(chat.rows[0]?.title, 'Auto-denied: pwd'); assert.ok(chat.rows[0]?.text.includes('Outside the approved scope'));
});

test('structured authentication and spending errors give actionable chat messages', () => {
  const chat = state();
  applyNotification(chat, { method: 'error', params: { threadId: chat.id, turnId: 'turn', willRetry: false, error: { message: 'Please reconnect.', codexErrorInfo: 'authenticationRequired', additionalDetails: null, misalignment: null } } });
  assert.match(chat.error ?? '', /Sign in with an API key/);
  applyNotification(chat, { method: 'error', params: { threadId: chat.id, turnId: 'turn', willRetry: false, error: { message: 'Request blocked.', codexErrorInfo: 'apiKeySpendLimitExceeded', additionalDetails: null, misalignment: null } } });
  assert.match(chat.error ?? '', /credit|spending/);
});

test('0.5.6: the answer start time is kept, so the live line shows the real time even after reopening', () => {
  const chat = state();
  applyNotification(chat, { method: 'turn/started', params: { threadId: chat.id, turn: { id: 'live', items: [], status: 'inProgress', error: null, startedAt: 1000, completedAt: null, durationMs: null } } } as never);
  assert.equal(chat.turns?.live?.startedAt, 1000);
  applyNotification(chat, { method: 'turn/completed', params: { threadId: chat.id, turn: { id: 'live', items: [], status: 'completed', error: null, startedAt: null, completedAt: 1090, durationMs: null } } } as never);
  assert.equal(chat.turns?.live?.startedAt, 1000, 'a later event without startedAt keeps it');
});

test('0.5.6: spawned agents are counted while they run, from spawn calls and sub-agent activity; cleared when the answer ends', () => {
  const chat = state(); const running = () => Object.values(chat.agents ?? {}).filter(Boolean).length;
  const item = (value: unknown, method = 'item/started') => applyNotification(chat, { method, params: { threadId: chat.id, turnId: 't', item: value } } as never);
  item({ type: 'collabAgentToolCall', id: 'c1', tool: 'spawnAgent', status: 'inProgress', senderThreadId: chat.id, receiverThreadIds: ['a1'], prompt: 'find the link', model: null, reasoningEffort: null, agentsStates: {} });
  assert.equal(running(), 1);
  item({ type: 'subAgentActivity', id: 's2', kind: 'started', agentThreadId: 'a2', agentPath: 'a2', model: null, reasoningEffort: null });
  assert.equal(running(), 2);
  item({ type: 'collabAgentToolCall', id: 'c3', tool: 'wait', status: 'completed', senderThreadId: chat.id, receiverThreadIds: ['a1'], prompt: null, model: null, reasoningEffort: null, agentsStates: { a1: { status: 'completed', message: 'found' } } }, 'item/completed');
  assert.equal(running(), 1, 'a finished agent is no longer counted');
  item({ type: 'subAgentActivity', id: 's4', kind: 'interrupted', agentThreadId: 'a2', agentPath: 'a2', model: null, reasoningEffort: null });
  assert.equal(running(), 0);
  item({ type: 'subAgentActivity', id: 's5', kind: 'started', agentThreadId: 'a3', agentPath: 'a3', model: null, reasoningEffort: null });
  applyNotification(chat, { method: 'turn/completed', params: { threadId: chat.id, turn: { id: 't', items: [], status: 'completed', error: null, startedAt: null, completedAt: null, durationMs: null } } } as never);
  assert.equal(running(), 0, 'cleared when the answer ends');
});

test('0.5.7: agent steps are readable (no raw data): started / finished / start N / wait for N, with the task and agent states', () => {
  const started = rowFromItem('t', { type: 'subAgentActivity', id: 's', kind: 'started', agentThreadId: 'a1', agentPath: '/root/worker-3', model: 'gpt-5.1-codex', reasoningEffort: 'low' } as never, true);
  assert.equal(started.title, 'Agent started · worker-3'); assert.match(started.text, /Model: gpt-5.1-codex \(low\)/); assert.ok(!started.text.includes('{'));
  assert.equal(rowFromItem('t', { type: 'subAgentActivity', id: 's2', kind: 'completed', agentThreadId: 'a1', agentPath: '/root/worker-3', model: null, reasoningEffort: null } as never, true).title, 'Agent finished · worker-3');
  const spawn = rowFromItem('t', { type: 'collabAgentToolCall', id: 'c', tool: 'spawnAgent', status: 'inProgress', senderThreadId: 'p', receiverThreadIds: ['a1', 'a2', 'a3'], prompt: 'Find the PlantUML link', model: null, reasoningEffort: null, agentsStates: {} } as never, false);
  assert.equal(spawn.title, 'Agents · Start 3 agents'); assert.equal(spawn.status, 'running'); assert.equal(spawn.text, 'Task: Find the PlantUML link');
  const wait = rowFromItem('t', { type: 'collabAgentToolCall', id: 'w', tool: 'wait', status: 'completed', senderThreadId: 'p', receiverThreadIds: ['a1', 'a2'], prompt: null, model: null, reasoningEffort: null, agentsStates: { a1abcdefgh: { status: 'completed', message: 'found it' } } } as never, true);
  assert.equal(wait.title, 'Agents · Wait for 2 agents'); assert.equal(wait.text, 'a1abcdef: completed - found it');
});

test('0.6.0: a retry notice is shown as "Reconnecting… attempt 2/5", never as a red error, and disappears when Codex continues', () => {
  const chat = state();
  applyNotification(chat, { method: 'error', params: { threadId: chat.id, turnId: 't', willRetry: true, error: { message: 'Reconnecting... 2/5', codexErrorInfo: null, additionalDetails: 'request timed out' } } } as never);
  assert.equal(chat.error, undefined, 'no red error while Codex retries'); assert.equal(chat.retrying, '2/5');
  applyNotification(chat, { method: 'error', params: { threadId: chat.id, turnId: 't', willRetry: false, error: { message: 'Reconnecting... 3/5', codexErrorInfo: null, additionalDetails: null } } } as never);
  assert.equal(chat.error, undefined, 'also when Codex marks it differently'); assert.equal(chat.retrying, '3/5');
  applyNotification(chat, { method: 'item/started', params: { threadId: chat.id, turnId: 't', item: { type: 'reasoning', id: 'r', summary: [], content: [] } } } as never);
  assert.equal(chat.retrying, undefined, 'progress clears it');
  applyNotification(chat, { method: 'error', params: { threadId: chat.id, turnId: 't', willRetry: false, error: { message: 'stream disconnected: request timed out', codexErrorInfo: null, additionalDetails: null } } } as never);
  assert.equal(chat.error, 'OpenAI did not answer in time. Check the network or VPN, then try again.', 'a final failure is a clear red error');
});
