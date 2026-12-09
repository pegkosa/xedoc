import { build } from 'esbuild';
import { readdir, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import {coverageGate,rejectSkippedTests} from './coverage-gate.mjs';

await mkdir('.test-build', { recursive: true });
await rejectSkippedTests();
const names=await readdir('tests');
const tests = names.filter(name => name.endsWith('.test.ts'));
if (!tests.length) throw new Error('No tests found');
await build({ entryPoints: tests.map(name => `tests/${name}`), outdir: '.test-build', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', target: 'node22' });
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=2', ...tests.map(name => `.test-build/${name.replace('.ts', '.cjs')}`),...names.filter(name=>name.endsWith('.test.mjs')).map(name=>'tests/'+name)], { encoding:'utf8',maxBuffer:16*1024*1024 });
process.stdout.write(result.stdout??'');process.stderr.write(result.stderr??'');
process.exitCode = result.status ?? 1;
if(!process.exitCode&&(!/# skipped 0\b/.test(result.stdout)||!/# todo 0\b/.test(result.stdout)))throw new Error('Skipped/todo tests are forbidden.');

if (!process.exitCode) {
  const packaging = spawnSync(process.env.PYTHON ?? 'python3', ['tests/test_package.py'], { stdio: 'inherit' });
  process.exitCode = packaging.status ?? 1;
}
if(!process.exitCode){
 for(const script of ['scripts/build.mjs','scripts/interaction-test.mjs','scripts/lifecycle-test.mjs','scripts/closing-test.mjs','scripts/pages-test.mjs','scripts/release-test.mjs','scripts/ui-test.mjs','scripts/perf-test.mjs','scripts/layout-test.mjs','scripts/scaling-test.mjs']){
  const result=spawnSync(process.execPath,[script],{stdio:'inherit'});if(result.status!==0){process.exitCode=result.status??1;break;}
 }
 if(!process.exitCode)await coverageGate();
}
