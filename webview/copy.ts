/** Shared, acknowledged clipboard feedback for every Xedoc webview copy button. */
export function installCopy(post:(message:unknown)=>void):void {
  const live=document.createElement('span');live.className='sr-only';live.setAttribute('role','status');live.setAttribute('aria-live','polite');live.setAttribute('aria-atomic','true');live.id='copyAnnouncement';document.body.append(live);
  type Copy={key:string;button:HTMLButtonElement;original:string;label:string;timer?:number;timeout?:number;pending:boolean};
  const requests=new Map<string,Copy>();const active=new Map<string,Copy>();
  function key(button:HTMLButtonElement):string {
    if(button.dataset.copyKey)return button.dataset.copyKey;
    if(button.classList.contains('copy-code')){const row=button.closest<HTMLElement>('[data-row-id]');if(row)return `${row.dataset.rowId}:code:${[...row.querySelectorAll('.copy-code')].indexOf(button)}`;}
    return button.dataset.copyTarget??(button.dataset.copyKey=crypto.randomUUID());
  }
  function paint(button:HTMLButtonElement,copy:Copy):void {if(button.textContent!==copy.label)button.textContent=copy.label;button.disabled=copy.pending;}
  function finish(copy:Copy,ok:boolean):void {
    window.clearTimeout(copy.timeout);copy.pending=false;copy.label=ok?'Copied ✓':'Copy failed';paint(copy.button,copy);live.textContent='';queueMicrotask(()=>{live.textContent=copy.label;});
    copy.timer=window.setTimeout(()=>{active.delete(copy.key);for(const button of document.querySelectorAll<HTMLButtonElement>('.copy-code,[data-copy-target],[data-copy-text]'))if(key(button)===copy.key){button.textContent=copy.original;button.disabled=false;}},1500);
  }
  document.addEventListener('click',event=>{
    const button=event.target instanceof Element?event.target.closest<HTMLButtonElement>('button.copy-code,button[data-copy-target],button[data-copy-text]'):null;if(!button||button.disabled)return;
    const target=button.dataset.copyTarget?document.getElementById(button.dataset.copyTarget):null;
    const text=button.dataset.copyText??(button.classList.contains('copy-code')?button.closest('.code-block')?.querySelector('code')?.textContent:target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement?target.value:target?.textContent)??'';
    const id=crypto.randomUUID(),copyKey=key(button),old=active.get(copyKey);window.clearTimeout(old?.timer);
    const copy:Copy={key:copyKey,button,original:old?.original??button.textContent??'Copy',label:button.textContent??'Copy',pending:true};active.set(copyKey,copy);requests.set(id,copy);paint(button,copy);
    copy.timeout=window.setTimeout(()=>{requests.delete(id);finish(copy,false);},5000);
    try{post({type:'copy',requestId:id,text});}catch{requests.delete(id);finish(copy,false);}
  });
  window.addEventListener('message',event=>{const value=event.data;if(value?.type!=='copyResult')return;const copy=requests.get(value.requestId);if(copy){requests.delete(value.requestId);finish(copy,value.ok===true);}});
  // 0.6.0 (P5): only while a "Copied" feedback is showing (before: a full page scan after every change).
  new MutationObserver(()=>{if(!active.size)return;for(const button of document.querySelectorAll<HTMLButtonElement>('.copy-code,[data-copy-target],[data-copy-text]')){const copy=active.get(key(button));if(copy)paint(button,copy);}}).observe(document.body,{childList:true,subtree:true});
}
