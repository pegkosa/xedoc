import type { Model } from '../protocol/v2/Model';
import type { UserInput } from '../protocol/v2/UserInput';
/** Relative model prices, only to pick a small model for titles (no money is shown). */
export type CostRates = Record<string, { input: number; output: number }>;
export const TITLES_USAGE_ID='xedoc:titles';
export const TITLE_INSTRUCTION='Write a 3-6 word title for this request. Answer with the title only.';
export function shortenTitle(text:string,limit=40):string {
  const first=text.trimStart().split(/\r?\n/,1)[0]?.replace(/\s+/gu,' ').trim()??'';const chars=Array.from(first);
  if(chars.length<=limit)return first||'New chat';const prefix=chars.slice(0,limit-1).join('');const boundary=prefix.lastIndexOf(' ');return (boundary>0?prefix.slice(0,boundary):prefix).trimEnd()+'…';
}
export function firstMessageText(inputs:UserInput[]):string {
  const text=inputs.filter(input=>input.type==='text'&&!input.text_elements.some(element=>element.placeholder==='File references')).map(input=>input.type==='text'?input.text:'').join('\n');
  return text.trim()?text:inputs.map(input=>input.type==='mention'?`File: ${input.name}`:input.type==='image'||input.type==='localImage'?'Image attachment':'').filter(Boolean).join('\n');
}
export function cleanTitle(text:string):string|undefined {
  const line=text.trim().replace(/^```(?:text)?\s*/i,'').split(/\r?\n/,1)[0]?.trim().replace(/^(?:title\s*:\s*|#+\s*)/i,'').replace(/^["'“”‘’`]+|["'“”‘’`.。]+$/gu,'').trim();
  if(!line||line==='[REDACTED]'||!/[\p{L}\p{N}]/u.test(line))return undefined;return shortenTitle(line,50);
}
/** The public model catalog has no price field: configured rates win; otherwise prefer its smallest named text model. */
export function titleModel(models:Model[],rates:CostRates={}):{model:Model;effort:string;basis:'rates'|'catalog size'}|undefined {
  const candidates=models.filter(model=>!model.hidden&&model.inputModalities.includes('text'));
  const price=(model:Model)=>{const rate=rates[model.model];return rate&&Number.isFinite(rate.input)&&Number.isFinite(rate.output)&&rate.input>=0&&rate.output>=0?300*rate.input+20*rate.output:undefined;};
  const priced=candidates.filter(model=>price(model)!==undefined);const size=(model:Model)=>/nano/i.test(model.model)?0:/mini/i.test(model.model)?1:/spark|small/i.test(model.model)?2:/fast|flash/i.test(model.model)?3:/pro|astra/i.test(model.model)?20:10;
  const model=[...(priced.length?priced:candidates)].sort((a,b)=>(priced.length?price(a)!-price(b)!:size(a)-size(b))||a.model.localeCompare(b.model))[0];if(!model)return undefined;
  const efforts=['none','minimal','low','medium','high','xhigh','ultra'];const effort=[...model.supportedReasoningEfforts].sort((a,b)=>{const rank=(s:string)=>{const index=efforts.indexOf(s);return index<0?99:index;};return rank(a.reasoningEffort)-rank(b.reasoningEffort);})[0]?.reasoningEffort??model.defaultReasoningEffort;
  return {model,effort,basis:priced.length?'rates':'catalog size'};
}
