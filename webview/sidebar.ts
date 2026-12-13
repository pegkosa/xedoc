import {installButtonLayout} from './buttonLayout';
installButtonLayout();
import { installCopy } from './copy';
import { sidebarContent, mcpSidebarContent, type SidebarModel, type SidebarUiState, type StatusFilter } from '../src/ui/sidebarContent';
import { installAudio } from './audio';
declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): SidebarUiState | undefined; setState(value: SidebarUiState): void };
const api = acquireVsCodeApi();
installCopy(message=>api.postMessage(message));
installAudio(message => api.postMessage(message));
// 0.7.1: tell the extension when the user works in the side bar, so a chat that is still loading never takes the focus
// away (for example while selecting several chats and opening their menu).
let interactionAt = 0;
const interaction = (): void => { const now = Date.now(); if (now - interactionAt < 150) return; interactionAt = now; api.postMessage({ type: 'sidebarInteraction' }); };
window.addEventListener('pointerdown', interaction, true); window.addEventListener('keydown', interaction, true);
const root = document.getElementById('sidebar')!;
let model: SidebarModel | undefined;
let pointerDown=false,dragging=false,renderPending=false;
function releaseInteraction():void{pointerDown=false;if(!dragging&&renderPending){renderPending=false;render();}}
root.addEventListener('pointerdown',()=>{pointerDown=true;});
root.addEventListener('click',()=>{pointerDown=false;},true);
window.addEventListener('pointerup',()=>setTimeout(releaseInteraction,25));
window.addEventListener('pointercancel',releaseInteraction);
window.addEventListener('blur',()=>{dragging=false;releaseInteraction();});
root.addEventListener('dragend',()=>{dragging=false;releaseInteraction();});
const ui: SidebarUiState = { collapsed: { mcp: true }, ...api.getState() };
function save(): void { api.setState(ui); }
function render(): void {
  if (!model) return;
  if(pointerDown||dragging){renderPending=true;return;}
  renderPending=false;
  const focus = document.activeElement as HTMLElement | null;
  const id = focus?.id; const chatId = focus?.dataset.chatId; const collapse = focus?.dataset.collapse;
  const cursor = focus instanceof HTMLInputElement ? focus.selectionStart : null;
  const keys=['command','id','folder','active','search','more','mcpTest','mcpId','errorCommand','copyKey'];
  const identity=keys.filter(key=>focus?.dataset[key]!==undefined).map(key=>[key,focus!.dataset[key]] as const);
  const owner=focus?.closest<HTMLElement>('[data-chat-id]')?.dataset.chatId;
  const actionIndex=focus?.closest('.row-actions')?[...focus.closest('.row-actions')!.querySelectorAll('button')].indexOf(focus as HTMLButtonElement):-1;
  const scroll = document.documentElement.scrollTop;
  root.innerHTML = document.body.dataset.view === 'mcp' ? mcpSidebarContent(model.servers) : sidebarContent(model, ui);
  const restore = id ? document.getElementById(id) : chatId ? [...root.querySelectorAll<HTMLElement>('[data-chat-id]')].find(node => node.dataset.chatId === chatId) : collapse ? [...root.querySelectorAll<HTMLElement>('[data-collapse]')].find(node => node.dataset.collapse === collapse) : undefined;
  const matching=identity.length?[...root.querySelectorAll<HTMLElement>('button,input,select')].find(node=>identity.every(([key,value])=>node.dataset[key]===value)&&(!owner||node.closest<HTMLElement>('[data-chat-id]')?.dataset.chatId===owner)):undefined;
  const row=owner?[...root.querySelectorAll<HTMLElement>('[data-chat-id]')].find(node=>node.dataset.chatId===owner):undefined;
  const next=restore??matching??(actionIndex>=0?row?.querySelectorAll('button')[actionIndex]:undefined);
  // 0.5.4: give focus back after a redraw only when this view has focus; never take it from VS Code (for example the command box).
  if (document.hasFocus()) { next?.focus({ preventScroll: true }); if (next instanceof HTMLInputElement && cursor !== null) next.setSelectionRange(cursor, cursor); }
  document.documentElement.scrollTop = scroll;
}
function select(row: HTMLElement, event: MouseEvent | KeyboardEvent): void {
  const id = row.dataset.chatId!;
  if (event.shiftKey && ui.selected?.length) {
    const rows = [...root.querySelectorAll<HTMLElement>('[data-chat-id]')].filter(node => !!node.offsetParent);
    const first = rows.findIndex(node => node.dataset.chatId === ui.selected?.[0]); const last = rows.indexOf(row);
    ui.selected = rows.slice(Math.min(first < 0 ? last : first, last), Math.max(first, last) + 1).map(node => node.dataset.chatId!);
  } else if (event.ctrlKey || event.metaKey) ui.selected = ui.selected?.includes(id) ? ui.selected.filter(value => value !== id) : [...ui.selected ?? [], id];
  else ui.selected = [id];
  save(); api.postMessage({ type: 'selection', ids: ui.selected });
  for (const node of root.querySelectorAll<HTMLElement>('[data-chat-id]')) {
    node.classList.toggle('selected',ui.selected.includes(node.dataset.chatId!));
    node.setAttribute('aria-selected', String(ui.selected.includes(node.dataset.chatId!)));
    const context = JSON.parse(node.dataset.vscodeContext!); const inSelection = ui.selected.includes(node.dataset.chatId!); context.xedocSelectedIds = inSelection ? ui.selected : [node.dataset.chatId]; context.xedocMulti = inSelection && ui.selected.length > 1; node.dataset.vscodeContext = JSON.stringify(context);
  }
}
root.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('button, [data-chat-id]') : null;
  if (!target || !model) return;
  if(target.hasAttribute('data-mcp-test')){api.postMessage({type:'mcpTest',id:target.dataset.mcpTest});return;}
  const command = target.dataset.command;
  if (command) { api.postMessage({ type: 'command', command, id: target.dataset.id }); return; }
  if (target.dataset.errorCommand) { api.postMessage({ type: 'errorAction', command: target.dataset.errorCommand, arguments: JSON.parse(target.dataset.arguments ?? '[]') }); return; }
  if (target.dataset.collapse) { const id = target.dataset.collapse; ui.collapsed ??= {}; ui.collapsed[id] = !(ui.collapsed[id] ?? (id === 'mcp' || id.startsWith('archived:'))); save(); render(); return; }
  if (target.dataset.folder) { api.postMessage({ type: 'folders', all: target.dataset.folder === 'all' }); return; }
  if (target.dataset.active) { model.activeOnly = !model.activeOnly; api.postMessage({ type: 'filter', filter: model.filter, activeOnly: model.activeOnly }); render(); return; }
  if (target.dataset.search) { ui.searchOpen = !ui.searchOpen; save(); render(); if (ui.searchOpen) document.getElementById('chatSearch')?.focus(); return; }
  if (target.dataset.mcpId) { api.postMessage({ type: 'mcpPage', id: target.dataset.mcpId }); return; }
  if (target.dataset.more) { const rect = target.getBoundingClientRect(); target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: rect.left, clientY: rect.bottom })); return; }
  const row = target.closest<HTMLElement>('[data-chat-id]');
  if (row) { select(row, event); if (!event.ctrlKey && !event.metaKey && !event.shiftKey) api.postMessage({ type: 'command', command: 'openChat', id: row.dataset.chatId }); }
});
root.addEventListener('dblclick',event=>{const row=event.target instanceof Element?event.target.closest<HTMLElement>('[data-chat-id]'):null;if(row&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!(event.target instanceof Element&&event.target.closest('button')))api.postMessage({type:'command',command:'openChat',id:row.dataset.chatId});});
root.addEventListener('input', event => {
  if (event.target instanceof HTMLInputElement && event.target.id === 'chatSearch' && model) { model.query = event.target.value; api.postMessage({ type: 'search', query: model.query }); render(); }
});
root.addEventListener('change', event => {
  if (event.target instanceof HTMLSelectElement && event.target.id === 'statusFilter' && model) { model.filter = event.target.value as StatusFilter; api.postMessage({ type: 'filter', filter: model.filter, activeOnly: model.activeOnly }); render(); }
});
root.addEventListener('keydown', event => {
  if(event.key==='Escape'){ui.selected=[];save();api.postMessage({type:'selection',ids:[]});root.querySelectorAll('[data-chat-id]').forEach(node=>{node.classList.remove('selected');node.setAttribute('aria-selected','false');});}
  if (event.target instanceof HTMLInputElement) { if (event.key === 'Escape') { ui.searchOpen = false; save(); event.target.blur(); } return; }
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-chat-id], [data-collapse]') : null;
  if (!target) return;
  const nodes = [...root.querySelectorAll<HTMLElement>('[data-chat-id], [data-collapse]')].filter(node => !!node.offsetParent);
  const index = nodes.indexOf(target);
  if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) { event.preventDefault(); const next = nodes[event.key === 'Home' ? 0 : event.key === 'End' ? nodes.length - 1 : Math.max(0, Math.min(nodes.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]; next?.focus(); if (event.shiftKey && next?.dataset.chatId) select(next, event); }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { const id = target.dataset.collapse; if (id) { event.preventDefault(); ui.collapsed ??= {}; ui.collapsed[id] = event.key === 'ArrowLeft'; save(); render(); } }
  if ((event.key === 'Enter' || event.key === ' ') && target.dataset.chatId) { event.preventDefault(); select(target, event); if (event.key === 'Enter') api.postMessage({ type: 'command', command: 'openChat', id: target.dataset.chatId }); }
});
root.addEventListener('dragstart', event => {
  const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-chat-id]') : null;
  if (!row || !event.dataTransfer || row.draggable === false) return;
  dragging=true;
  event.dataTransfer.setData('application/vnd.xedoc.thread-ids', JSON.stringify(ui.selected?.includes(row.dataset.chatId!) ? ui.selected : [row.dataset.chatId]));
  event.dataTransfer.effectAllowed = 'move';
});
root.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('application/vnd.xedoc.thread-ids')) return;
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drop-section], [data-chat-id]') : null;
  if (target) { event.preventDefault(); target.classList.add('drag-target'); }
});
root.addEventListener('dragleave', event => { if (event.target instanceof Element) event.target.closest('.drag-target')?.classList.remove('drag-target'); });
root.addEventListener('drop', event => {
  dragging=false;setTimeout(releaseInteraction,25);
  event.preventDefault(); root.querySelectorAll('.drag-target').forEach(node => node.classList.remove('drag-target'));
  const value = event.dataTransfer?.getData('application/vnd.xedoc.thread-ids'); if (!value) return;
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drop-section], [data-chat-id]') : null;
  if (target) { try { api.postMessage({ type: 'move', ids: JSON.parse(value), sectionId: target.dataset.dropSection ?? target.dataset.sectionId ?? null, cwd: target.dataset.dropCwd ?? target.dataset.cwd, beforeThreadId: target.dataset.chatId }); } catch { /* Ignore external/unrecognised drag payloads. */ } }
});
window.addEventListener('message', event => { if (event.data.type === 'sidebarState') {
  // 0.8.0: when another chat tab becomes active, the highlight follows it. A selection of several chats (for batch actions) stays.
  const next = event.data.model as SidebarModel; const previous = model?.activeId;
  if (model && next.activeId && next.activeId !== previous && (ui.selected?.length ?? 0) <= 1) { ui.selected = [next.activeId]; save(); api.postMessage({ type: 'selection', ids: [next.activeId] }); } // the active chat becomes the selection, so Ctrl+click adds to it
  model = next; render(); } if (event.data.type === 'focusSearch') { ui.searchOpen = true; render(); document.getElementById('chatSearch')?.focus(); } });
setInterval(render, 60000);
api.postMessage({ type: 'ready' });
