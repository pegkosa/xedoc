import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackendError } from '../src/backend/errors';
import { sidebarActions, sidebarFailure } from '../src/ui/sidebarErrors';

test('sidebar operation errors offer Dismiss; retry is explicit and never restarts the backend or selects a CLI', async () => {
  const failure = sidebarFailure(new Error('the built-in pinned section cannot be deleted'));
  assert.deepEqual(sidebarActions(failure).map(action => action.label), ['Dismiss']);
  assert.equal(failure.kind, 'operation');
  let retried = 0;
  const retryable = sidebarFailure(new Error('Refresh was interrupted'), async () => { retried++; });
  assert.deepEqual(sidebarActions(retryable).map(action => action.label), ['Try again', 'Dismiss']);
  assert.ok(sidebarActions(retryable).every(action => action.command === 'xedoc.refresh'));
  await retryable.retry?.(); assert.equal(retried, 1);
  const fileError = sidebarFailure(new Error('ENOENT /workspace/custom-sound.wav'));
  assert.deepEqual(sidebarActions(fileError).map(action => action.label), ['Dismiss']);
  assert.equal(fileError.message, 'ENOENT /workspace/custom-sound.wav');
});

test('CLI discovery and backend transport errors receive only the applicable backend actions', () => {
  const missing = sidebarFailure(new BackendError('Codex CLI not found.'));
  assert.equal(missing.kind, 'backend');
  assert.deepEqual(sidebarActions(missing).map(action => [action.label, action.command]), [['Try again', 'xedoc.restart'], ['Set Codex path…', 'xedoc.setCodexPath']]);
  const crash = sidebarFailure(new BackendError('Codex app-server exited (7).'));
  assert.deepEqual(sidebarActions(crash).map(action => action.label), ['Try again']);
});
