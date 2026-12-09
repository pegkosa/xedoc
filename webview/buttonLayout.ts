/** Explicit icon/text boxes, including labels changed by streaming and copy feedback. */
export function installButtonLayout():void {
 const normalize=(button:HTMLButtonElement):void=>{
  for(const node of [...button.childNodes]){
   if(node.nodeType!==Node.TEXT_NODE||!node.textContent?.trim())continue;
   const label=document.createElement('span');label.className='button-label';label.textContent=node.textContent.trim();node.replaceWith(label);
  }
 };
 document.querySelectorAll<HTMLButtonElement>('button').forEach(normalize);
 const observer=new MutationObserver(records=>{
  const buttons=new Set<HTMLButtonElement>();
  for(const record of records){
   const owner=record.target instanceof Element?record.target.closest('button'):record.target.parentElement?.closest('button');if(owner)buttons.add(owner);
   for(const node of record.addedNodes)if(node instanceof Element){if(node instanceof HTMLButtonElement)buttons.add(node);node.querySelectorAll<HTMLButtonElement>('button').forEach(button=>buttons.add(button));}
  }
  buttons.forEach(normalize);
 });
 observer.observe(document.body,{childList:true,subtree:true});
}
