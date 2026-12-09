import {execFile} from 'node:child_process';
/** Accept only a key already masked by Codex; never forward raw command output. */
export function maskedLoginHint(output:string):string|undefined {
  const mask=/(?:^|\s)(sk-[A-Za-z0-9_-]{0,16})[*•]{2,}([A-Za-z0-9_-]{0,12})(?=\s|$)/u.exec(output);
  return mask?`${mask[1]}••••${mask[2]}`:undefined;
}
/** account/read exposes no hint; getAuthStatus.authToken can expose a full key. */
export function readMaskedLoginStatus(executable:string,home:string):Promise<string|undefined>{
  return new Promise(resolve=>execFile(executable,['login','status'],{env:{...process.env,CODEX_HOME:home},timeout:4000,maxBuffer:16384,windowsHide:true},(error,stdout,stderr)=>{
    // Do not log output or errors: execFile errors may include stdout/stderr.
    resolve(error?undefined:maskedLoginHint(stdout)||maskedLoginHint(stderr));
  }));
}
