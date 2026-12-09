import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackendError } from '../src/backend/errors';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { AppServerClient, RpcError } from '../src/backend/rpc';

function fake(mode = 'normal', timeoutMs = 2000): AppServerClient {
  return new AppServerClient({ executable: process.execPath, args: [resolve('tests/fake-server.mjs'), mode], timeoutMs });
}

test('every server launch appends the mandatory API-key login policy', async () => {
  const client = fake('inspect-startup');
  try {
    const result = await client.start();
    assert.deepEqual(JSON.parse(result.userAgent), ['inspect-startup', '-c', 'forced_login_method="api"']);
  } finally { client.dispose(); }
});

test('handshake is shared, initialized precedes requests, out of order responses stay correlated', async () => {
  const client = fake('reverse');
  try {
    const [a, b] = await Promise.all([client.start(), client.start()]);
    assert.deepEqual(a, b);
    const [first, second] = await Promise.all([client.request('thread/list', { limit: 1 }), client.request('thread/list', { limit: 2 })]);
    assert.equal(first.nextCursor, '1');
    assert.equal(second.nextCursor, '2');
  } finally { client.dispose(); }
});

test('stream frames preserve multibyte UTF-8 across chunks', async () => {
  const client = fake('unicode');
  try {
    const notification = once(client, 'notification');
    await client.request('thread/list', {});
    const [event] = await notification;
    assert.equal(event.params.delta, 'hello 🌍');
  } finally { client.dispose(); }
});

test('server approval request keeps string id and can be answered only once', async () => {
  const client = fake('approval');
  try {
    const approval = once(client, 'serverRequest');
    await client.request('thread/list', {});
    const [request] = await approval;
    const reply = once(client, 'notification');
    client.respond(request.id, { decision: 'decline' });
    assert.deepEqual((await reply)[0].params, { id: 'approval-1', result: { decision: 'decline' } });
    assert.throws(() => client.respond(request.id, {}), /no longer pending/);
  } finally { client.dispose(); }
});

test('unsupported server requests receive an explicit error', async () => {
  const client = fake('unsupported');
  try {
    const reply = once(client, 'notification');
    await client.request('thread/list', {});
    assert.equal((await reply)[0].params.error.code, -32601);
  } finally { client.dispose(); }
});

test('RPC errors retain code and data', async () => {
  const client = fake('rpc-error');
  try {
    await assert.rejects(client.request('thread/list', {}), error => error instanceof RpcError && error.code === -32602 && error.message === 'Bad params');
  } finally { client.dispose(); }
});

test('request timeout rejects and disposal rejects other pending calls', async () => {
  // This test targets requests after initialization; allow process startup under the parallel suite load.
  const client = fake('hang', 1500);
  try {
    await client.start();
    await assert.rejects(client.request('thread/list', {}), /timed out/);
    const pending = client.request('thread/list', {});
    await new Promise(resolve => setImmediate(resolve));
    client.dispose();
    await assert.rejects(pending, /disposed/);
  } finally { client.dispose(); }
});

test('crash rejects all in flight requests and emits once; no silent model retry', async () => {
  const client = fake('crash');
  let crashes = 0;
  client.on('crash', () => crashes++);
  try {
    const results = await Promise.allSettled([client.request('thread/list', {}), client.request('thread/list', {})]);
    assert.ok(results.every(result => result.status === 'rejected' && result.reason instanceof BackendError));
    assert.equal(crashes, 1);
    await assert.rejects(client.request('thread/list', {}), /Restart Backend/);
  } finally { client.dispose(); }
});

test('malformed startup and missing executable fail without dangling requests', async () => {
  for (const client of [fake('malformed'), new AppServerClient({ executable: '/missing/xedoc-codex' })]) {
    try { await assert.rejects(client.start()); }
    finally { client.dispose(); }
  }
});

test('initialize timeout terminates startup and reports a crash', async () => {
  const client = fake('startup-hang', 300);
  let crash = false;
  client.on('crash', () => { crash = true; });
  try { await assert.rejects(client.start(), /timed out/); assert.ok(crash); }
  finally { client.dispose(); }
});

test('a malformed frame prevents later frames in the same chunk from reviving crashed UI state', async () => {
  const client = fake('malformed-tail');
  let notifications = 0;
  client.on('notification', () => notifications++);
  try {
    await assert.rejects(client.request('thread/list', {}), /malformed/);
    assert.equal(notifications, 0);
  } finally { client.dispose(); }
});
