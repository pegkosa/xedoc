import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyError } from '../src/backend/errors';

test('connection, authentication, credit and CLI errors retain an actionable reason without keys', () => {
  assert.equal(friendlyError(new Error('spawn codex ENOENT')).pathProblem, true);
  assert.equal(friendlyError(new Error('401 unauthorized sk-test-secret')).needsAccount, true);
  assert.ok(!friendlyError(new Error('401 unauthorized sk-test-secret')).detail.includes('sk-test'));
  assert.match(friendlyError('proxy certificate failure').message, /network|proxy/);
  assert.match(friendlyError('402 no credit').message, /credit/);
  assert.match(friendlyError('429 rate limit').message, /rate limit/);
  assert.equal(friendlyError({ message: 'Please reconnect.', codexErrorInfo: 'authenticationRequired' }).needsAccount, true);
  assert.match(friendlyError({ message: 'Request blocked.', codexErrorInfo: 'apiKeySpendLimitExceeded' }).message, /credit|spending/);
});

test('0.6.0: "Could not connect" only for real connection errors (never because "Reconnecting" contains "econn")', () => {
  assert.doesNotMatch(friendlyError({ message: 'Reconnecting... 2/5' }).message, /Could not connect/);
  assert.doesNotMatch(friendlyError({ message: 'app_server.connection_id=0 tool failed' }).message, /Could not connect/);
  assert.match(friendlyError({ message: 'ECONNREFUSED 127.0.0.1:443' }).message, /Could not connect/);
  assert.match(friendlyError({ message: 'error sending request for url (https://api.openai.com/v1/responses)' }).message, /Could not connect/);
  assert.match(friendlyError({ message: 'invalid peer certificate: UnknownIssuer' }).message, /Could not connect/);
  assert.equal(friendlyError({ message: 'stream disconnected before completion: request timed out' }).message, 'OpenAI did not answer in time. Check the network or VPN, then try again.');
});
