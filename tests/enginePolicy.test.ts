import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { MODES, modeSettings } from '../src/chat/modes';
import type { SandboxPolicy } from '../src/protocol/v2/SandboxPolicy';
import { areModeSettingsAllowed, assertPolicyAllows, buildPolicySandbox, canSpawnSubAgent, isModelAllowed, isModeAllowed, isSandboxPolicyAllowed, loadAdministratorPolicy, parseAdministratorPolicy, policyViolation, readMachinePolicy, resolvePolicy } from '../src/engine/policy';

test('trusted administrator restrictions override machine/user settings without mutating either', () => {
  const user = Object.freeze({ model: 'disallowed', mode: 'full-access' as const, maxSubAgents: 12, analyticsEnabled: true, feedbackEnabled: true, exportEnabled: true });
  const administrator = Object.freeze({ allowedModels: Object.freeze(['approved']), highestMode: 'write' as const, maxSubAgents: 2, disableExport: true, lockAnalyticsOff: true, lockFeedbackOff: true });
  const resolved = resolvePolicy(user, administrator, { allowedModels: null, highestMode: 'full-access', maxSubAgents: 12, disableExport: false });
  assert.equal(resolved.model, 'approved');
  assert.equal(resolved.mode, 'write'); assert.equal(resolved.maxSubAgents, 2);
  assert.equal(resolved.analyticsEnabled, false); assert.equal(resolved.feedbackEnabled, false); assert.equal(resolved.exportEnabled, false);
  assert.equal(resolved.forcedLoginMethod, 'api');
  assert.deepEqual(resolved.locks, { model: true, mode: true, maxSubAgents: true, export: true, analytics: true, feedback: true });
  assert.equal(user.model, 'disallowed'); assert.deepEqual(administrator.allowedModels, ['approved']);
  assert.throws(() => assertPolicyAllows(resolved, { type: 'export' }), /Locked/);
  assert.throws(() => assertPolicyAllows(resolved, { type: 'model', model: 'disallowed' }), /Locked/);
  assert.equal(policyViolation(resolved, { type: 'analytics', enabled: false }), undefined);
  assert.ok(policyViolation(resolved, { type: 'feedback', enabled: true }));
});

test('unrestricted defaults preserve user choices, API-only login and privacy-off defaults', () => {
  const defaults = resolvePolicy();
  assert.equal(defaults.model, ''); assert.equal(defaults.mode, 'read-only'); assert.equal(defaults.maxSubAgents, 'Codex default');
  assert.equal(defaults.exportEnabled, true); assert.equal(defaults.analyticsEnabled, false); assert.equal(defaults.feedbackEnabled, false);
  assert.ok(Object.values(defaults.locks).every(value => !value));
  const selected = resolvePolicy({ model: 'm', mode: 'auto', maxSubAgents: 1, analyticsEnabled: true, exportEnabled: false });
  assert.equal(selected.mode, 'auto'); assert.equal(selected.maxSubAgents, 1); assert.equal(selected.analyticsEnabled, true); assert.equal(selected.exportEnabled, false);
  assert.equal(policyViolation(selected, { type: 'mode', mode: 'auto' }), undefined);
});

test('model allowlists use exact ids, block unknown backend defaults, and allow explicit empty deny-all', () => {
  const restricted = resolvePolicy({}, { allowedModels: ['model-a', 'model-b'] });
  assert.equal(restricted.model, 'model-a');
  for (const id of ['', 'MODEL-A', 'model-a-suffix', '*']) assert.equal(isModelAllowed(restricted.policy, id), false);
  assert.equal(isModelAllowed(restricted.policy, 'model-b'), true);
  const blocked = resolvePolicy({ model: 'model-a' }, { allowedModels: [] });
  assert.equal(blocked.model, null); assert.equal(isModelAllowed(blocked.policy, ''), false);
  assert.equal(resolvePolicy({ model: 'any' }, { allowedModels: null }).model, 'any');
});

test('every mode ceiling clamps higher modes and rejects custom backend combinations under a cap', () => {
  MODES.forEach((ceiling, cap) => {
    const policy = resolvePolicy({}, { highestMode: ceiling.id }).policy;
    MODES.forEach((mode, rank) => {
      assert.equal(isModeAllowed(policy, mode.id), rank <= cap);
      assert.equal(resolvePolicy({ mode: mode.id }, { highestMode: ceiling.id }).mode, rank <= cap ? mode.id : ceiling.id);
      assert.equal(areModeSettingsAllowed(policy, modeSettings(mode.id)), rank <= cap);
    });
  });
  const custom = { ...modeSettings('read-only'), reviewer: 'auto_review' as const };
  assert.equal(areModeSettingsAllowed(resolvePolicy({}, { highestMode: 'write' }).policy, custom), false);
  assert.equal(areModeSettingsAllowed(resolvePolicy().policy, custom), true);
});

test('numeric sub-agent caps constrain Codex default and user choices within the supported 1–12 range', () => {
  for (const preference of ['Codex default', 12] as const) {
    const limited = resolvePolicy({ maxSubAgents: preference }, { maxSubAgents: 3 });
    assert.equal(limited.maxSubAgents, 3); assert.equal(canSpawnSubAgent(limited, 2), true); assert.equal(canSpawnSubAgent(limited, 3), false);
  }
  assert.equal(resolvePolicy({ maxSubAgents: 1 }, { maxSubAgents: 3 }).maxSubAgents, 1);
  assert.throws(() => resolvePolicy({}, { maxSubAgents: 0 }), /1 to 12/);
  assert.ok(policyViolation(resolvePolicy({}, { maxSubAgents: 1 }), { type: 'spawnSubAgent', activeCount: 1 }));
  for (const count of [-1, 0.5, NaN, Infinity]) assert.equal(canSpawnSubAgent(resolvePolicy(), count), false);
  assert.equal(canSpawnSubAgent(resolvePolicy(), 100), true);
});

test('capped modes inspect actual sandbox roots, cwd, network, external and temporary-directory allowances', () => {
  const root = resolve('.test-build/approved');
  const scope = { cwd: join(root, 'project'), workspaceRoots: [root] };
  const capped = resolvePolicy({}, { highestMode: 'write' });
  const canonical = buildPolicySandbox(capped, 'write', scope);
  assert.deepEqual(canonical, { type: 'workspaceWrite', writableRoots: [root], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true });
  assert.equal(isSandboxPolicyAllowed(capped.policy, canonical, scope), true);
  assert.equal(isSandboxPolicyAllowed(capped.policy, { type: 'readOnly', networkAccess: false }, scope), true);
  assert.equal(isSandboxPolicyAllowed(capped.policy, { type: 'readOnly', networkAccess: true }, scope), false);
  assert.equal(isSandboxPolicyAllowed(capped.policy, { type: 'dangerFullAccess' }, scope), false);
  assert.equal(isSandboxPolicyAllowed(capped.policy, { type: 'externalSandbox', networkAccess: 'restricted' }, scope), false);
  assert.equal(isSandboxPolicyAllowed(capped.policy, canonical, { ...scope, cwd: resolve('.test-build/unapproved') }), false);
  assert.equal(isSandboxPolicyAllowed(capped.policy, canonical, { ...scope, workspaceRoots: [] }), false);
  if (canonical.type !== 'workspaceWrite') throw new Error('Expected workspaceWrite');
  const invalid: SandboxPolicy[] = [
    { ...canonical, networkAccess: true }, { ...canonical, excludeTmpdirEnvVar: false }, { ...canonical, excludeSlashTmp: false },
    { ...canonical, writableRoots: [resolve('/')] }, { ...canonical, writableRoots: [root + '-sibling'] },
    { ...canonical, writableRoots: [join(root, '..', 'unapproved')] }, { ...canonical, writableRoots: ['relative'] },
  ];
  for (const sandbox of invalid) assert.equal(isSandboxPolicyAllowed(capped.policy, sandbox, scope), false, JSON.stringify(sandbox));
  assert.equal(isSandboxPolicyAllowed(capped.policy, { ...canonical, writableRoots: [join(root, 'child')] }, scope), true);
  assert.equal(isSandboxPolicyAllowed(resolvePolicy({}, { highestMode: 'read-only' }).policy, canonical, scope), false);
  assert.throws(() => buildPolicySandbox(capped, 'full-access', scope), /Locked/);
  assert.throws(() => buildPolicySandbox(capped, 'write', { ...scope, cwd: resolve('.test-build/unapproved') }), /outside/);
  assert.deepEqual(buildPolicySandbox(capped, 'read-only', scope), { type: 'readOnly', networkAccess: false });
});

test('turn boundary checks combine exact model, complete mode preset and actual sandbox scope', () => {
  const root = resolve('.test-build/approved');
  const scope = { cwd: root, workspaceRoots: [root] };
  const capped = resolvePolicy({}, { allowedModels: ['approved'], highestMode: 'auto' });
  const action = { type: 'turn' as const, model: 'approved', settings: modeSettings('auto'), sandbox: buildPolicySandbox(capped, 'auto', scope), scope };
  assert.equal(policyViolation(capped, action), undefined);
  assert.ok(policyViolation(capped, { ...action, model: 'other' }));
  assert.ok(policyViolation(capped, { ...action, settings: modeSettings('full-access') }));
  assert.ok(policyViolation(capped, { ...action, settings: modeSettings('read-only') }));
  assert.ok(policyViolation(capped, { ...action, sandbox: { type: 'readOnly', networkAccess: false } }));
  assert.ok(policyViolation(capped, { ...action, sandbox: { type: 'dangerFullAccess' } }));
  assert.ok(policyViolation(capped, { type: 'sandboxPolicy', sandbox: { type: 'externalSandbox', networkAccess: 'enabled' }, scope }));
});

test('machine reader ignores workspace/folder settings and keeps explicit null values', () => {
  const seen: string[] = [];
  const policy = readMachinePolicy({ inspect<T>(key: string) {
    seen.push(key);
    const values: Record<string, unknown> = {
      'policy.allowedModels': { defaultValue: ['default'], globalValue: null, workspaceValue: ['workspace'] },
      'policy.highestMode': { globalValue: 'write', workspaceValue: 'full-access' },
      'policy.maxSubAgents': { globalValue: 2, workspaceValue: 12 },
      'policy.disableExport': { defaultValue: false, workspaceValue: true },
      'policy.lockAnalyticsOff': { globalValue: true, workspaceFolderValue: false },
    };
    return values[key] as { globalValue?: T; defaultValue?: T } | undefined;
  } });
  assert.equal(seen.length, 6); assert.equal(policy.allowedModels, null); assert.equal(policy.highestMode, 'write');
  assert.equal(policy.maxSubAgents, 2); assert.equal(policy.disableExport, false); assert.equal(policy.lockAnalyticsOff, true);
});

test('policy parsing rejects malformed, misspelled and permissive-looking invalid restrictions', () => {
  for (const invalid of [null, [], 'policy', { unknown: true }, { allowedModels: '*' }, { allowedModels: [''] }, { allowedModels: [' model'] }, { highestMode: 'plan' }, { maxSubAgents: 13 }, { maxSubAgents: 0 }, { maxSubAgents: -1 }, { maxSubAgents: 1.5 }, { disableExport: 'false' }, { lockFeedbackOff: null }]) {
    assert.throws(() => parseAdministratorPolicy(invalid));
  }
  assert.deepEqual(parseAdministratorPolicy({ allowedModels: ['a', 'a', 'b'] }).allowedModels, ['a', 'b']);
});

test('administrator file loader is explicit, local and fails closed for malformed/unreadable policy', async () => {
  const folder = await mkdtemp(join(process.cwd(), '.test-build/policy-'));
  try {
    const path = join(folder, 'policy.json');
    await assert.rejects(loadAdministratorPolicy('relative.json'), /absolute/);
    await assert.rejects(loadAdministratorPolicy(path), /Cannot read/);
    assert.equal(await loadAdministratorPolicy(path, { optional: true }), undefined);
    await writeFile(path, JSON.stringify({ disableExport: true, allowedModels: ['approved'] }));
    assert.deepEqual(await loadAdministratorPolicy(path), { disableExport: true, allowedModels: ['approved'] });
    await writeFile(path, '{'); await assert.rejects(loadAdministratorPolicy(path), /Invalid/);
    await writeFile(path, JSON.stringify({ maxSubAgents: 100 })); await assert.rejects(loadAdministratorPolicy(path), /Invalid/);
    const directory = join(folder, 'directory'); await mkdir(directory); await assert.rejects(loadAdministratorPolicy(directory), /Cannot read/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('engine settings are additive, machine-scoped where appropriate and have warnings/estimates off', async () => {
  const properties = JSON.parse(await readFile('package.json', 'utf8')).contributes.configuration.properties;
  for (const key of ['allowedModels', 'highestMode', 'maxSubAgents', 'disableExport', 'lockAnalyticsOff', 'lockFeedbackOff']) {
    const setting = properties[`xedoc.policy.${key}`]; assert.equal(setting.scope, 'machine'); assert.equal(setting.policy, undefined);
  }
  assert.equal(properties['xedoc.policy.allowedModels'].default, null);
  assert.equal(properties['xedoc.policy.maxSubAgents'].minimum, 1);
  assert.equal(properties['xedoc.usage.warningLimit'].default, null);
  assert.equal(properties['xedoc.costRates'], undefined, '0.8.0: Xedoc shows no money amounts');
  assert.equal(properties['xedoc.secrets.patterns'],undefined);
  assert.equal(properties['xedoc.checkpoints.retentionDays'],undefined);
});
