import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({ entryPoints: ['tests/runtime-integration.ts'], outfile: '.test-build/runtime-integration.cjs', bundle: true, platform: 'node', format: 'cjs', target: 'node22' });
const result = spawnSync(process.execPath, ['.test-build/runtime-integration.cjs'], { stdio: 'inherit', timeout: 120000 });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
