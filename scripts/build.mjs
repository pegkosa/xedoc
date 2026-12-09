import { build, context } from 'esbuild';
import { existsSync } from 'node:fs';
import { mkdir, copyFile,rm } from 'node:fs/promises';
await rm('dist/sounds.js',{force:true});
await mkdir('dist/codicons', { recursive: true });
for (const name of ['codicon.css', 'codicon.ttf']) await copyFile(`node_modules/@vscode/codicons/dist/${name}`, `dist/codicons/${name}`);

const entries = [
  { entryPoints: ['webview/sidebar.ts'], outfile: 'dist/sidebar.js', platform: 'browser', format: 'iife', target: 'es2022' },
  { entryPoints: ['webview/mcp.ts'], outfile: 'dist/mcp.js', platform: 'browser', format: 'iife', target: 'es2022' },
  { entryPoints: ['src/extension.ts'], outfile: 'dist/extension.cjs', platform: 'node', format: 'cjs', external: ['vscode'], target: 'node20' },
  { entryPoints: ['webview/account.ts'], outfile: 'dist/account.js', platform: 'browser', format: 'iife', target: 'es2022' },
];
if (existsSync('webview/main.ts')) entries.push({ entryPoints: ['webview/main.ts'], outfile: 'dist/webview.js', platform: 'browser', format: 'iife', target: 'es2022' });
for (const entry of entries) {
  const options = { ...entry, bundle: true, minify: true, logLevel: 'info', legalComments: 'none' };
  if (process.argv.includes('--watch')) await (await context(options)).watch();
  else await build(options);
}
