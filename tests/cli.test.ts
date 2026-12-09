import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CODEX_INSTALL_HELP, isTestedCodexVersion, TESTED_CODEX_VERSIONS, UNTESTED_CODEX_WARNING } from '../src/backend/cli';
import { friendlyError } from '../src/backend/errors';

test('the CLI tested list is exact and unknown versions only produce a warning', () => {
  assert.deepEqual(TESTED_CODEX_VERSIONS, ['0.173.0']);
  assert.equal(isTestedCodexVersion('0.173.0'), true);
  for (const version of ['', '0.173.0-alpha.4.1', '0.173.1', '0.174.0']) assert.equal(isTestedCodexVersion(version), false);
  assert.equal(UNTESTED_CODEX_WARNING, 'This Codex version was not tested with Xedoc; some features may not work');
});
test('missing and unlaunchable CLIs retain the diagnostic and offer installation help', () => {
  const missing = friendlyError(new Error(`Codex CLI not found. ${CODEX_INSTALL_HELP}`));
  assert.ok(missing.pathProblem); assert.ok(!missing.needsAccount);
  assert.ok(missing.message.startsWith('Codex CLI not found.'));
  const failed = friendlyError(new Error('spawn /custom/codex ENOENT'));
  assert.ok(failed.pathProblem); assert.ok(failed.message.includes('/custom/codex ENOENT'));
  assert.ok(failed.message.includes('npm install -g @openai/codex@0.173.0'));
  assert.ok(!failed.message.includes('Reinstall Xedoc'));
});
