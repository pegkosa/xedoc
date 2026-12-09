import {appendFileSync} from 'node:fs';
const lifecycle=process.argv[2];if(lifecycle)appendFileSync(lifecycle,JSON.stringify({pid:process.pid,event:'start'})+'\n');
// Local-only fixture for exercising the real Codex MCP client. Never calls a model.
import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);if(lifecycle)appendFileSync(lifecycle,JSON.stringify({pid:process.pid,event:request.method})+'\n'); if (request.id === undefined) return;
  let result;
  if (request.method === 'initialize') result = { protocolVersion: request.params.protocolVersion, capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'xedoc-runtime-fixture', version: '1.0.0' } };
  else if (request.method === 'tools/list') result = { tools: [{ name: 'echo', description: 'Return the supplied test text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] };
  else if (request.method === 'tools/call') result = { content: [{ type: 'text', text: request.params.arguments.text }] };
  else if (request.method === 'resources/list') result = { resources: [{ uri: 'xedoc-test://resource', name: 'Runtime test resource', mimeType: 'text/plain' }] };
  else if (request.method === 'resources/templates/list') result = { resourceTemplates: [] };
  else if (request.method === 'resources/read') result = { contents: [{ uri: request.params.uri, mimeType: 'text/plain', text: 'xedoc-resource-ok' }] };
  else if (request.method === 'ping') result = {};
  else { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not found' } }) + '\n'); return; }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n');
});
