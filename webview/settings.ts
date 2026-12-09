/** Inline settings save acknowledgements; preserve drafts, focus and scroll during live connection updates. */
export function installSettings(post:(value:unknown)=>void):void {
 const pending=new Map<string,{key:string;signature:string}>();const dirty=new Set<string>();const errors=new Map<string,string>();let lastFeedback='',lastMcpNotice='',lastMcpTone='';let saved=false;
 const group=(node:HTMLElement)=>node.closest<HTMLElement>('[data-setting-group]');
 const key=(node:HTMLElement)=>node.dataset.setting??group(node)?.dataset.settingGroup;
 const root=()=>document.getElementById('settingsRoot');
 const controls=(scope:ParentNode)=>[...scope.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input,select')];
 function feedback(text:string,error=false){lastFeedback=text;saved=!error;const status=document.getElementById('settingsFeedback');if(status){status.textContent=text;status.classList.toggle('error-text',error);}}
 function errorFor(name:string,message?:string){if(message)errors.set(name,message);else errors.delete(name);for(const node of controls(document)){if(key(node)!==name)continue;node.setAttribute('aria-invalid',String(!!message));const field=node.closest('.setting-field')??group(node)??node.parentElement;field?.querySelector('.field-error')?.remove();if(message){const p=document.createElement('p');p.className='field-error';p.setAttribute('role','alert');p.textContent=message;field?.append(p);}}}
 function value(name:string):unknown {
  const node=document.querySelector<HTMLInputElement|HTMLSelectElement>(`[data-setting="${name}"]`);
  if(node){if(!node.checkValidity())throw new Error(node.validationMessage);return node instanceof HTMLInputElement?(node.type==='checkbox'?node.checked:node.type==='number'?Number(node.value):node.value):node.value;}
  if(name==='usage.warningLimit'){const period=(document.getElementById('settingsWarning') as HTMLSelectElement).value;const amount=document.getElementById('settingsWarningTokens') as HTMLInputElement;if(period==='off')return null;if(!amount.checkValidity())throw new Error('Enter a positive whole token warning amount.');return {period,tokens:Number(amount.value)};}
 }
 function save(name:string){dirty.add(name);try{const next=value(name);errorFor(name);const id=crypto.randomUUID();pending.set(id,{key:name,signature:JSON.stringify(next)});feedback('Saving…');post({type:'setPreference',requestId:id,key:name,value:next});}catch(error){const text=error instanceof Error?error.message:'Check this value.';errorFor(name,text);feedback(text,true);}}
 document.addEventListener('input',event=>{if(event.target instanceof HTMLElement){const name=key(event.target);if(name)dirty.add(name);}});
 document.addEventListener('change',event=>{if(!(event.target instanceof HTMLElement)||!root()?.contains(event.target))return;const name=key(event.target);if(event.target.id==='settingsWarning')(document.getElementById('settingsWarningTokens') as HTMLInputElement).disabled=(event.target as HTMLSelectElement).value==='off';if(name)save(name);});
 window.addEventListener('message',event=>{
  const message=event.data;
  if(message?.type==='pageNotice'){lastMcpNotice=String(message.message);lastMcpTone=message.tone==='ok'?'ok':'';const notice=document.getElementById('mcpNotice');if(notice){notice.textContent=lastMcpNotice;notice.classList.toggle('mcp-notice-ok',lastMcpTone==='ok');}else feedback(lastMcpNotice);
    const busy=document.querySelector<HTMLButtonElement>('[data-action=reloadMcp][aria-busy=true]');if(busy){busy.disabled=false;busy.removeAttribute('aria-busy');const label=[...busy.childNodes].find(child=>child.nodeType===3&&child.textContent?.trim());if(label)label.textContent=' Reload settings';}return;}
  if(message?.type==='settingResult'){
   const request=pending.get(message.requestId);if(!request)return;pending.delete(message.requestId);
   if(message.ok){if(message.cancelled){const node=document.querySelector<HTMLInputElement|HTMLSelectElement>(`[data-setting="${request.key}"]`);if(node&&JSON.stringify(value(request.key))===request.signature)node.value=message.value;dirty.delete(request.key);errorFor(request.key);feedback('Sound unchanged.');return;}try{if(JSON.stringify(value(request.key))===request.signature)dirty.delete(request.key);}catch{/* Newer incomplete edits stay on screen. */}errorFor(request.key);feedback('Saved.');}
   else{const text=typeof message.message==='string'?message.message:'Could not save. Try again.';errorFor(request.key,text);feedback(text,true);}return;
  }
  if(message?.type!=='settingsContent'||typeof message.html!=='string'||!root())return;
  const active=document.activeElement instanceof HTMLElement?document.activeElement:undefined;const focusedId=active?.id;const focusAction=active?.dataset.action,focusValue=active?.dataset.value,focusCopy=active?.dataset.copyTarget;const selection=active instanceof HTMLInputElement&&active.type==='text'?[active.selectionStart,active.selectionEnd] as const:undefined;
  const drafts=new Map<string,{html?:string;values?:{id:string;value:string;checked?:boolean}[]}>();
  for(const name of dirty){const section=document.querySelector<HTMLElement>(`[data-setting-group="${name}"]`);drafts.set(name,{html:section?.innerHTML,values:controls(document).filter(node=>key(node)===name).map(node=>({id:node.id,value:node.value,checked:node instanceof HTMLInputElement?node.checked:undefined}))});}
  const open=[...document.querySelectorAll<HTMLDetailsElement>('.settings-details')].map(node=>node.open);const top=window.scrollY;
  const template=document.createElement('template');template.innerHTML=message.html;const next=template.content.querySelector('#settingsRoot');if(!next)return;root()!.replaceWith(next);
  for(const [name,draft]of drafts){const section=document.querySelector<HTMLElement>(`[data-setting-group="${name}"]`);if(section&&draft.html!==undefined)section.innerHTML=draft.html;for(const value of draft.values??[]){const node=document.getElementById(value.id);if(node instanceof HTMLInputElement||node instanceof HTMLSelectElement){node.value=value.value;if(node instanceof HTMLInputElement&&value.checked!==undefined)node.checked=value.checked;}}}
  document.querySelectorAll<HTMLDetailsElement>('.settings-details').forEach((node,index)=>{node.open=open[index]??node.open;});
  for(const [name,message]of errors)errorFor(name,message);feedback(lastFeedback,!saved);const notice=document.getElementById('mcpNotice');if(notice&&!document.querySelector('[data-action=reloadMcp][aria-busy=true]')){notice.textContent=lastMcpNotice;notice.classList.toggle('mcp-notice-ok',lastMcpTone==='ok');}
  if((focusedId||focusAction||focusCopy)&&document.hasFocus()){/* never take focus from VS Code */const node=focusedId?document.getElementById(focusedId):focusCopy?document.querySelector<HTMLElement>(`[data-copy-target="${CSS.escape(focusCopy)}"]`):document.querySelector<HTMLElement>(`[data-action="${CSS.escape(focusAction!)}"]${focusValue?`[data-value="${CSS.escape(focusValue)}"]`:''}`);node?.focus({preventScroll:true});if(selection&&node instanceof HTMLInputElement)node.setSelectionRange(selection[0],selection[1]);}window.scrollTo(0,top);
 });
 if(root())post({type:'settingsReady'});
}
