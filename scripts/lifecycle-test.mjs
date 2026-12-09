import {runProcess} from './reference-build.mjs';
await runProcess(process.execPath,['scripts/interaction-test.mjs','--suite=lifecycle']);
