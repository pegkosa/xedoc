import type { UserInput } from '../protocol/v2/UserInput';

export interface Attachment {
  id: string; kind: 'image' | 'file' | 'mention' | 'folder' | 'selection' | 'skill';
  name: string; path: string; bytes?: number; startLine?: number; endLine?: number; thumbnail?: string;
}
export const ATTACHMENT_NOTE = 'Attached content is sent to the model like any file Codex reads.';
export function attachmentInputs(attachments: Attachment[]): UserInput[] {
  return attachments.map(item => item.kind === 'image' ? {type:'localImage',path:item.path} : item.kind === 'skill' ? {type:'skill',name:item.name,path:item.path} : {type:'mention',name:item.startLine ? `${item.name}:${item.startLine}-${item.endLine ?? item.startLine}` : item.name,path:item.path});
}
export const REFERENCE_PLACEHOLDER='File references';
/** In 0.173.0 a structured mention routes tools; add the disk reference to model-visible text too. */
export function turnInputs(text: string, inputs: UserInput[]): UserInput[] {
  const mentions=inputs.filter((input):input is Extract<UserInput,{type:'mention'}>=>input.type==='mention');
  const references=mentions.length?'Attached references (read from disk as needed):\n'+mentions.map(input=>`- ${JSON.stringify(input.name)}: ${JSON.stringify(input.path)}`).join('\n'):undefined;
  return [...(text.trim()?[{type:'text' as const,text,text_elements:[]}]:[]),...inputs,...(references?[{type:'text' as const,text:references,text_elements:[{byteRange:{start:0,end:new TextEncoder().encode(references).length},placeholder:REFERENCE_PLACEHOLDER}]}]:[])];
}
