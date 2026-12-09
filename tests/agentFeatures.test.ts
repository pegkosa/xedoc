import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyNotification, sandboxPolicy, type ChatState } from '../src/chat/state';
import { popupContent } from '../src/ui/chatPopups';
import { attachmentInputs } from '../src/chat/contextInputs';
import { designChat } from './designFixtures';
import type { ServerNotification } from '../src/protocol/ServerNotification';

function state(): ChatState {
  return { id: 'thread', title: 'Test', cwd: '/workspace', settings: { model: '', effort: '', sandbox: 'read-only', approvalPolicy: 'on-request', reviewer: 'user' }, sandboxPolicy: sandboxPolicy('read-only', '/workspace'), rows: [], running: false, starting: false, approvals: [], disconnected: false };
}

const run = (status: string, extra: Record<string, unknown> = {}) => ({ id: 'hook-1', eventName: 'preToolUse', handlerType: 'command', executionMode: 'sync', scope: 'turn', sourcePath: '/home/u/.xedoc/hooks.json', source: 'user', displayOrder: 0n, status, statusMessage: null, startedAt: 1n, completedAt: null, durationMs: null, entries: [], ...extra });

test('0.7.1: a hook that runs during an answer is a step of it; hooks of the whole chat are not shown', () => {
  const chat = state();
  applyNotification(chat, { method: 'hook/started', params: { threadId: 'thread', turnId: 'turn-1', run: run('running') } } as unknown as ServerNotification);
  assert.deepEqual(chat.rows.map(row => [row.id, row.kind, row.title, row.status]), [['turn-1/hook:hook-1', 'tool', 'Hook · Before a tool', 'running']]);
  applyNotification(chat, { method: 'hook/completed', params: { threadId: 'thread', turnId: 'turn-1', run: run('blocked', { entries: [{ kind: 'stop', text: 'rm is not allowed' }] }) } } as unknown as ServerNotification);
  assert.equal(chat.rows.length, 1, 'the same step is updated'); assert.equal(chat.rows[0]!.status, 'failed');
  assert.match(chat.rows[0]!.text, /stop: rm is not allowed/); assert.match(chat.rows[0]!.text, /The hook blocked this action/); assert.match(chat.rows[0]!.text, /From \/home\/u\/\.xedoc\/hooks\.json/);
  applyNotification(chat, { method: 'hook/completed', params: { threadId: 'thread', turnId: null, run: run('completed', { id: 'start', eventName: 'sessionStart' }) } } as unknown as ServerNotification);
  assert.equal(chat.rows.length, 1, 'chat-level hooks have no answer to sit in');
  applyNotification(chat, { method: 'hook/completed', params: { threadId: 'other', turnId: 'turn-1', run: run('completed', { id: 'x' }) } } as unknown as ServerNotification);
  assert.equal(chat.rows.length, 1, 'other chats are ignored');
});

test('0.7.1: skills appear in the / menu after the commands, filter with the text, and offer "Create a skill"', () => {
  const skills = [{ name: 'release-notes', description: 'Write release notes', scope: 'user' }, { name: 'skill-creator', description: 'Create a skill', scope: 'system' }, { name: 'build-check', description: 'Check the <build>', scope: 'repo' }];
  const all = popupContent('commands', { state: designChat(), models: [], stepsView: 'brief', skills });
  assert.ok(all.indexOf('data-popup-choice="command"') < all.indexOf('data-popup-choice="skill"'));
  for (const [value, scope] of [['user:release-notes', 'Yours'], ['system:skill-creator', 'Built-in'], ['repo:build-check', 'Project']]) assert.match(all, new RegExp(`data-value="${value}"[\\s\\S]*?${scope} ·`));
  assert.ok(all.includes('Check the &lt;build&gt;'), 'descriptions are escaped'); assert.ok(all.includes('data-popup-choice="newSkill"'));
  const filtered = popupContent('commands', { state: designChat(), models: [], stepsView: 'brief', skills, commandQuery: 'release' });
  assert.ok(filtered.includes('data-value="user:release-notes"')); assert.ok(!filtered.includes('data-value="repo:build-check"')); assert.ok(!filtered.includes('newSkill'));
  assert.ok(popupContent('commands', { state: designChat(), models: [], stepsView: 'brief', skills, commandQuery: 'skill' }).includes('newSkill'));
  assert.ok(popupContent('commands', { state: designChat(), models: [], stepsView: 'brief' }).includes('newSkill'), 'no skills yet: Create a skill still shows');
  assert.ok(!popupContent('commands', { state: designChat(), models: [], stepsView: 'brief', skills, commandQuery: 'ki' }).includes('newSkill'), '"/ki" is not "Create a skill"');
  const none = popupContent('commands', { state: designChat(), models: [], stepsView: 'brief', skills, commandQuery: 'zzz' });
  assert.ok(!none.includes('newSkill') && !none.includes('>Skills<'), 'no match: no empty Skills heading');
});

test('0.7.1: a chosen skill is sent to Codex as a skill input, not as a file mention', () => {
  assert.deepEqual(attachmentInputs([{ id: 'a', kind: 'skill', name: 'release-notes', path: '/home/u/.xedoc/skills/release-notes/SKILL.md' }, { id: 'b', kind: 'mention', name: 'code.ts', path: '/w/code.ts' }]),
    [{ type: 'skill', name: 'release-notes', path: '/home/u/.xedoc/skills/release-notes/SKILL.md' }, { type: 'mention', name: 'code.ts', path: '/w/code.ts' }]);
});
