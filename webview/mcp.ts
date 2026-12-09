import {installButtonLayout} from './buttonLayout';
import {pageApi} from './pageApi';
import {installCopy} from './copy';
installButtonLayout();const mcpApi=pageApi();installCopy(message=>mcpApi.postMessage(message));
function expand(id:string,open:boolean):void {
 const section=[...document.querySelectorAll<HTMLElement>('.mcp-server')].find(node=>node.id===id);const button=section?.querySelector<HTMLButtonElement>('[data-mcp-action=toggle]'),body=section?.querySelector<HTMLElement>('[data-mcp-details]');
 if(button&&body){button.setAttribute('aria-expanded',String(open));body.hidden=!open;}
}
document.addEventListener('click',event=>{
 const target=event.target instanceof Element?event.target:undefined;
 if(target?.closest('[data-mcp-add=cancel]')){openAddForm(false);return;}
 if(target?.closest('#mcpAdd'))return;
 if(target?.closest('[data-action=account]')){mcpApi.postMessage({type:'account'});return;}
 const button=target?.closest<HTMLElement>('[data-mcp-action]');if(!button){if(target?.closest('button'))return;const row=target?.closest<HTMLElement>('.mcp-compact-row');const toggle=row?.querySelector<HTMLButtonElement>('[data-mcp-action=toggle]');if(toggle)expand(toggle.dataset.server!,toggle.getAttribute('aria-expanded')!=='true');return;}
 if(button.dataset.mcpAction==='toggle'){expand(button.dataset.server!,button.getAttribute('aria-expanded')!=='true');return;}
 if(button.dataset.mcpAction==='add'){openAddForm(!!addForm?.hidden);return;}
 if(button.dataset.mcpAction==='reload'&&button instanceof HTMLButtonElement)setBusy(button,true);
 mcpApi.postMessage({action:button.dataset.mcpAction,server:button.dataset.server,key:button.dataset.key});
});
// 0.7.5: the Add server form is sent once, outside the redrawn list; it is shown in its place in the Servers card.
const addForm=document.getElementById('mcpAdd');
function placeAddForm():void{const slot=document.getElementById('mcpAddSlot');if(addForm&&slot&&addForm.parentElement!==slot)slot.append(addForm);}
function addField(name:string):HTMLInputElement|HTMLTextAreaElement|null{return addForm?.querySelector<HTMLInputElement|HTMLTextAreaElement>(`[name="${name}"]`)??null;}
function addKind():string{return addForm?.querySelector<HTMLInputElement>('input[name=kind]:checked')?.value??'stdio';}
function showAddKind():void{for(const part of addForm?.querySelectorAll<HTMLElement>('[data-kind]')??[])part.hidden=part.dataset.kind!==addKind();}
function addError(text:string,field?:string):void{const node=document.getElementById('mcpAddError');if(node)node.textContent=text;for(const input of addForm?.querySelectorAll('input,textarea')??[])input.removeAttribute('aria-invalid');const target=field?addField(field):null;if(target){target.setAttribute('aria-invalid','true');target.focus();}}
function openAddForm(open:boolean):void{if(!addForm)return;placeAddForm();addForm.hidden=!open;if(open)addField('name')?.focus();else{(addForm.querySelector('form') as HTMLFormElement|null)?.reset();showAddKind();addError('');document.querySelector<HTMLButtonElement>('[data-mcp-action=add]')?.focus();}}
addForm?.addEventListener('change',event=>{if(event.target instanceof HTMLInputElement&&event.target.name==='kind')showAddKind();});
addForm?.addEventListener('submit',event=>{event.preventDefault();addError('');const save=addForm.querySelector<HTMLButtonElement>('[data-mcp-add=save]');if(save)save.disabled=true;
 mcpApi.postMessage({action:'addServer',server:{name:addField('name')?.value,kind:addKind(),command:addField('command')?.value,env:addField('env')?.value,url:addField('url')?.value,token:addField('token')?.value,headers:addField('headers')?.value}});});
addForm?.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();openAddForm(false);}});
placeAddForm();

let notice='',tone='';
/** Reload settings shows that it works: busy label while running, then the green result line with time and count. */
function setBusy(button:HTMLButtonElement,busy:boolean):void{button.disabled=busy;if(busy)button.setAttribute('aria-busy','true');else button.removeAttribute('aria-busy');const label=[...button.childNodes].find(node=>node.nodeType===3&&node.textContent?.trim());if(label)label.textContent=busy?' Reloading…':' Reload settings';}
function showNotice():void{const node=document.getElementById('mcpNotice');if(node&&!document.querySelector('[data-mcp-action=reload][aria-busy=true]')){node.textContent=notice;node.classList.toggle('mcp-notice-ok',tone==='ok');}}
window.addEventListener('message',event=>{
 if(event.data.type==='pageNotice'){notice=event.data.message;tone=event.data.tone==='ok'?'ok':'';showNotice();const busy=document.querySelector<HTMLButtonElement>('[data-mcp-action=reload][aria-busy=true]');if(busy)setBusy(busy,false);return;}
 if(event.data.type==='openAddForm'){openAddForm(true);return;}
 if(event.data.type==='mcpAddResult'){const save=addForm?.querySelector<HTMLButtonElement>('[data-mcp-add=save]');if(save)save.disabled=false;if(event.data.ok)openAddForm(false);else addError(String(event.data.error??'Could not add the server.'),typeof event.data.field==='string'?event.data.field:undefined);return;}
 if(event.data.type==='focusServer'){expand(event.data.id,true);document.getElementById(event.data.id)?.scrollIntoView();return;}
 if(event.data.type!=='mcpContent'||typeof event.data.html!=='string')return;
 const root=document.getElementById('mcpRoot');if(!root)return;const top=window.scrollY,expanded=[...root.querySelectorAll<HTMLElement>('[data-mcp-action=toggle][aria-expanded=true]')].map(node=>node.dataset.server!);
 const active=document.activeElement instanceof HTMLButtonElement&&!addForm?.contains(document.activeElement)?{...document.activeElement.dataset}:undefined;
 // The form keeps its values, focus and cursor while the list around it is redrawn.
 const typing=addForm?.contains(document.activeElement)?document.activeElement as HTMLInputElement:undefined,cursor=typing&&'selectionStart' in typing?[typing.selectionStart,typing.selectionEnd]:undefined;
 addForm?.remove();root.innerHTML=event.data.html;placeAddForm();if(typing&&document.hasFocus()){typing.focus({preventScroll:true});if(cursor&&typeof cursor[0]==='number')try{typing.setSelectionRange(cursor[0],cursor[1]??cursor[0]);}catch{/* radio buttons have no cursor */}}
 showNotice();for(const id of expanded)expand(id,true);
 if(active&&document.hasFocus()){/* never take focus from VS Code */const button=[...root.querySelectorAll<HTMLButtonElement>('button')].find(node=>Object.entries(active).every(([key,value])=>node.dataset[key]===value));button?.focus({preventScroll:true});}window.scrollTo(0,top);
});
mcpApi.postMessage({action:'ready'});
