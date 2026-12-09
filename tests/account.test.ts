import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { AppServerClient } from '../src/backend/rpc';
import { AccountService } from '../src/backend/account';

function fake(mode: string): AppServerClient { return new AppServerClient({ executable: process.execPath, args: [resolve('tests/fake-server.mjs'), mode], timeoutMs: 3000 }); }

test('API-key login/change/logout expose only sanitized account state and supported usage', async () => {
  const client = fake('workflow-no-account');
  const account = new AccountService(client, '0.173.0');
  try {
    await account.refresh(); assert.equal(account.state.signedIn, false);
    assert.equal(account.state.subAgentLimit, 4, 'Account reports the running server configuration');
    await account.login('sk-test-do-not-store'); assert.equal(account.state.signedIn, true);
    assert.equal(account.state.keyHint, 'sk-••••••••tore');
    const reopened = new AccountService(client, '0.173.0'); await reopened.refresh();
    assert.equal(reopened.state.keyHint, undefined, 'The protocol exposes no key hint; do not read auth.json');
    assert.equal(account.state.recordedTokens, '42');
    assert.ok(account.state.rateLimits?.includes('not provided'));
    assert.ok(!JSON.stringify(account.state).includes('sk-test'));
    await account.login('sk-test-replacement');
    await account.logout(); assert.equal(account.state.signedIn, false); assert.equal(account.state.keyHint, undefined);
  } finally { client.dispose(); }
});

test('login errors cannot leak the entered key through diagnostics or account state', async () => {
  const client = fake('workflow-account-error');
  const account = new AccountService(client, '0.173.0');
  const diagnostics: string[] = [];
  client.on('stderr', text => diagnostics.push(String(text)));
  try {
    await account.refresh();
    await assert.rejects(account.login('sk-test-private-value'), /sign.in|API.key/i);
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!JSON.stringify([account.state, diagnostics]).includes('sk-test-private-value'));
  } finally { client.dispose(); }
});
