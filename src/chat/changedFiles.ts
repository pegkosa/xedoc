import type { FileUpdateChange } from '../protocol/v2/FileUpdateChange';
export interface ChangedFile { path: string; added: number | null; removed: number | null; rowId?: string; index?: number; checkpointId?: string }
/** A changed file inside the chat's folder is shown relative to it (src/app.ts); others keep their full path. */
export function pathInFolder(path: string, folder: string | undefined): string {
  const base = folder?.replace(/[\\/]+$/, '');
  return base && path.length > base.length + 1 && path.startsWith(base) && /[\\/]/.test(path[base.length]!) ? path.slice(base.length + 1) : path;
}
export function patchCounts(diff: string): {added:number;removed:number} {
  let added=0,removed=0;for(const line of diff.split('\n')){if(line.startsWith('+')&&!line.startsWith('+++'))added++;if(line.startsWith('-')&&!line.startsWith('---'))removed++;}return {added,removed};
}
/** A complete replacement hunk, trimming the common prefix/suffix. Binary data has no invented line counts. */
export function filePatch(path: string, before: Buffer|undefined, after: Buffer|undefined): FileUpdateChange {
  const lines=(bytes:Buffer|undefined):string[]=>bytes?.length?bytes.toString('utf8').replace(/\n$/,'').split('\n'):[];
  const a=lines(before),b=lines(after);let start=0,end=0;
  while(start<a.length&&start<b.length&&a[start]===b[start])start++;
  while(end<a.length-start&&end<b.length-start&&a[a.length-1-end]===b[b.length-1-end])end++;
  const old=a.slice(start,a.length-end),next=b.slice(start,b.length-end);
  const diff=`--- ${before?'a/'+path:'/dev/null'}\n+++ ${after?'b/'+path:'/dev/null'}\n@@ -${old.length?start+1:start},${old.length} +${next.length?start+1:start},${next.length} @@\n`+[...old.map(line=>'-'+line),...next.map(line=>'+'+line)].join('\n')+'\n';
  return {path,kind:!before?{type:'add'}:!after?{type:'delete'}:{type:'update',move_path:null},diff};
}
