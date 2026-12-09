import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, lstat, writeFile, rm, chmod } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Attachment } from './contextInputs';
export { attachmentInputs, ATTACHMENT_NOTE, type Attachment } from './contextInputs';

export function imageType(data: Uint8Array): string | undefined {
  const bytes=Buffer.from(data);
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'jpeg';
  if (['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString())) return 'gif';
  if (bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP') return 'webp';
  return undefined;
}
export function attachmentLimit(megabytes: unknown): number {
  if (typeof megabytes!=='number' || !Number.isInteger(megabytes) || megabytes<1 || megabytes>50) throw new Error('Attachment limit must be a whole number from 1 to 50 MB.');
  return megabytes*1024*1024;
}
/** Stores only user-chosen copies. Mentions continue to refer to the original file. */
export class AttachmentStore {
  constructor(readonly home: string, private readonly limit: () => number) {}
  directory(thread: string): string {
    if (!/^[\w-]{1,128}$/.test(thread)) throw new Error('This chat has an invalid attachment folder.');
    return join(this.home,'attachments',thread);
  }
  async add(thread: string, name: string, data: Uint8Array, imageOnly=false): Promise<Attachment> {
    const bytes=Buffer.from(data); if (!bytes.length) throw new Error('The attachment is empty.');
    if (bytes.length>this.limit()) throw new Error(`This attachment exceeds the ${Math.round(this.limit()/1024/1024)} MB size limit.`);
    if (/\.(mp3|wav|ogg|m4a|flac|aac|opus|wma)$/i.test(name)) throw new Error('Audio attachments are not supported.');
    const image=imageType(bytes);
    if (imageOnly && !image) throw new Error('Choose a PNG, JPEG, GIF or WebP image.');
    const directory=this.directory(thread);
    await mkdir(join(this.home,'attachments'),{recursive:true,mode:0o700});
    if ((await lstat(join(this.home,'attachments'))).isSymbolicLink()) throw new Error('The attachment folder must be a real folder, not a link.');
    await mkdir(directory,{recursive:true,mode:0o700});
    for(const folder of [join(this.home,'attachments'),directory]) {
      if ((await lstat(folder)).isSymbolicLink()) throw new Error('The attachment folder must be a real folder, not a link.');
      if(process.platform!=='win32') await chmod(folder,0o700);
    }
    const id=randomUUID(); const display=basename(name.replaceAll('\\','/')) || `image.${image ?? 'bin'}`;
    const safe=display.replace(/[^\p{L}\p{N}._()-]/gu,'_').slice(-120) || 'attachment';
    const path=join(directory,`${id}-${safe}`);
    await writeFile(path,bytes,{mode:0o600,flag:'wx'});
    return {id,kind:image?'image':'file',name:display,path,bytes:bytes.length};
  }
  async copy(thread: string, path: string, imageOnly=false): Promise<Attachment> {
    const chunks: Buffer[]=[]; let size=0;
    for await(const part of createReadStream(path)) { const chunk=Buffer.from(part); size+=chunk.length; if(size>this.limit()) throw new Error(`This attachment exceeds the ${Math.round(this.limit()/1024/1024)} MB size limit.`); chunks.push(chunk); }
    return this.add(thread,basename(path),Buffer.concat(chunks),imageOnly);
  }
  async removeThread(thread: string): Promise<void> { await rm(this.directory(thread),{recursive:true,force:true}); }
}
