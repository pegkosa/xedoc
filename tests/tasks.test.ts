import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentCount, chatAgents, chatTasks, commandTitle, plainCommand, taskCount } from '../src/chat/tasks';
import { designChat } from './designFixtures';
import type { ChatRow } from '../src/chat/state';

test('0.8.0: tasks have a short title that sums up the work and a short line with what runs; agents are listed apart', () => {
  const row = (id: string, title: string, status: ChatRow['status'], step?: ChatRow['step']): ChatRow => ({ id, turnId: 't', kind: 'tool', title, text: '', status, ...(step ? { step } : {}) });
  const state = { ...designChat(), cwd: '/w', running: true, rows: [row('a', 'Command · npm test', 'running', { kind: 'run', detail: 'npm test', input: '/bin/bash -lc "npm test"' }), row('b', 'Command · ls', 'ok', { kind: 'run', detail: 'ls' }), row('c', 'Tool · issues / search', 'running', { kind: 'tool', detail: 'issues / search' }),
    row('s', 'Command · rg', 'running', { kind: 'search', detail: '"watchdog" in meta-jn' }), row('r', 'Command · cat', 'running', { kind: 'read', detail: '/w/src/a.ts, /w/src/b.ts' }), row('d', 'Agents · Wait for 2 agents', 'running')],
    agents: { x: true, y: true, z: false }, agentInfo: { x: { path: '/root/code_explorer', model: 'gpt-6.1-terra', prompt: 'Find the  watchdog\n threads. Then report.' }, z: { path: '/root/reviewer', model: null, prompt: 'Review.', message: 'No problems found.' } } };
  assert.deepEqual(chatTasks(state).map(task => [task.name, task.about, task.code ?? false, task.target]), [
    ['Running the tests', 'npm test', true, 'a'], ['Using issues', 'search', false, 'c'], ['Searching the code', '"watchdog" in meta-jn', false, 's'], ['Reading files', 'src/a.ts, src/b.ts', false, 'r']]);
  assert.deepEqual(chatAgents(state).map(agent => [agent.name, agent.about, agent.running]), [['Code explorer', 'Find the watchdog threads.', true], ['Agent 2', 'Working', true], ['Reviewer', 'No problems found.', false]], 'readable names; the first sentence of the task while running, the last message when done');
  assert.equal(taskCount(state), 4); assert.equal(agentCount(state), 2);
  assert.deepEqual([chatTasks({ ...state, running: false }), chatAgents({ ...state, running: false })], [[], []], 'nothing after the answer ended');
});

test('0.8.0: command titles in plain words, without the shell wrapper', () => {
  assert.equal(plainCommand('/bin/bash -lc "CI=1 npm test"'), 'npm test');
  for (const [command, title] of [['npm test', 'Running the tests'], ['pytest -q', 'Running the tests'], ['make -j8', 'Building'], ['npm run build', 'Building'],
    ['rg -n "x" src', 'Searching the code'], ['sed -n 1,40p a.c', 'Reading files'], ['ls -la', 'Listing files'], ['git status', 'Using Git'], ['npm install', 'Installing packages'],
    ['sleep 40', 'Waiting'], ['npm run watch', 'Running the app'], ['python3 tools/check.py', 'Running a script'], ['./configure', 'Running a command']] as const)
    assert.equal(commandTitle(command), title, command);
});

test('0.8.0: background commands are tasks, also after the answer, and can be stopped alone', () => {
  const step: ChatRow = { id: 't/bg', turnId: 't', kind: 'tool', title: 'Command · npm run watch', text: '', status: 'ok', step: { kind: 'run', detail: 'npm run watch' } };
  const state = { ...designChat(), running: false, rows: [step], terminals: [{ processId: '7', itemId: 'bg', command: 'npm  run watch' }] };
  assert.deepEqual(chatTasks(state).map(task => [task.name, task.about, task.target, task.processId]), [['Running the app', 'npm run watch', 't/bg', '7']]);
  assert.equal(taskCount(state), 1);
  const running = { ...state, running: true, rows: [{ ...step, status: 'running' as const }] };
  assert.equal(taskCount(running), 1, 'the running step and its background terminal count once');
});
