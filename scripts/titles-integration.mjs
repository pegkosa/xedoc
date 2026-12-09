import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({entryPoints:['tests/titles-integration.ts'],outfile:'.test-build/titles-integration.cjs',bundle:true,platform:'node',format:'cjs',target:'node22'});
const result=spawnSync(process.execPath,['.test-build/titles-integration.cjs'],{stdio:'inherit'});process.exitCode=result.status??1;
