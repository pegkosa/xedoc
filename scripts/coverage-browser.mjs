/** Installed before product scripts; only records actual DOM interactions, never triggers them. */
export function installCoverageBrowser(){
 const seen=new Map(),hits=new Set();
 const attributes=['data-active','data-command','data-action','data-mcp-action','data-popup-choice','data-value','data-setting','data-test','data-message-action','data-folder','data-rate','data-copy-target','name'];
 function describe(node){
  const site=node.getAttribute('data-xedoc-control');if(!site)return;
  const values=attributes.flatMap(name=>node.hasAttribute(name)?[`${name}=${node.getAttribute(name)}`]:[]);
  if(node.tagName==='OPTION'){const value=node.value;values.push('select='+(node.closest('select')?.getAttribute('data-setting')??node.closest('select')?.id??node.closest('select')?.name??''));values.push('value='+(/^(chat-|fork-|thread|other)/.test(value)?'<chat>':value));}
  if(node.getAttribute('data-popup-choice')==='effort')values.push('model='+document.getElementById('modelName')?.textContent);
  if(node.getAttribute('role')==='switch')values.push('label='+node.getAttribute('aria-label'));
  if(node.tagName==='BUTTON'&&!values.length){
   if(node.title.startsWith('Open diff'))values.push('label=Open diff');
   else if(node.id)values.push('id='+node.id);
   else if(node.hasAttribute('data-collapse'))values.push('section='+node.getAttribute('data-collapse').split(':')[0]);
   else if(node.hasAttribute('data-mcp-id')||node.hasAttribute('data-mcp-test'))values.push('server-control');
   else {const text=(node.textContent??'').trim();values.push('label='+(/^(?:Copied ✓|Copy failed)$/.test(text)&&node.getAttribute('aria-label')==='Copy details'?'Copy details':/^(?:Copied ✓|Copy failed|Copy)$/.test(text)?'Copy':text.replace(/Open diff · .*/,'Open diff').replace(/\s+/g,' ')));}
  }
  const id=site+(values.length?'#'+values.join('&'):'');
  const info={id,kind:'rendered',site,tag:node.tagName.toLowerCase(),attributes:Object.fromEntries(attributes.filter(name=>node.hasAttribute(name)).map(name=>[name,node.getAttribute(name)]))};
  seen.set(id,info);return [site,id];
 }
 function hit(node){for(let item=node instanceof Element?node:node?.parentElement;item;item=item.parentElement){for(const id of describe(item)??[])hits.add(id);for(const attribute of item.attributes)if(attribute.name.startsWith('data-xedoc-call-'))hits.add(attribute.value);}if(node instanceof HTMLSelectElement){for(const option of node.selectedOptions){for(const id of describe(option)??[])hits.add(id);for(const attribute of option.attributes)if(attribute.name.startsWith('data-xedoc-call-'))hits.add(attribute.value);}}}
 globalThis.__xedocCoverageElement=(node,id)=>{if(['BUTTON','A','INPUT','SELECT','TEXTAREA','SUMMARY','OPTION'].includes(node.tagName))node.setAttribute('data-xedoc-control',id);return node;};
 globalThis.__xedocCoverageMarkup=(html,id)=>html.replace(/<(button|a|input|select|textarea|summary|option)\b/g,match=>match+' data-xedoc-call-'+id.replace(/[^a-z0-9]/gi,'-').toLowerCase()+'="'+id+'"');
 globalThis.__xedocCoverageKeys=(id,keys,listener)=>function(event){const key=keys.includes(event.key)?event.key:event.key.toLowerCase();if(!keys.length||keys.includes(key)){hits.add(id);hits.add(id+'#key='+key);}return listener.call(this,event);};
 globalThis.__xedocCoverage={seen,hits,hit};
 for(const event of ['click','dblclick','input','change','contextmenu','keydown','paste','drop','dragstart'])document.addEventListener(event,event=>hit(event.target),true);
 const collect=()=>{
  for(const node of document.querySelectorAll('[data-xedoc-control]'))describe(node);
  for(const node of document.querySelectorAll('button,a[href],a[data-href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=treeitem],[role=menuitem],[role=menuitemradio],[role=switch],[role=checkbox]')){
   if(node.hasAttribute('data-xedoc-control')||node.closest('#nativeContextFixture,#native-setting-fixture,[data-native-command]'))continue;
   const id='unmapped:'+node.tagName.toLowerCase()+(node.id?'#'+node.id:'')+':'+(node.getAttribute('data-action')??node.getAttribute('aria-label')??'');
   seen.set(id,{id,kind:'unmapped',tag:node.tagName.toLowerCase()});
  }
 };
 new MutationObserver(collect).observe(document,{childList:true,subtree:true});document.addEventListener('DOMContentLoaded',collect);
}
