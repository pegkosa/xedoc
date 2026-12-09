/** Shared-PC browser checks wait at case boundaries when MemAvailable is low. */
import {readFile} from 'node:fs/promises';
export async function availableMemoryMb(){
 if(process.platform!=='linux')return Infinity;
 const value=(await readFile('/proc/meminfo','utf8')).match(/^MemAvailable:\s+(\d+) kB/m);
 if(!value)throw new Error('Cannot read available memory for browser tests');
 return Math.floor(Number(value[1])/1024);
}
export async function waitForTestMemory(){
 let paused=false;
 while(await availableMemoryMb()<3000){if(!paused){console.log('PAUSED: browser validation needs at least 3000 MB available memory');paused=true;}await new Promise(done=>setTimeout(done,1000));}
 if(paused)console.log('RESUMED: available memory is at least 3000 MB');
}
export const testBrowserArgs=['--renderer-process-limit=2','--process-per-site'];
