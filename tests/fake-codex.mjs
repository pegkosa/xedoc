#!/usr/bin/env node
// Development-only executable; never included in the VSIX and never calls a model.
if (process.argv.includes('--version')) console.log('codex-cli 0.173.0');
else if(process.argv[2]==='login'&&process.argv[3]==='status')console.error('API key configured - sk-demo******AbC12');
else if(process.argv.some(value=>value.startsWith('model_catalog_json='))){process.argv[2]='success';await import('./fake-title-server.mjs');}
else { process.argv[2] = 'workflow-ui'; await import('./fake-server.mjs'); }
