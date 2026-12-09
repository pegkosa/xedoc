import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({ entryPoints: ['tests/verify-modes.ts'], outfile: '.test-build/verify-modes.cjs', bundle: true, platform: 'node', format: 'cjs', target: 'node22' });
const result = spawnSync(process.execPath, ['.test-build/verify-modes.cjs'], { stdio: 'inherit', timeout: 90000 });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
