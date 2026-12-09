import type {Thread} from '../protocol/v2/Thread';
import type {ChatState} from './state';

/** Only this client's conversations belong in Xedoc's history, never exec/helpers. */
export function isXedocThread(thread:Thread):boolean {
  if(thread.ephemeral||thread.parentThreadId||thread.source==='exec'||typeof thread.source==='object'&&'subAgent' in thread.source)return false;
  if(thread.originator&&thread.originator!=='xedoc')return false;
  return thread.originator==='xedoc'||thread.threadSource==='xedoc'||typeof thread.source==='object'&&'custom' in thread.source&&thread.source.custom==='xedoc';
}

/** A title is not evidence of use. Preview is the protocol's first-user-message summary. */
export function isUsedChat(thread:Thread,state?:ChatState):boolean {
  return isXedocThread(thread)&&(!!thread.preview.trim()||!!state?.rows.some(row=>row.kind==='user')||thread.turns.some(turn=>turn.items.some(item=>item.type==='userMessage')));
}
