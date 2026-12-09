import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
await build({entryPoints:['tests/mcp-integration.ts'],outfile:'.test-build/mcp-integration.cjs',bundle:true,platform:'node',format:'cjs',target:'node22'});
const result=spawnSync(process.execPath,['.test-build/mcp-integration.cjs',...process.argv.slice(2)],{stdio:'inherit'});process.exitCode=result.status??1;
