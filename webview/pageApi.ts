declare function acquireVsCodeApi():{postMessage(message:unknown):void};
/** Each navigation invalidates messages and replies from the previous document. */
export function pageApi():{postMessage(message:unknown):void}{
 const api=acquireVsCodeApi();const pageEpoch=document.body.dataset.pageEpoch??'';
 return {postMessage:message=>api.postMessage(message&&typeof message==='object'?{...message,pageEpoch}:message)};
}
