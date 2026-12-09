import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({ entryPoints: ['tests/catalog-integration.ts'], outfile: '.test-build/catalog-integration.cjs', bundle: true, platform: 'node', format: 'cjs', target: 'node22' });
const result = spawnSync(process.execPath, ['.test-build/catalog-integration.cjs'], { stdio: 'inherit', timeout: 90000 });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
