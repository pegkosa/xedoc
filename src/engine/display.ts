import type { SecretMasker } from './secrets';
/** Separate display copy: never mutate protocol history, raw rows or action targets. */
export function maskDisplay<T>(value:T,masker:SecretMasker):T {
  if(typeof value==='string')return masker.mask(value) as T;
  if(Array.isArray(value))return value.map(item=>maskDisplay(item,masker)) as T;
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,maskDisplay(item,masker)])) as T;
  return value;
}
