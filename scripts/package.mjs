import { readFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

if (process.argv.length > 2) throw new Error('Xedoc builds one universal VSIX; no platform arguments are supported.');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
};
await mkdir('dist', { recursive: true });
const output = `dist/xedoc-${pkg.version}.vsix`;
run(process.execPath, ['node_modules/@vscode/vsce/vsce', 'package', '--no-dependencies', '--no-rewrite-relative-links', '--out', output]);
run(process.env.PYTHON ?? 'python3', ['scripts/normalize_vsix.py', output]);
run(process.env.PYTHON ?? 'python3', ['scripts/verify_vsix.py', output]);
