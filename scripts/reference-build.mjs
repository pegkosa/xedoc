/** A separately built, read-only Git archive. Never mutates repository Git metadata. */
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,readFile,chmod,symlink} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
export function runProcess(command,args,cwd=process.cwd(),stdio='inherit'){
 return new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd,stdio});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(`${command} exited ${code}`)));});
}
export async function referenceBuild(commit){
 assert.match(commit,/^[0-9a-f]{7,40}$/);const root=await mkdtemp('/tmp/xedoc-reference-'+commit+'-'),files=[];
 await new Promise((resolve,reject)=>{const archive=spawn('git',['archive',commit],{stdio:['ignore','pipe','inherit']}),extract=spawn('tar',['-x','-C',root],{stdio:['pipe','inherit','inherit']});archive.stdout.pipe(extract.stdin);let count=0;for(const child of [archive,extract]){child.on('error',reject);child.on('exit',code=>{if(code!==0)reject(Error('Read-only Git archive failed'));else if(++count===2)resolve();});}});
 async function protect(path){for(const entry of await readdir(path,{withFileTypes:true})){const full=join(path,entry.name);if(entry.isDirectory()){await protect(full);await chmod(full,0o555);}else if(entry.isFile()){files.push(full);await chmod(full,0o444);}}}await protect(root);
 async function digest(){const hash=createHash('sha256');for(const file of files.sort()){hash.update(relative(root,file));hash.update(await readFile(file));}return hash.digest('hex');}
 const before=await digest();await symlink(join(process.cwd(),'node_modules'),join(root,'node_modules'),'dir');await runProcess(process.execPath,['scripts/build.mjs'],root);
 return {root,commit,digest:before,files:files.length,async verify(){assert.equal(await digest(),before,'Archived source changed');}};
}
