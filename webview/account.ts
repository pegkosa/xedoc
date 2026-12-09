import {installButtonLayout} from './buttonLayout';
installButtonLayout();
import {pageApi} from './pageApi';
import {installSettings} from './settings';
import { installCopy } from './copy';
import { installAudio } from './audio';
const accountApi = pageApi();
let warningDraft:{period:string;tokens:string}|undefined;
function captureWarningDraft():void {warningDraft={period:(document.getElementById('usageWarning') as HTMLSelectElement).value,tokens:(document.getElementById('warningTokens') as HTMLInputElement).value};}
document.addEventListener('input',event=>{if(event.target instanceof HTMLElement&&['usageWarning','warningTokens'].includes(event.target.id))captureWarningDraft();});
installCopy(message=>accountApi.postMessage(message));
installSettings(message=>accountApi.postMessage(message));
installAudio(message => accountApi.postMessage(message));
document.addEventListener('click', event => {
  const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-action]') : null;
  if(!button&&event.target instanceof Element){if(event.target.closest('button,a,input,select'))return;event.target.closest('.settings-mcp-entry')?.querySelector<HTMLButtonElement>('[data-action=mcp]')?.click();return;}
  if(button?.dataset.action==='saveWarning'){const period=(document.getElementById('usageWarning') as HTMLSelectElement).value;accountApi.postMessage({type:'saveWarning',value:period==='off'?null:{period,tokens:Number((document.getElementById('warningTokens') as HTMLInputElement).value)}});}
  else if (button) {
    // Reload settings shows that it works: busy label until the green result line arrives (webview/settings.ts).
    if(button.dataset.action==='reloadMcp'){button.disabled=true;button.setAttribute('aria-busy','true');const label=[...button.childNodes].find(node=>node.nodeType===3&&node.textContent?.trim());if(label)label.textContent=' Reloading…';}
    accountApi.postMessage({ type: button.dataset.action, ...(button.dataset.value?{value:button.dataset.value}:{}) });
  }
});
document.addEventListener('change', event => {
  if(event.target instanceof HTMLSelectElement&&['usageChat','usageZone'].includes(event.target.id))accountApi.postMessage({type:'usageFilter',value:{threadId:(document.getElementById('usageChat') as HTMLSelectElement).value,zone:(document.getElementById('usageZone') as HTMLSelectElement).value}});
  if(event.target instanceof HTMLSelectElement&&event.target.id==='usageWarning'){(document.getElementById('warningTokens') as HTMLInputElement).disabled=event.target.value==='off';captureWarningDraft();}
  if (event.target instanceof HTMLSelectElement && event.target.id === 'maxSubAgents') accountApi.postMessage({ type: 'setMaxSubAgents', value: event.target.value === 'Codex default' ? 'Codex default' : Number(event.target.value) });
});

window.addEventListener('message',event=>{
 const message=event.data,root=document.getElementById('usageRoot');if(message?.type!=='usageContent'||typeof message.html!=='string'||!root)return;
 const active=document.activeElement as HTMLElement|null,id=active?.id,action=active?.dataset.action,top=window.scrollY;
 const draft=warningDraft??(id==='warningTokens'||id==='usageWarning'?{period:(document.getElementById('usageWarning') as HTMLSelectElement).value,tokens:(document.getElementById('warningTokens') as HTMLInputElement).value}:undefined);
 root.innerHTML=message.html;
 if(draft){const serverPeriod=(document.getElementById('usageWarning') as HTMLSelectElement).value,serverTokens=(document.getElementById('warningTokens') as HTMLInputElement).value;if(serverPeriod===draft.period&&(draft.period==='off'||serverTokens===draft.tokens))warningDraft=undefined;(document.getElementById('usageWarning') as HTMLSelectElement).value=draft.period;const tokens=document.getElementById('warningTokens') as HTMLInputElement;tokens.value=draft.tokens;tokens.disabled=draft.period==='off';}
 if(document.hasFocus())/* never take focus from VS Code */(id?document.getElementById(id):action?root.querySelector<HTMLElement>(`[data-action="${CSS.escape(action)}"]`):undefined)?.focus({preventScroll:true});window.scrollTo(0,top);
});
if(document.getElementById('usageRoot'))accountApi.postMessage({type:'usageReady'});

window.addEventListener('message',event=>{if(event.data.type==='focusSection')document.getElementById(event.data.id)?.scrollIntoView({block:'start'});});
