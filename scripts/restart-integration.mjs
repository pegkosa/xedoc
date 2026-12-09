import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
await build({entryPoints:['tests/restart-integration.ts'],outfile:'.test-build/restart-integration.cjs',bundle:true,platform:'node',format:'cjs',target:'node22'});
const result=spawnSync(process.execPath,['.test-build/restart-integration.cjs'],{stdio:'inherit'});process.exitCode=result.status??1;
