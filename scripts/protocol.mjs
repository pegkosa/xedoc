import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { spawnSync } from 'node:child_process';

if (process.argv.includes('--regenerate')) {
  const executable = process.env.CODEX_PATH;
  if (!executable) throw new Error('Set CODEX_PATH to the Codex executable for regeneration.');
  for (const [command, out] of [['generate-ts', 'docs/protocol/ts'], ['generate-json-schema', 'docs/protocol/schema']]) {
    const result = spawnSync(executable, ['app-server', command, '--experimental', '--out', out], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error(`${command} failed`);
  }
}
const root = resolve('docs/protocol/ts');
const output = resolve('src/protocol');
const seeds = [
  'ClientRequest', 'ServerNotification', 'ServerRequest', 'ClientNotification', 'InitializeResponse',
  'v2/PermissionsRequestApprovalResponse', 'v2/ConfigReadResponse', 'v2/ConfigRequirementsReadResponse', 'v2/CommandExecResponse', 'v2/McpServerToolCallResponse',
  'v2/ThreadReadResponse', 'v2/ThreadRevertResponse', 'v2/ReviewStartResponse', 'v2/ThreadCompactStartResponse',
  'v2/SkillsListResponse', 'v2/HooksListResponse', 'v2/ConfigWriteResponse',
  ...['ThreadStartResponse', 'ThreadResumeResponse', 'ThreadListResponse', 'ThreadTurnsListResponse', 'ThreadItemsListResponse', 'TurnStartResponse', 'TurnInterruptResponse', 'ModelListResponse', 'CommandExecutionRequestApprovalResponse', 'FileChangeRequestApprovalResponse', 'GetAccountResponse', 'LoginAccountResponse', 'LogoutAccountResponse', 'GetAccountTokenUsageResponse', 'GetAccountRateLimitsResponse', 'ThreadSectionListResponse', 'ThreadSectionCreateResponse', 'ThreadSectionUpdateResponse', 'ThreadSectionDeleteResponse', 'ThreadSectionMoveResponse', 'ThreadSetNameResponse', 'ThreadArchiveResponse', 'ThreadUnarchiveResponse', 'ThreadDeleteResponse', 'ThreadForkResponse', 'ListMcpServerStatusResponse', 'McpServerOauthLoginResponse', 'McpResourceReadResponse', 'McpServerElicitationRequestResponse'].map(name => `v2/${name}`),
];
await rm(output, { recursive: true, force: true });
const copied = new Set();
async function copy(file) {
  if (copied.has(file)) return;
  copied.add(file);
  const content = await readFile(file, 'utf8');
  const target = resolve(output, relative(root, file));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
  for (const match of content.matchAll(/from "([^"]+)"/g)) await copy(resolve(dirname(file), match[1] + '.ts'));
}
for (const seed of seeds) await copy(resolve(root, seed + '.ts'));
console.log(`Copied ${copied.size} generated protocol types (including their import closure).`);
