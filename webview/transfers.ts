/** Detect user file transfers without treating normal text/HTML paste as an upload. */
export function isFileTransfer(transfer: { types: readonly string[]; items?: ArrayLike<{ kind: string }>; files?: { length: number } } | null): boolean {
  return !!transfer && (transfer.types.includes('Files') || !!transfer.files?.length || Array.from(transfer.items ?? []).some(item => item.kind === 'file'));
}
export async function filePayload(file: File, limit: number): Promise<{name:string;base64:string;mime:string;imageOnly:boolean}> {
  if(file.size>limit)throw new Error(`This attachment exceeds the ${Math.round(limit/1024/1024)} MB size limit.`);
  if(file.type.startsWith('audio/'))throw new Error('Audio attachments are not supported.');
  const bytes=new Uint8Array(await file.arrayBuffer());let binary='';
  for(let offset=0;offset<bytes.length;offset+=32768)binary+=String.fromCharCode(...bytes.subarray(offset,offset+32768));
  return {name:file.name,base64:btoa(binary),mime:file.type,imageOnly:file.type.startsWith('image/')};
}
