import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mcpAddresses, McpReachability, defaultChecker, type McpAddress } from '../src/backend/mcpReach';
import { mcpPresentation, mcpSummary } from '../src/backend/mcpState';
import { compactMcpStatus, mcpToolCount } from '../src/ui/mcpRows';
import { mcpErrorLine } from '../src/ui/mcpStatus';

test('0.7.1: the addresses of an MCP server come from its url, arguments and environment; proxies are noted', () => {
  assert.deepEqual(mcpAddresses({ url: 'https://docs.example.test/mcp' }, {}), [{ host: 'docs.example.test', port: 443, proxied: false }]);
  assert.deepEqual(mcpAddresses({ command: 'uvx', args: ['tool', '--url=http://issues.example.test:8080/api'], env: { ISSUES_URL: 'https://issues.example.test', TOKEN: 'secret' } }, {}).map(a => `${a.host}:${a.port}`),
    ['issues.example.test:8080', 'issues.example.test:443']);
  assert.deepEqual(mcpAddresses({ command: 'local-tool', args: ['--dir', '/data'] }, {}), [], 'a purely local tool has no address');
  const viaProxy = mcpAddresses({ env: { HTTPS_PROXY: 'http://proxy.example.test:3128', SERVICE_URL: 'https://service.example.test', NO_PROXY: '.internal.test' } }, {});
  assert.deepEqual(viaProxy, [{ host: 'service.example.test', port: 443, proxied: true }], 'the proxy address itself is not a server address');
  assert.deepEqual(mcpAddresses({ env: { SERVICE_URL: 'https://a.internal.test' } }, { HTTPS_PROXY: 'http://p:1', NO_PROXY: '.internal.test' }), [{ host: 'a.internal.test', port: 443, proxied: false }], 'NO_PROXY hosts are checked directly');
  assert.deepEqual(mcpAddresses(undefined, {}), []);
});

test('0.7.1: reachability results are cached for a minute; Refresh/Test force a new check', async () => {
  const calls: string[] = []; let up = false;
  const reach = new McpReachability(async (address: McpAddress) => { calls.push(address.host); return up; }, 60_000);
  const address = [{ host: 'a.test', port: 443, proxied: false }, { host: 'b.test', port: 443, proxied: false }];
  assert.deepEqual(await reach.reach(address), { ok: false, hosts: ['a.test', 'b.test'] });
  up = true; assert.deepEqual(await reach.reach(address), { ok: false, hosts: ['a.test', 'b.test'] }, 'cached'); assert.equal(calls.length, 2);
  assert.deepEqual(await reach.reach(address, true), { ok: true, hosts: [] }); assert.equal(calls.length, 4);
  assert.equal(await reach.reach([]), undefined, 'nothing to check');
});

test('0.7.1: the real check connects to a listening port and fails for a closed port and an unknown name', async () => {
  const server = createServer(socket => socket.destroy()); await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as { port: number }).port;
  try {
    assert.equal(await defaultChecker({ host: '127.0.0.1', port, proxied: false }), true);
    server.close(); await new Promise(done => setTimeout(done, 50));
    assert.equal(await defaultChecker({ host: '127.0.0.1', port, proxied: false }), false, 'closed port');
    assert.equal(await defaultChecker({ host: 'no-such-host.invalid', port: 443, proxied: true }), false, 'unknown name, even with a proxy');
  } finally { server.close(); }
});

test('0.7.1: few clear MCP states; "Cannot reach the server" never looks connected', () => {
  const base = { status: 'connected' };
  assert.equal(mcpPresentation(base).label, 'OK'); assert.equal(mcpPresentation({ status: 'notStarted' }).label, 'OK'); assert.equal(mcpPresentation({ status: 'starting' }).label, 'OK');
  assert.equal(mcpPresentation({ ...base, inUse: true }).label, 'In use');
  const unreachable = { ...base, reach: { ok: false, hosts: ['issues.example.test'] } };
  assert.equal(mcpPresentation(unreachable).label, 'Cannot reach the server'); assert.equal(mcpPresentation(unreachable).tone, 'error');
  assert.match(mcpPresentation(unreachable).detail!, /issues\.example\.test\. Check the VPN or network connection/);
  assert.equal(mcpPresentation({ ...unreachable, inUse: true }).label, 'Cannot reach the server', 'a tool call cannot work either');
  assert.equal(mcpPresentation({ status: 'failed', error: 'MCP client failed to start: handshaking with MCP server failed: connection closed' }).label, 'Cannot reach the server');
  assert.equal(mcpPresentation({ status: 'failed', error: 'No such file or directory (os error 2)' }).label, 'Error');
  assert.match(mcpPresentation({ status: 'failed', error: 'No such file or directory (os error 2)' }).detail!, /program was not found/);
  assert.equal(mcpPresentation({ status: 'authenticationRequired' }).label, 'Sign in'); assert.equal(mcpPresentation({ status: 'disabled', reach: { ok: false, hosts: ['x'] } }).label, 'Off');
  // Narrow columns: icon only, and the words on the line under the server.
  assert.ok(compactMcpStatus(unreachable).includes('icon-only')); assert.ok(!compactMcpStatus(unreachable).includes('<span>Cannot'));
  assert.match(mcpErrorLine(unreachable, 'id'), /Cannot reach the server/); assert.equal(mcpErrorLine({ status: 'disabled', reach: { ok: false, hosts: ['x'] } }, 'id'), '');
  assert.match(compactMcpStatus(base), /<span>OK<\/span>/);
  // The tool count of a Test is plain text with its time in the tooltip: no green check.
  const tested = mcpToolCount({ ...base, test: { state: 'ok', tools: 20, at: Date.UTC(2026, 11, 7, 9, 12) } });
  assert.match(tested, />20 tools</); assert.match(tested, /title="Tools found by the test at \d\d:\d\d"/); assert.ok(!tested.includes('codicon-check'));
  assert.equal(mcpSummary([base, unreachable, { status: 'disabled' }]), '3 configured · 1 with a problem'); assert.equal(mcpSummary([base]), '1 configured');
});
