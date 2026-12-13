import { RowStore } from '../src/chat/rowSync';
import {installButtonLayout} from './buttonLayout';
installButtonLayout();
import {emptyChatTip} from '../src/chat/empty';
import { installCopy } from './copy';
import { ChatTools } from './chatTools';
import { ChatPopups } from './popups';
import { effortLabel, type ModelChoice } from '../src/chat/settings';
import { installAudio } from './audio';
import type { ChatState, ChatRow } from '../src/chat/state';
import { renderMarkdown } from './markdown';
import { contextInfo, composerAction } from '../src/chat/composer';
import { inferMode, describeMode } from '../src/chat/modes';
import { isFileTransfer, filePayload } from './transfers';
import type { Attachment } from '../src/chat/contextInputs';
import { slashQuery, chatCommand, commandDisabled } from '../src/chat/commands';
import { memoryText } from '../src/chat/memoryText';
import { pathInFolder } from '../src/chat/changedFiles';
import { presentChat, stepLine, stepTitle, type ChatUiPreferences, type StepsView } from '../src/chat/presentation';
import { agentCount, chatAgents, chatTasks, type ChatTask } from '../src/chat/tasks';
import { messageTimeLabel } from '../src/ui/messageTime';
import type { ApprovalCard } from '../src/chat/state';
import type { ElicitationCard } from '../src/chat/elicitation';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): { draft?: string; threadId?: string } | undefined; setState(state: { draft: string; threadId?: string }): void };
const api = acquireVsCodeApi();
document.getElementById('enterApiKey')?.addEventListener('click',()=>api.postMessage({type:'login'}));
installAudio(message => api.postMessage(message));
installCopy(message=>api.postMessage(message));
function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing UI element: ${id}`);
  return node as T;
}
const input = element<HTMLTextAreaElement>('input');
const messages = element('messages');
const send = element<HTMLButtonElement>('send');
/** 0.6.0 (P2/P3): each message remembers what it shows, so unchanged messages are not touched on an update. */
const rows = new Map<string, { node: HTMLElement; body: HTMLElement; label: HTMLElement; text?: string; labelKey?: string; decorated?: boolean; markdownAt?: number; markdownTimer?: number; status?: string; rowId?: string; turnId?: string }>();
/** P2: the answer each chat element belongs to, kept in JavaScript so a redraw does not read it back from the page. */
const turnOf = new WeakMap<HTMLElement, string>();
const stepGroups = new Map<string, { node: HTMLDetailsElement; body: HTMLElement; label: HTMLElement; key?: string; turnId?: string; running?: string }>();
let state: ChatState | undefined;
const rowStore = new RowStore();
let models: ModelChoice[] = [];
let currentSteps: StepsView = 'brief';
let attachments: Attachment[]=[];
let attachmentBytes=10*1024*1024;
let editorContext:{currentFile?:string;currentSelection?:string}={};
/** 0.7.1: skills Codex offers in this folder, shown in the / menu. */
let skills:{id:string;name:string;description:string;scope:string}[]=[];
const pendingUploads=new Set<string>();
let sendWhenReady:{queue:boolean}|undefined;
let uiPolicy:{allowedModes?:string[];exportEnabled?:boolean;additionalAccess?:boolean}={};
let sending = false;
let submitted = '';
/** While a message is edited in the message box, the user's own draft waits here and comes back afterwards. */
let editDraft: string | undefined;
/** 0.7.7: the microphone button: off (no Xedoc Voice), idle, starting, recording (blue + timer) or writing (speech to text). */
let voiceState: 'off' | 'idle' | 'starting' | 'recording' | 'writing' = 'off';
input.value = api.getState()?.draft ?? '';
function saveDraft(draft=input.value):void { api.setState({draft:editDraft??draft,threadId:state?.id??api.getState()?.threadId}); }
function resizeInput(): void {
  input.style.height = 'auto';
  const maximum = Math.max(41, window.innerHeight * .4);
  input.style.height = `${Math.min(maximum, Math.max(41, input.scrollHeight))}px`;
  input.style.overflowY = input.scrollHeight > maximum ? 'auto' : 'hidden';
}
/** 0.7.7: Xedoc changes the message box text through the browser's edit command, like typing, so Ctrl+Z / Ctrl+Y
 *  undo and redo these changes too (sent text, commands, edited messages, ↑/↓, dictation). Without the focus the text
 *  is set directly; then there is nothing for the user to undo anyway. */
let applyingText = false;
function setInputText(text: string, caret: 'start' | 'end' = 'end'): void {
  if (input.value !== text) {
    applyingText = true;
    try {
      let done = false;
      if (document.hasFocus() && !input.disabled) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(0, input.value.length);
        done = document.execCommand(text ? 'insertText' : 'delete', false, text);
      }
      if (!done || input.value !== text) input.value = text;
    } finally { applyingText = false; }
  }
  if (document.activeElement === input) { const at = caret === 'start' ? 0 : text.length; input.setSelectionRange(at, at); }
  saveDraft(); resizeInput(); controls();
}
/** 0.7.7: ↑ on the first line shows the earlier messages of this chat (newest first); ↓ on the last line goes back,
 *  and after the newest one the unsent text returns. Only the typed text, without files, images or skills. */
let historyIndex = -1, historyDraft = '', historyChat: string | undefined;
function sentMessages(): string[] {
  const list: string[] = [];
  for (const row of [...(state?.rows ?? [])].reverse()) if (row.kind === 'user') { const text = (row.prompt ?? row.text).trim(); if (text && text !== list[list.length - 1]) list.push(text); }
  return list;
}
function recallMessage(step: 1 | -1): boolean {
  if (historyChat !== state?.id) { historyChat = state?.id; historyIndex = -1; }
  const list = sentMessages(), next = historyIndex + step;
  if (next < -1 || next >= list.length) return false;
  if (historyIndex === -1) historyDraft = input.value;
  historyIndex = next;
  setInputText(next === -1 ? historyDraft : list[next] ?? '', step === 1 ? 'start' : 'end');
  return true;
}
input.addEventListener('input', () => {
  saveDraft();resizeInput();controls();
  if(applyingText)return;
  const query=slashQuery(input.value);
  if(query!==undefined&&editDraft===undefined)popups.openCommands(query,true);else if(popups.kind==='commands')popups.close();
  if(/(?:^|\s)@$/.test(input.value)){input.value=input.value.slice(0,-1);saveDraft();requestContext('mentionFile');}
});
window.addEventListener('resize',resizeInput);
function showInfo(title: string, lines: string[],usage=false): void {
  const card=element('infoCard');card.hidden=false;const heading=document.createElement('h2');heading.textContent=title;
  const close=document.createElement('button');close.type='button';close.className='info-close';close.setAttribute('aria-label','Dismiss card');close.innerHTML='<i class="codicon codicon-close" aria-hidden="true"></i>';close.addEventListener('click',()=>{card.hidden=true;});
  const copy=document.createElement('button');copy.type='button';copy.className='info-copy';copy.textContent='Copy';copy.title='Copy '+title.toLowerCase();copy.dataset.copyText=[title,...lines].join('\n');copy.dataset.copyKey='info-card';
  card.replaceChildren(heading,copy,close,...lines.map(line=>{const p=document.createElement('p');p.textContent=line;return p;}));
  if(usage){const button=document.createElement('button');button.type='button';button.className='info-usage';button.textContent='Open usage';button.addEventListener('click',()=>api.postMessage({type:'usage'}));card.append(button);}
}
function requestContext(action: string): void {const uploadId=crypto.randomUUID();pendingUploads.add(uploadId);controls();api.postMessage({type:'addContext',action,uploadId});}
async function uploadFiles(files: File[]): Promise<void> {
  for(const file of files){const uploadId=crypto.randomUUID();pendingUploads.add(uploadId);controls();try{api.postMessage({type:'uploadAttachment',uploadId,...await filePayload(file,attachmentBytes)});}catch(error){pendingUploads.delete(uploadId);showInfo('Could not add file',[String(error instanceof Error?error.message:error)]);controls();}}
}
document.addEventListener('paste',event=>{if(isFileTransfer(event.clipboardData)){event.preventDefault();void uploadFiles(Array.from(event.clipboardData?.files??[]));}});
for(const name of ['dragover','drop'] as const)document.addEventListener(name,event=>{
  if(isFileTransfer(event.dataTransfer)||event.dataTransfer?.types.includes('text/uri-list')){event.preventDefault();if(name==='drop')void uploadFiles(Array.from(event.dataTransfer?.files??[]));}
});
function renderAttachments(): void {
  element('attachmentChips').replaceChildren(...attachments.map(item=>{
    const chip=document.createElement('span');chip.className='attachment-chip';chip.title=item.path;
    if(item.kind==='image'&&item.thumbnail){const image=document.createElement('img');image.src=item.thumbnail;image.alt='Image attachment';chip.append(image);}else{const icon=document.createElement('i');icon.className=`codicon codicon-${item.kind==='folder'?'folder':item.kind==='skill'?'sparkle':'file'}`;icon.setAttribute('aria-hidden','true');chip.append(icon);}
    const label=document.createElement('span');label.textContent=item.name+(item.startLine?`:${item.startLine}-${item.endLine??item.startLine}`:'')+(item.bytes?` · ${item.bytes<1024?item.bytes+' B':Math.ceil(item.bytes/1024)+' KB'}`:'');chip.append(label);
    const remove=document.createElement('button');remove.type='button';remove.disabled=sending;remove.setAttribute('aria-label',`Remove ${item.name}`);remove.innerHTML='<i class="codicon codicon-close" aria-hidden="true"></i>';remove.addEventListener('click',()=>{attachments=attachments.filter(value=>value.id!==item.id);api.postMessage({type:'removeAttachment',id:item.id});renderAttachments();controls();});chip.append(remove);return chip;
  }));
}

function submit(queue = false): void {
  if (voiceState === 'recording' || voiceState === 'writing') return;
  if(state?.requiresApiKey)return;
  if(chatTools.editing){if(input.value.trim()&&!state?.disconnected)chatTools.submit(input.value);return;}
  // 0.7.4: Enter while a skill or file is still being added sends as soon as it is ready (before: nothing happened).
  if (state && !sending && !state.disconnected && pendingUploads.size && (input.value.trim() || attachments.length)) { sendWhenReady = { queue }; return; }
  if (!state || sending || state.disconnected || pendingUploads.size || (!input.value.trim()&&!attachments.length)) return;
  // 0.7.1: "# rule" saves a rule to memory instead of sending a message.
  const memory=attachments.length?undefined:memoryText(input.value);
  if(memory!==undefined){api.postMessage({type:'remember',text:memory});return;}
  const query=slashQuery(input.value);
  if(query!==undefined){if(chatCommand(query)&&!commandDisabled(query,state.running||state.starting))runCommand(query);else popups.openCommands(query,true);return;}
  submitted = input.value; sending = true; controls();renderAttachments();
  api.postMessage({ type: 'send', text: submitted, attachmentIds:attachments.map(item=>item.id), ...(queue ? { queue: true } : {}) });
}
function runCommand(command: string): void {
  popups.close();if(slashQuery(input.value)!==undefined)setInputText('');
  api.postMessage({type:'slashCommand',command});input.focus();controls();
}
send.addEventListener('click', () => { if (!chatTools.editing && composerAction(state?.running === true, false) === 'stop') api.postMessage({ type: 'stop' }); else submit(); });
const popups = new ChatPopups(element('chatPopup'), {model:element('modelEffort'),mode:element('mode'),add:element('addContext'),commands:element('commands'),context:element('contextRing'),steps:element('stepsView'),tasks:element('tasksBadge'),agents:element('agentsBadge')},()=>state?{taskSince:Object.fromEntries(taskSince),now:Date.now(),state,models,stepsView:currentSteps,...editorContext,...uiPolicy,skills}:undefined,(choice,value)=>{
  if(choice==='model')api.postMessage({type:'selectModel',model:value});
  if(choice==='effort')api.postMessage({type:'selectEffort',effort:value});
  if(choice==='steps')api.postMessage({type:'selectStepsView',view:value});
  if(choice==='task')showTask(value);
  if(choice==='stopTask')api.postMessage({type:'stopTask',processId:value});
  if(choice==='mode')api.postMessage({type:'selectMode',mode:value});
  if(choice==='add')requestContext(value);
  if(choice==='command'){
    runCommand(value);
  }
  // Like a file upload: Send waits until the skill chip is there, so Enter right after choosing never drops it.
  if(choice==='skill'){if(slashQuery(input.value)!==undefined)setInputText('');const uploadId=crypto.randomUUID();pendingUploads.add(uploadId);api.postMessage({type:'addSkill',id:value,uploadId});input.focus();controls();}
  if(choice==='newSkill'){input.focus();setInputText('Create a skill that ');}
},()=>api.postMessage({type:'pickerOptions'}));
const chatTools=new ChatTools(message=>api.postMessage(message),()=>state,()=>popups.close(),{
  begin(text){if(editDraft===undefined)editDraft=input.value;popups.close();setInputText(text);if(document.hasFocus()){input.focus();input.setSelectionRange(text.length,text.length);}},
  end(){if(editDraft===undefined)return;const draft=editDraft;editDraft=undefined;setInputText(draft);if(document.hasFocus())input.focus();},
  changed(){controls();},
});
input.addEventListener('keydown', event => {
  if(popups.kind==='commands'&&['Enter','ArrowDown','ArrowUp','Escape'].includes(event.key))return;
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing && !popups.kind && !chatTools.editing) {
    const up = event.key === 'ArrowUp';
    const edge = up ? !input.value.slice(0, input.selectionStart).includes('\n') : !input.value.slice(input.selectionEnd).includes('\n');
    if (edge && recallMessage(up ? 1 : -1)) { event.preventDefault(); return; }
  }
  if (event.key === 'Tab' && event.shiftKey) { event.preventDefault(); if (!state?.running && !state?.disconnected && !state?.quick) api.postMessage({ type: 'cycleMode' }); return; }
  // Alt+Enter while Codex works (0.6.0 "B"): queue it as a new message instead of adding it to the running answer.
  if (event.key === 'Enter' && event.altKey && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(!chatTools.editing); return; }
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); }
});
for (const action of ['retry', 'setPath', 'resumeQueue', 'clearQueue', 'showHistory']) {
  element(action).addEventListener('click', () => api.postMessage({ type: action }));
}
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && voiceState === 'recording') { event.preventDefault(); setVoice('idle'); api.postMessage({ type: 'voiceCancel' }); return; }
  if (event.key === 'Escape' && chatTools.editing && !popups.kind && !event.defaultPrevented && !(event.target instanceof Element && event.target.closest('#chatFind'))) { event.preventDefault(); chatTools.cancel(); return; }
  if (event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'l') {
    event.preventDefault(); event.stopPropagation(); popups.close(); api.postMessage({ type: 'clearScreen' });
  }
});
/** 0.7.1: when this chat tab gets the focus (opened, switched to, new chat), the cursor waits in the message box.
 *  Only while this page already has the focus and nothing else in it is focused: it never takes the focus from VS Code. */
let firstStateShown = false;
let pointerAt = 0;
window.addEventListener('pointerdown', () => { pointerAt = performance.now(); }, true);
function focusComposer(): void {
  if (!document.hasFocus() || input.disabled) return;
  // A click into the page (for example to select text in an answer) decides the focus itself.
  if (performance.now() - pointerAt < 600 || document.getSelection()?.type === 'Range') return;
  const active = document.activeElement; if (active && active !== document.body && active !== document.documentElement) return;
  input.focus();
}
/** VS Code moves the focus into a new or revealed chat page in several steps, and the page does not always get a
 *  'focus' event: check again a few times during the first moment (each check keeps all the guards above). */
function focusComposerSoon(): void { for (const delay of [0, 60, 200, 500, 1000, 1600]) window.setTimeout(focusComposer, delay); }
window.addEventListener('focus', () => { api.postMessage({ type: 'chatFocus', focused: true }); focusComposerSoon(); });
window.addEventListener('blur', () => api.postMessage({ type: 'chatFocus', focused: false }));

function controls(): void {
  const running = state?.running === true;
  const editing = chatTools.editing;
  // 0.7.7: nothing is sent while dictating: the box text waits under the waveform and is replaced afterwards.
  send.disabled = !!state?.requiresApiKey || !state || state.disconnected || voiceState === 'recording' || voiceState === 'writing' || (editing ? chatTools.busy || !input.value.trim() : running ? !state.turnId : sending || pendingUploads.size>0 || (!input.value.trim()&&!attachments.length));
  element<HTMLButtonElement>('addContext').disabled = editing;element('addContext').title = editing ? 'Files cannot be added while you edit a message' : 'Add to message';
  element<HTMLButtonElement>('enterApiKey').disabled=!!state?.apiKeyBusy;
  const action = editing ? 'Send edited message' : running ? 'Stop turn' : 'Send message';
  input.placeholder = voiceState === 'recording' ? 'Listening… click the microphone to stop' : running && !editing ? 'Enter adds to the running answer · Alt+Enter queues a new message' : 'Message Xedoc...   (/ for commands, @ for files)';
  send.title = action; send.setAttribute('aria-label', action);
  element('sendIcon').className = `codicon codicon-${running && !editing ? 'debug-stop' : 'arrow-up'}`;
  for (const action of ['modelEffort', 'mode']) element<HTMLButtonElement>(action).disabled = running || !!state?.disconnected;
  element('status').textContent = state?.disconnected ? 'Backend disconnected. Your draft is saved.' : state?.approvals.length || state?.elicitations?.length ? 'Waiting for your response' : state?.starting ? 'Starting' : running ? 'Running. Enter adds your message to the current answer. Alt+Enter queues it as a new message.' : pendingUploads.size?'Adding files…':'';

}

// Keep existing message/control nodes in place across status and streaming updates.
// 0.7.6: while an answer scrolls, the message that started it stays at the top, shortened to 3 lines with Show more / Show less.
const stickyPrompt=element('stickyPrompt'),stickyText=element('stickyPromptText'),stickyToggle=element<HTMLButtonElement>('stickyPromptToggle');
let stickyRow:Element|undefined,stickyFrame=0;
function updateStickyPrompt():void{
  const top=messages.getBoundingClientRect().top;let current:Element|undefined;
  for(const row of messages.querySelectorAll('.row.user')){if(row.getBoundingClientRect().bottom<=top+8)current=row;else break;}
  if(current!==stickyRow){stickyRow=current;stickyPrompt.classList.remove('expanded');setAttr(stickyToggle,'aria-expanded','false');setText(stickyToggle,'Show more');setText(stickyText,messageText(current?.querySelector('.body')));}
  setHidden(stickyPrompt,!current);
  if(current)setHidden(stickyToggle,!stickyPrompt.classList.contains('expanded')&&stickyText.scrollHeight<=stickyText.clientHeight+1);
}
/** 0.7.7: "Latest" appears when the reader is far above the end of the chat; a click goes back to the end. */
const jumpLatest=element<HTMLButtonElement>('jumpLatest');
const voiceButton=element<HTMLButtonElement>('voice'),voiceIcon=element('voiceIcon'),voiceTime=element('voiceTime');let voiceTimer:number|undefined;
/** 0.7.7: the live waveform - the loudness history, newest on the right; silence shows as small dots. */
const voiceWave=element<HTMLCanvasElement>('voiceWave');let waveLevels:number[]=[],waveSamples=0;
function drawWave(): void {
  const width = voiceWave.clientWidth, height = voiceWave.clientHeight, ratio = window.devicePixelRatio || 1; if (!width || !height) return;
  if (voiceWave.width !== Math.round(width * ratio) || voiceWave.height !== Math.round(height * ratio)) { voiceWave.width = Math.round(width * ratio); voiceWave.height = Math.round(height * ratio); }
  const g = voiceWave.getContext('2d'); if (!g) return;
  g.setTransform(ratio, 0, 0, ratio, 0, 0); g.clearRect(0, 0, width, height);
  const count = Math.max(1, Math.floor((width + 2) / 5)); waveLevels = [...Array<number>(Math.max(0, count - waveLevels.length)).fill(0), ...waveLevels].slice(-count);
  g.fillStyle = getComputedStyle(voiceWave).color; g.globalAlpha = .75;
  for (let n = 0; n < count; n++) { const bar = Math.max(3, Math.round(3 + 21 * (waveLevels[n] ?? 0))); g.beginPath(); g.roundRect(n * 5, (height - bar) / 2, 3, bar, 1.5); g.fill(); }
}
window.addEventListener('resize', () => { if (voiceState === 'recording') drawWave(); });
function setVoice(next: typeof voiceState): void {
  voiceState = next; const composer = input.closest<HTMLElement>('.composer');
  if (composer) { composer.dataset.voice = next; composer.classList.toggle('has-voice', next !== 'off'); }
  setHidden(voiceButton, next === 'off');
  voiceIcon.className = `codicon ${next === 'recording' ? 'codicon-mic-filled' : next === 'writing' ? 'codicon-loading codicon-modifier-spin' : 'codicon-mic'}`;
  const label = next === 'recording' ? 'Stop recording (Esc cancels)' : next === 'writing' ? 'Writing the text…' : 'Speak your message';
  voiceButton.title = label; voiceButton.setAttribute('aria-label', label); voiceButton.disabled = next === 'writing' || next === 'starting';
  window.clearInterval(voiceTimer); voiceTimer = undefined;
  if (next === 'recording') { const started = Date.now(); const tick = (): void => { const seconds = Math.floor((Date.now() - started) / 1000); voiceTime.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; }; tick(); voiceTimer = window.setInterval(tick, 1000); }
  else voiceTime.textContent = next === 'writing' ? 'Writing the text…' : '';
  setHidden(voiceTime, next !== 'recording' && next !== 'writing');
  if (next === 'recording') { waveLevels = []; waveSamples = 0; voiceWave.dataset.samples = '0'; } setHidden(voiceWave, next !== 'recording'); if (next === 'recording') drawWave();
  controls();
}
function toggleVoice(): void { if (voiceState === 'idle') { setVoice('starting'); api.postMessage({ type: 'voiceStart' }); } else if (voiceState === 'recording') { setVoice('writing'); api.postMessage({ type: 'voiceStop' }); } }
voiceButton.addEventListener('click', toggleVoice);
function updateJumpLatest():void{setHidden(jumpLatest,document.body.dataset.empty==='true'||messages.scrollHeight-messages.scrollTop-messages.clientHeight<240);}
jumpLatest.addEventListener('click',()=>{messages.scrollTo({top:messages.scrollHeight,behavior:'smooth'});setHidden(jumpLatest,true);});
messages.addEventListener('scroll',()=>{if(!stickyFrame)stickyFrame=requestAnimationFrame(()=>{stickyFrame=0;updateStickyPrompt();updateJumpLatest();});},{passive:true});
stickyToggle.addEventListener('click',()=>{const open=!stickyPrompt.classList.contains('expanded');stickyPrompt.classList.toggle('expanded',open);setAttr(stickyToggle,'aria-expanded',String(open));setText(stickyToggle,open?'Show less':'Show more');});
function reconcile(parent:HTMLElement,nodes:HTMLElement[]):void{
  const wanted=new Set<Node>(nodes);for(const child of [...parent.childNodes])if(!wanted.has(child))parent.removeChild(child);
  let cursor=parent.firstChild;
  for(const node of nodes){if(node===cursor)cursor=cursor.nextSibling;else parent.insertBefore(node,cursor);}
  while(cursor){const next=cursor.nextSibling;parent.removeChild(cursor);cursor=next;}
}
/** 0.8.0: the time of a message, shown on hover at the right of its box (24-hour clock; the date for older days).
 *  The first message of an answer has Codex's start time; a message added while Codex worked, the time Xedoc saw it. */
const userSeen = new Map<string, number>();
function messageTime(body: HTMLElement, row: ChatRow, state: ChatState): void {
  if (!userSeen.has(row.id) && state.running && row.turnId === state.turnId) userSeen.set(row.id, Date.now());
  const first = state.rows.find(item => item.kind === 'user' && item.turnId === row.turnId);
  const started = (row.turnId ? state.turns?.[row.turnId]?.startedAt ?? 0 : 0) * 1000;
  const ms = first?.id === row.id && started > Date.UTC(2020, 0, 1) ? started : userSeen.get(row.id) ?? (started > Date.UTC(2020, 0, 1) ? started : undefined);
  let span = body.querySelector<HTMLElement>(':scope > .msg-time');
  if (ms === undefined) { span?.remove(); return; }
  if (!span) { span = document.createElement('span'); span.className = 'msg-time'; body.append(span); }
  const label = messageTimeLabel(ms); setText(span, label.text); setAttr(span, 'title', label.full);
}
/** The text of a message box without its time. */
function messageText(body: Element | null | undefined): string { return [...body?.childNodes ?? []].filter(node => !(node instanceof HTMLElement && node.classList.contains('msg-time'))).map(node => node.textContent ?? '').join('').trim(); }
function rowNode(row: ChatRow, expandReasoning: boolean): { node: HTMLElement; body: HTMLElement; label: HTMLElement; text?: string } {
  const folded = row.kind === 'reasoning' || row.kind === 'tool';
  const node = document.createElement(folded ? 'details' : 'article');
  node.className = `row ${row.kind}`;
  if (folded && row.kind === 'reasoning' && expandReasoning) (node as HTMLDetailsElement).open = true;
  const label = document.createElement(folded ? 'summary' : 'h2');
  // 0.7.7: the "You" / "Xedoc" labels are for screen readers only.
  if (row.kind === 'user' || row.kind === 'assistant') label.classList.add('sr-only');
  const body = document.createElement('div'); body.className = 'body';
  node.append(label, body);
  return { node, body, label };
}

/** 0.5.6: a live line while Codex works, so a long task never looks dead. Updates itself every second. */
const workingSince = new Map<string, number>(); let workingTimer: number | undefined;
/** 0.8.0: when each running task was first seen; a task that ran a minute or more sends a note when it ends. */
const taskSince = new Map<string, number>(); const taskNames = new Map<string, string>();
function trackTasks(next: ChatState, tasks: ChatTask[]): void {
  const now = Date.now(); const live = new Set(tasks.map(task => task.id));
  for (const task of tasks) { if (!taskSince.has(task.id)) taskSince.set(task.id, now); if (task.kind !== 'agent') taskNames.set(task.id, task.name); }
  for (const [id, since] of taskSince) {
    if (live.has(id)) continue;
    const row = next.rows.find(item => item.id === id); const name = taskNames.get(id);
    if (name && row && now - since >= 60_000) api.postMessage({ type: 'taskFinished', name, failed: row.status === 'failed' });
    taskSince.delete(id); taskNames.delete(id);
  }
}
function showTask(id: string): void {
  const view = rows.get(id); if (!view) return;
  if (view.node instanceof HTMLDetailsElement) view.node.open = true;
  const group = view.node.closest('details.turn-steps'); if (group instanceof HTMLDetailsElement) group.open = true;
  view.node.scrollIntoView({ block: 'center' }); view.node.classList.add('flash'); window.setTimeout(() => view.node.classList.remove('flash'), 1200);
}
/** Real states only: Starting / Thinking / Working (+ what) / Writing / Finalizing. */
function workingState(next: ChatState): { word: string; detail?: string } {
  if (next.retrying !== undefined) return { word: 'Reconnecting…', ...(next.retrying ? { detail: `attempt ${next.retrying}` } : {}) };
  if (next.starting && !next.turnId) return { word: 'Starting…' };
  const last = [...next.rows].reverse().find(row => row.turnId === next.turnId && row.kind !== 'user');
  if (!last) return { word: 'Thinking…' };
  if (last.kind === 'assistant') return { word: last.status === 'running' ? 'Writing…' : 'Finalizing…' };
  // 0.8.0: "Thinking…" only while Codex reasons; after a finished step the activity is unknown, so a neutral word.
  if (last.kind === 'reasoning') return { word: last.status === 'running' ? 'Thinking…' : 'Working…' };
  if (last.status !== 'running') return { word: 'Working…' };
  const detail = last.title.startsWith('Agents · Wait') ? 'waiting for agents' : last.title.startsWith('Agents · Start') ? 'starting agents' : last.title.startsWith('Agents · ') ? 'working with agents' : last.title.startsWith('Command') ? 'running a command' : last.title.startsWith('File changes') ? 'editing files' : last.title.startsWith('Tool · ') ? `using ${last.title.slice(7).split(' / ')[0]}` : last.title.startsWith('Web search') ? 'searching the web' : undefined;
  return { word: 'Working…', ...(detail ? { detail } : {}) };
}
function elapsedLabel(ms: number): string { const seconds = Math.max(0, Math.floor(ms / 1000)); return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`; }
function renderWorking(next: ChatState): void {
  // Running agents sit in the toolbar between the model chip and the mode.
  // 0.8.0: two pills left of the model chip: running commands and tools (tasks), and this answer's agents.
  const tasks = chatTasks(next); trackTasks(next, [...tasks, ...chatAgents(next).filter(agent => agent.running)]);
  element('tasksBadge').hidden = !tasks.length; element('tasksCount').textContent = String(tasks.length); element('tasksBadge').querySelector('.tasks-label')!.textContent = tasks.length === 1 ? 'task' : 'tasks';
  const agentList = chatAgents(next), agents = agentCount(next); element('agentsBadge').hidden = !agentList.length; element('agentsCount').textContent = String(agents); element('agentsBadge').querySelector('.agents-label')!.textContent = agents === 1 ? 'agent' : 'agents'; element('agentsBadge').classList.toggle('idle', !agents);
  const line = element('working'); const show = !!(next.running || next.starting) && !next.disconnected && !next.approvals.length && !next.elicitations?.length;
  line.hidden = !show; if (!show) { if (workingTimer !== undefined) { window.clearInterval(workingTimer); workingTimer = undefined; } return; }
  const working = workingState(next); element('workingText').textContent = working.word; element('workingDetail').textContent = working.detail ? '· ' + working.detail : '';
  const key = next.turnId ?? 'starting'; const fromCodex = (next.turnId ? next.turns?.[next.turnId]?.startedAt ?? 0 : 0) * 1000;
  // Codex sends seconds since 1970; an impossible value (old or in the future) is never shown: use the time Xedoc first saw the answer.
  const started = fromCodex > Date.UTC(2020, 0, 1) && fromCodex <= Date.now() + 60000 ? fromCodex : workingSince.get(key) ?? Date.now(); workingSince.set(key, started);
  setAttr(element('workingTime'), 'title', 'Time since this answer started');
  const tick = (): void => { element('workingTime').textContent = '· ' + elapsedLabel(Date.now() - started); };
  tick(); if (workingTimer !== undefined) window.clearInterval(workingTimer); workingTimer = window.setInterval(tick, 1000);
}
let steeringShown = '[]';
function setHidden(node: HTMLElement, hidden: boolean): void { if (node.hidden !== hidden) node.hidden = hidden; }
function setText(node: HTMLElement, text: string): void { if (node.textContent !== text) node.textContent = text; }
function setAttr(node: Element, name: string, value: string): void { if (node.getAttribute(name) !== value) node.setAttribute(name, value); }
/** 0.7.7: an opened step shows what went in (IN) and what came out (OUT); an edit shows its changed lines.
 *  The same parts are a plain text in the Brief view and boxes in the Detailed view (chat.css). */
function stepBody(row: ChatRow): HTMLElement {
  const step = row.step;
  if (!step || (step.input === undefined && step.output === undefined)) { const pre = document.createElement('pre'); pre.textContent = row.text; return pre; }
  const io = document.createElement('div'); io.className = 'step-io';
  const part = (key: string, className: string): [HTMLElement, HTMLElement] => { const line = document.createElement('div'); line.className = `io-row ${className}`; const label = document.createElement('span'); label.className = 'io-key'; label.textContent = key; const pre = document.createElement('pre'); line.append(label, pre); io.append(line); return [line, pre]; };
  if (step.input) part('IN', 'io-in')[1].textContent = step.input;
  if (step.kind === 'edit') { const pre = part('', 'io-diff')[1]; for (const text of (step.output ?? '').split('\n')) { const span = document.createElement('span'); span.className = text.startsWith('+') && !text.startsWith('+++') ? 'io-add' : text.startsWith('-') && !text.startsWith('---') ? 'io-del' : ''; span.textContent = `${text}\n`; pre.append(span); } }
  else if (step.output) part('OUT', 'io-out')[1].textContent = step.output;
  return io;
}
function render(next: ChatState, expandReasoning: boolean, preferences: ChatUiPreferences = {}, defaultStepsView: StepsView = 'brief'): void {
  state = next;saveDraft();
  const interacting=messages.querySelector('.row.user:hover,button:hover,button:focus-visible')!==null;
  const stickToBottom = !interacting&&messages.scrollHeight - messages.scrollTop - messages.clientHeight < 90;
  // P2: page parts are written only when they change (a write of the same value is still work for the browser).
  setHidden(element('welcome'),next.rows.length>0);
  const empty=String(next.rows.length===0);if(document.body.dataset.empty!==empty)document.body.dataset.empty=empty;
  setHidden(element('chatKeyPrompt'),!next.requiresApiKey);
  setHidden(element('emptyReady'),!!next.requiresApiKey);
  setText(element('emptyTip'),emptyChatTip(preferences.emptyTipIndex??0));
  const entries = presentChat(next, preferences, defaultStepsView);
  const ids = new Set(next.rows.map(row => row.id));
  for (const [id, view] of rows) if (!ids.has(id)) { view.node.remove(); rows.delete(id); }
  const rowView = (row: ChatRow): HTMLElement => {
    let view = rows.get(row.id);
    if (!view) { view = rowNode(row, expandReasoning); rows.set(row.id, view); }
    if (view.status !== row.status) { view.status = row.status; view.node.dataset.status = row.status; }
    const labelKey = `${row.kind}\u0001${row.status}\u0001${row.title}\u0001${row.step ? `${row.step.kind}\u0001${row.step.detail}\u0001${row.step.added ?? ''}\u0001${row.step.removed ?? ''}\u0001${row.step.result ?? ''}\u0001${row.step.durationMs ?? ''}` : ''}\u0001${next.cwd}`;
    if (view.labelKey !== labelKey) { view.labelKey = labelKey; view.label.replaceChildren();
    // 0.7.7: a step line - a dot, a bold kind and a detail (files, the command); the arrow shows on hover and when open.
    if (row.kind === 'tool' || row.kind === 'reasoning') { const line = stepLine(row, next.cwd); const mark = document.createElement('span'); mark.className = 'step-mark'; mark.setAttribute('aria-hidden', 'true');
      const title = document.createElement('span'); title.className = 'step-title'; title.dataset.kind = line.type; title.title = stepTitle(row); const kind = document.createElement('b'); kind.className = 'step-kind'; kind.textContent = line.kind; title.append(kind);
      const add = (className: string, text: string): void => { const span = document.createElement('span'); span.className = className; span.textContent = text; title.append(' ', span); };
      if (line.detail) add('step-detail', line.detail); if (line.added !== undefined) { add('step-plus', `+${line.added}`); add('step-minus', `−${line.removed ?? 0}`); } if (line.failed) add('step-failed', 'failed'); if (line.result) add('step-result', line.result); if (line.time) add('step-time', line.time);
      const chevron = document.createElement('i'); chevron.className = 'codicon codicon-chevron-right step-chevron'; chevron.setAttribute('aria-hidden', 'true'); view.label.append(mark, title, chevron); }
    else view.label.textContent = row.kind === 'user' ? 'You' : row.kind === 'assistant' ? 'Xedoc' : row.title; }
    if (view.text !== row.text) {
      if (row.kind === 'assistant') {
        // P3: a long answer that is still streaming is converted at most 5 times per second; the final text always at once.
        const now = performance.now(); const target = view;
        if (row.status === 'running' && row.text.length > 8000 && target.markdownAt !== undefined && now - target.markdownAt < 200) {
          if (target.markdownTimer === undefined) target.markdownTimer = window.setTimeout(() => {
            target.markdownTimer = undefined; const latest = state?.rows.find(item => item.id === row.id); if (!latest || target.text === latest.text) return;
            const atBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 90;
            target.body.innerHTML = renderMarkdown(latest.text); target.text = latest.text; target.markdownAt = performance.now(); if (atBottom) messages.scrollTop = messages.scrollHeight;
          }, 200 - (now - target.markdownAt));
        } else {
          if (target.markdownTimer !== undefined) { window.clearTimeout(target.markdownTimer); target.markdownTimer = undefined; }
          target.body.innerHTML = renderMarkdown(row.text); target.markdownAt = now; target.text = row.text;
        }
      }
      else if (row.kind === 'tool') { view.body.replaceChildren(stepBody(row));
        for (const [index, change] of (row.changes ?? []).entries()) {
          const button = document.createElement('button'); button.type = 'button'; button.textContent = `Open diff · ${pathInFolder(change.path, next.cwd)}`;
          button.addEventListener('click', () => api.postMessage({ type: 'diff', rowId: row.id, index })); view.body.append(button);
        } }
      else view.body.textContent = row.text;
      if (row.kind !== 'assistant') view.text = row.text;
    }
    if (row.kind === 'user') messageTime(view.body, row, next);
    if (view.rowId !== row.id) { view.rowId = row.id; view.node.dataset.rowId = row.id; } const turn = row.turnId ?? ''; if (view.turnId !== turn) { view.turnId = turn; view.node.dataset.turnId = turn; } turnOf.set(view.node, turn);
    if (!view.decorated) { chatTools.decorate(row, view.node); view.decorated = row.kind !== 'user' || !!view.node.querySelector('.message-actions'); }
    return view.node;
  };
  const nodes: HTMLElement[] = [element('stickyPrompt'), element('hidden-history'), element('welcome')];
  for (const entry of entries) {
    if (entry.kind === 'row') { nodes.push(rowView(entry.row));continue; }
    let group = stepGroups.get(entry.id);
    if (!group) {
      const node = document.createElement('details'); node.className = 'turn-steps';
      const label = document.createElement('summary'); const body = document.createElement('div'); body.className = 'body';
      node.append(label, body); group = { node, label, body }; stepGroups.set(entry.id, group);
    }
    // P2: a step header is rebuilt only when its words change (before: every header on every update).
    const headerKey = `${entry.summary}\u0001${entry.failed}`;
    if (group.key !== headerKey) { group.key = headerKey; const parts = entry.summary.split(' · ');
      group.label.innerHTML = '<span class="step-dot" aria-hidden="true"></span><strong></strong><span class="step-count"></span><span class="failed-count"></span><span class="step-toggle">Show steps <i class="codicon codicon-chevron-down" aria-hidden="true"></i></span>';
      group.label.querySelector('strong')!.textContent = parts[0] ?? entry.summary;
      group.label.querySelector('.step-count')!.textContent = parts.length > 1 ? ' · ' + parts.slice(1).filter(part => !/^[0-9]+ failed$/.test(part)).join(' · ') : '';
      group.label.querySelector('.failed-count')!.textContent = entry.failed ? ` · ${entry.failed} failed` : ''; }
    const running = String(next.running && next.turnId === entry.turnId); if (group.running !== running) { group.running = running; group.node.dataset.running = running; }
    reconcile(group.body,entry.rows.map(rowView));
    if (group.turnId !== entry.turnId) { group.turnId = entry.turnId; group.node.dataset.turnId = entry.turnId; } turnOf.set(group.node, entry.turnId); nodes.push(group.node);
  }
  const lastElement=new Map<string,HTMLElement>();for(const node of nodes){const turnId=turnOf.get(node);if(turnId)lastElement.set(turnId,node);}
  const lastRow=new Map<string,ChatRow>();for(const row of next.rows)if(row.turnId)lastRow.set(row.turnId,row);
  const complete:HTMLElement[]=[];for(const node of nodes){complete.push(node);const turnId=turnOf.get(node);if(turnId&&lastElement.get(turnId)===node){const row=lastRow.get(turnId);if(row)chatTools.appendEnd(complete,next,row);}}
  reconcile(messages,complete);
  setHidden(element('hidden-history'), !preferences.clearAfter);
  currentSteps = preferences.stepsView ?? defaultStepsView;
  const stepsName=currentSteps==='detailed'?'Detailed':'Brief';
  setText(element('stepsLabel'),stepsName);setAttr(element('stepsIcon'),'class','codicon codicon-'+(currentSteps==='detailed'?'list-tree':'list-flat'));setAttr(element('stepsView'),'title','Steps view: '+stepsName);
  if (stickToBottom) messages.scrollTop = messages.scrollHeight;
  updateStickyPrompt();updateJumpLatest();
  setText(element('modelName'),next.settings.model||'Backend model');
  const effort=effortLabel(next.settings);setText(element('effortName'),effort.charAt(0).toUpperCase()+effort.slice(1));setAttr(element('modelEffort'),'title',`${next.settings.model||'Backend model'} · ${effort}. Choose model and reasoning effort`);
  const mode = inferMode(next.settings.sandbox, next.settings.approvalPolicy, next.settings.reviewer);
  const modeInfo = describeMode(next.settings, next.sandboxPolicy.type === 'externalSandbox');
  let planChip=document.getElementById('planChip');if(next.plan&&!planChip){planChip=document.createElement('span');planChip.id='planChip';planChip.className='plan-chip';planChip.innerHTML='<i class="codicon codicon-lightbulb" aria-hidden="true"></i> Plan';element('mode').before(planChip);}if(!next.plan)planChip?.remove();
  setText(element('modeLabel'), modeInfo.label);
  setAttr(element('mode'), 'title', modeInfo.tooltip); setAttr(element('mode'), 'aria-label', modeInfo.label);
  setAttr(element('mode'), 'data-mode', mode ?? '');
  setHidden(element('mode'), !!next.quick); // 0.8.0: quick chats are always read-only: no mode button
  setAttr(element('modeIcon'), 'class', `codicon codicon-${mode === 'write' ? 'edit' : mode === 'auto' ? 'xedoc-auto' : mode === 'full-access' ? 'unlock' : 'shield'}`);
  const context = contextInfo(next); const ring = element('contextRing');
  setText(element('contextPercent'), context.percent === null ? '—' : `${Math.round(context.percent)} %`);
  setAttr(ring, 'title', context.tooltip); setAttr(ring, 'aria-label', context.tooltip); setAttr(ring, 'data-warning', String((context.percent ?? 0) >= 80));
  const progress = document.getElementById('contextProgress'); if (progress) setAttr(progress, 'stroke-dasharray', `${context.percent ?? 0} 100`);
  setHidden(element('error'), !next.error);
  setText(element('errorText'), next.error ?? '');
  setHidden(element('setPath'), next.backendUnavailable !== true);
  renderWorking(next);
  // Steered messages Codex has not taken yet (0.5.6): shown until Codex adds them to the answer.
  const steering = element('steering'), waiting = next.steering ?? []; setHidden(steering, !waiting.length);
  const steeringKey = JSON.stringify(waiting); if (steeringShown !== steeringKey) { steeringShown = steeringKey; steering.replaceChildren(...waiting.map(text => { const row = document.createElement('p'); row.className = 'steer-item'; row.title = 'Codex adds this message to the running answer after its current step.'; const clock = document.createElement('i'); clock.className = 'codicon codicon-clock'; clock.setAttribute('aria-hidden', 'true'); const body = document.createElement('span'); body.className = 'steer-text'; body.textContent = text.trim() || 'Attached content'; const note = document.createElement('span'); note.className = 'steer-note'; note.textContent = 'waiting for the next step'; row.append(clock, body, note); return row; })); }
  setHidden(element('queue'), !next.queued?.length);
  setText(element('queuedMessages'), `${next.queuePaused ? 'Queue paused · ' : ''}${next.queued?.length ?? 0} queued${next.queued?.length ? ': ' + next.queued.map((text, index) => `${index + 1}. ${text.slice(0, 100)||'Attached content'}`).join(' · ') : ''}`);
  setHidden(element('resumeQueue'), !next.queuePaused);
  const resume = element<HTMLButtonElement>('resumeQueue'), resumeDisabled = !!(next.disconnected || next.running); if (resume.disabled !== resumeDisabled) resume.disabled = resumeDisabled;
  renderApprovals(next);
  controls();renderAttachments();popups.refresh();chatTools.refresh();
}

let approvalSignature = '';
const cardViews = new Map<string, HTMLElement>();
function renderApprovals(next: ChatState): void {
  const signature = JSON.stringify([next.approvals, next.elicitations]);
  if (signature === approvalSignature) return;
  approvalSignature = signature;
  const nodes: HTMLElement[] = []; const active = new Set<string>();
  for (const card of next.approvals) {
    const key = JSON.stringify(['approval', card.id]); active.add(key);
    let node = cardViews.get(key); if (!node) { node = approvalNode(card); cardViews.set(key, node); } nodes.push(node);
  }
  for (const card of next.elicitations ?? []) {
    const key = JSON.stringify(['elicitation', card.id]); active.add(key);
    let node = cardViews.get(key); if (!node) { node = card.questions ? questionNode(card) : elicitationNode(card); cardViews.set(key, node); } nodes.push(node);
  }
  for (const key of cardViews.keys()) if (!active.has(key)) cardViews.delete(key);
  reconcile(element('approvals'),nodes);
}
function approvalNode(card: ApprovalCard): HTMLElement {
    const node = document.createElement('section'); node.className = 'approval';
    const title = document.createElement('h2'); title.textContent = card.title;
    const detail = document.createElement('details');
    const summary = document.createElement('summary'); summary.textContent = 'Review request';
    const text = document.createElement('pre'); text.textContent = card.detail; detail.append(summary, text);
    const actions = document.createElement('div'); actions.className = 'approval-actions';
    for (const [label, decision] of [['Allow once', 'accept'], ...(card.canSession ? [['Allow for this chat', 'acceptForSession']] : []), ['Deny', 'decline']]) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = label ?? '';
      if(decision!=='decline'&&uiPolicy.additionalAccess===false){button.disabled=true;button.dataset.locked='true';button.title='Locked by your IT policy';}
      button.addEventListener('click', () => {
        for (const control of actions.querySelectorAll('button')) control.disabled = true;
        api.postMessage({ type: 'approve', id: card.id, decision });
      });
      actions.append(button);
    }
    node.append(title, detail, actions); return node;
}
/** 0.8.0: Codex's own questions. Each choice is a row to click; "Other" takes the user's own words. */
function questionNode(card: ElicitationCard): HTMLElement {
  const node = document.createElement('section'); node.className = 'approval elicitation questions';
  const title = document.createElement('h2'); title.textContent = (card.questions?.length ?? 0) > 1 ? 'Codex has questions' : 'Codex has a question';
  const form = document.createElement('form'); form.className = 'question-list';
  const read: (() => string)[] = [];
  const send = document.createElement('button'); send.type = 'button'; send.className = 'primary'; send.textContent = 'Send answer'; send.disabled = true;
  const update = (): void => { send.disabled = read.some(value => !value()); };
  const enterSends = (event: KeyboardEvent): void => { if (event.key === 'Enter') { event.preventDefault(); if (!send.disabled) send.click(); } };
  (card.questions ?? []).forEach((question, index) => {
    const group = document.createElement('fieldset'); group.className = 'question';
    const legend = document.createElement('legend'); legend.textContent = question.header || `Question ${index + 1}`;
    const text = document.createElement('p'); text.className = 'question-text'; text.textContent = question.question;
    group.append(legend, text);
    const name = `q${index}`; let otherText: HTMLInputElement | undefined; let otherChoice: HTMLInputElement | undefined;
    const choice = (label: string, description: string, other = false): HTMLInputElement => {
      const row = document.createElement('label'); row.className = 'choice';
      const radio = document.createElement('input'); radio.type = 'radio'; radio.name = name; radio.value = label;
      const body = document.createElement('span'); body.className = 'choice-body';
      const head = document.createElement('span'); head.className = 'choice-label'; head.textContent = label; body.append(head);
      if (description) { const help = document.createElement('span'); help.className = 'choice-help'; help.textContent = description; body.append(help); }
      if (other) { otherText = document.createElement('input'); otherText.type = question.secret ? 'password' : 'text'; otherText.className = 'choice-other'; otherText.placeholder = 'Write your answer'; otherText.setAttribute('aria-label', `${question.header || question.question}: your answer`); body.append(otherText); }
      row.append(radio, body); group.append(row); return radio;
    };
    for (const option of question.options) choice(option.label, option.description);
    if (!question.options.length) { // no choices: only a text box
      otherText = document.createElement('input'); otherText.type = question.secret ? 'password' : 'text'; otherText.className = 'choice-other'; otherText.placeholder = 'Write your answer'; otherText.setAttribute('aria-label', `${question.header || question.question}: your answer`);
      otherText.addEventListener('input', update); otherText.addEventListener('keydown', enterSends);
      group.append(otherText); const text = otherText; read.push(() => text.value.trim()); form.append(group); return;
    }
    if (question.other) {
      otherChoice = choice('Other', '', true);
      otherText!.addEventListener('focus', () => { otherChoice!.checked = true; update(); });
      otherText!.addEventListener('input', update);
      otherText!.addEventListener('keydown', enterSends);
    }
    group.addEventListener('change', update);
    read.push(() => { const picked = group.querySelector<HTMLInputElement>('input[type=radio]:checked'); if (!picked) return ''; return picked === otherChoice ? otherText!.value.trim() : picked.value; });
    form.append(group);
  });
  const actions = document.createElement('div'); actions.className = 'approval-actions';
  const skip = document.createElement('button'); skip.type = 'button'; skip.textContent = 'Skip'; skip.className = 'secondary'; skip.title = 'Let Codex continue without an answer';
  const answer = (action: 'accept' | 'cancel'): void => {
    const content: Record<string, string> = Object.create(null) as Record<string, string>;
    (card.questions ?? []).forEach((question, index) => { content[question.id] = read[index]!(); });
    for (const control of node.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button, input')) control.disabled = true;
    api.postMessage({ type: 'elicitation', id: card.id, action, content: action === 'accept' ? content : null });
  };
  send.addEventListener('click', () => { if (!read.some(value => !value())) answer('accept'); });
  skip.addEventListener('click', () => answer('cancel'));
  actions.append(send, skip); node.append(title, form, actions); return node;
}
/** 0.8.0: a list with boxes in an answer: ticking items shows a button that writes them into the message box. */
function taskItemText(item: Element): string {
  const copy = item.cloneNode(true) as Element; for (const nested of copy.querySelectorAll('ul, ol, input')) nested.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}
function updateTaskReply(row: HTMLElement): void {
  const ticked = [...row.querySelectorAll<HTMLInputElement>('input.task-box:checked')].map(box => box.closest('li')).filter((item): item is HTMLLIElement => !!item);
  let bar = row.querySelector<HTMLElement>(':scope .task-reply');
  if (!ticked.length) { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement('div'); bar.className = 'task-reply';
    const button = document.createElement('button'); button.type = 'button';
    button.addEventListener('click', () => {
      const items = [...row.querySelectorAll<HTMLInputElement>('input.task-box:checked')].map(box => box.closest('li')).filter((item): item is HTMLLIElement => !!item).map(taskItemText).filter(Boolean);
      if (!items.length) return;
      const text = items.map(item => `- [x] ${item}`).join('\n');
      setInputText(input.value.trim() ? `${input.value.replace(/\s+$/, '')}\n${text}` : text); input.focus();
    });
    bar.append(button); row.append(bar);
  }
  bar.querySelector('button')!.textContent = ticked.length === 1 ? 'Reply with the ticked item' : `Reply with ${ticked.length} ticked items`;
}
document.addEventListener('change', event => {
  const box = event.target instanceof HTMLInputElement && event.target.matches('input.task-box') ? event.target : undefined;
  const row = box?.closest<HTMLElement>('.row'); if (row) updateTaskReply(row);
});
function elicitationNode(card: ElicitationCard): HTMLElement {
  const node = document.createElement('section'); node.className = 'approval elicitation';
  const title = document.createElement('h2'); title.textContent = `MCP request · ${card.server}`;
  const description = document.createElement('p'); description.textContent = card.message;
  const form = document.createElement('form'); form.className = 'elicitation-fields';
  const controls = new Map<string, HTMLInputElement | HTMLSelectElement>();
  for (const field of card.fields) {
    const label = document.createElement('label'); const name = document.createElement('span'); name.textContent = field.title + (field.required ? ' *' : ''); label.append(name);
    let control: HTMLInputElement | HTMLSelectElement;
    if (field.type === 'enum' || field.type === 'multi') {
      const select = document.createElement('select'); select.multiple = field.type === 'multi';
      if (!select.multiple && !field.required) { const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'Select…'; select.append(empty); }
      for (const option of field.options ?? []) { const item = document.createElement('option'); item.value = option.value; item.textContent = option.label; item.selected = Array.isArray(field.value) ? field.value.includes(option.value) : field.value === option.value; select.append(item); }
      control = select;
    } else {
      const input = document.createElement('input');
      input.type = field.type === 'boolean' ? 'checkbox' : field.type === 'number' || field.type === 'integer' ? 'number' : field.sensitive ? 'password' : field.format === 'email' ? 'email' : field.format === 'uri' ? 'url' : 'text';
      input.checked = field.value === true; if (field.type !== 'boolean') input.value = field.value === undefined ? '' : String(field.value);
      if (field.type === 'number' || field.type === 'integer') { input.step = field.type === 'integer' ? '1' : 'any'; if (field.min !== undefined) input.min = String(field.min); if (field.max !== undefined) input.max = String(field.max); }
      if (field.type === 'string') { if (field.min !== undefined) input.minLength = field.min; if (field.max !== undefined) input.maxLength = field.max; }
      control = input;
    }
    control.name = field.name; control.required = field.required && field.type !== 'boolean'; controls.set(field.name, control); label.append(control);
    if (field.description || field.format) { const help = document.createElement('span'); help.className = 'muted'; help.textContent = [field.description, field.format ? `Format: ${field.format}` : ''].filter(Boolean).join(' · '); label.append(help); }
    form.append(label);
  }
  const actions = document.createElement('div'); actions.className = 'approval-actions';
  if (card.url) { const open = document.createElement('button'); open.type = 'button'; open.textContent = 'Open requested page'; open.addEventListener('click', () => api.postMessage({ type: 'elicitationUrl', id: card.id })); actions.append(open); }
  if (card.unsupported) { const reason = document.createElement('p'); reason.textContent = card.unsupported; node.append(reason); }
  for (const action of ['accept', 'decline', 'cancel'] as const) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = action[0]!.toUpperCase() + action.slice(1);
    if (action === 'accept' && card.unsupported) { button.disabled = true; button.dataset.locked = 'true'; }
    button.addEventListener('click', () => {
      if (action === 'accept' && !form.reportValidity()) return;
      const content: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const field of card.fields) {
        const control = controls.get(field.name)!;
        content[field.name] = field.type === 'boolean' ? (control as HTMLInputElement).checked : field.type === 'multi' ? Array.from((control as HTMLSelectElement).selectedOptions).map(option => option.value) : field.type === 'number' || field.type === 'integer' ? control.value === '' ? null : Number(control.value) : control.value;
      }
      for (const control of actions.querySelectorAll('button')) control.disabled = true;
      api.postMessage({ type: 'elicitation', id: card.id, action, content: card.url || action !== 'accept' ? null : content });
    }); actions.append(button);
  }
  node.append(title, description, form, actions); return node;
}

document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target : undefined;

  const link = target?.closest('a[data-href]');
  if (link) { event.preventDefault(); api.postMessage({ type: 'openLink', href: (link as HTMLElement).dataset.href }); }
  const file = target?.closest<HTMLElement>('code[data-file]');
  if (file && !window.getSelection()?.toString()) api.postMessage({ type: 'openFileReference', reference: file.dataset.file });
});
// A file name in code is a link for the keyboard too.
document.addEventListener('keydown', event => {
  const file = event.target instanceof HTMLElement && event.target.matches('code[data-file]') ? event.target : undefined;
  if (file && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); api.postMessage({ type: 'openFileReference', reference: file.dataset.file }); }
});
window.addEventListener('message', event => {
  const message = event.data;chatTools.receive(message);
  // A fork of an added message opens with the first and added messages ready in the box (0.6.0, not sent).
  if (message.type === 'prefill' && typeof message.text === 'string') { if (!input.value.trim()) { setInputText(message.text); if (document.hasFocus()) input.focus(); } return; }
  if(message.type==='state')uiPolicy=message.policy??{};
  if (message.type === 'pickerOptions') { models = message.models;editorContext={currentFile:message.currentFile,currentSelection:message.currentSelection};skills=Array.isArray(message.skills)?message.skills:[];popups.refresh(); }
  if (message.type === 'skills' && Array.isArray(message.skills)) { skills = message.skills; popups.refresh(); }
  if (message.type === 'focusComposer') focusComposerSoon();
  if (message.type === 'remembered') setInputText('');
  if (message.type === 'voiceToggle') toggleVoice();
  if (message.type === 'voiceLevel' && typeof message.level === 'number' && voiceState === 'recording') { waveLevels.push(Math.max(0, Math.min(1, message.level))); voiceWave.dataset.samples = String(++waveSamples); drawWave(); }
  if (message.type === 'voice') setVoice(message.available === true ? (voiceState === 'off' ? 'idle' : voiceState) : 'off');
  if (message.type === 'voiceState' && ['idle', 'recording', 'writing'].includes(String(message.state))) { if (voiceState !== 'off') setVoice(message.state as typeof voiceState); }
  if (message.type === 'voiceText' && typeof message.text === 'string') { if (voiceState !== 'off') setVoice('idle'); if (message.text) { setInputText(message.text); input.focus(); } }
  if (message.type === 'openPopup') popups.open(message.popup);
  if (message.type === 'state') document.body.dataset.chatTheme = 'vscode';
  if(message.type==='infoCard')showInfo(message.title,message.lines,message.usage===true);
  if(message.type==='attachmentStored'){pendingUploads.delete(message.uploadId);controls();if(sendWhenReady&&!pendingUploads.size){const next=sendWhenReady;sendWhenReady=undefined;submit(next.queue);}}
  if(message.type==='state'){if(Array.isArray(message.attachments))attachments=message.attachments;if(message.attachmentLimit)attachmentBytes=message.attachmentLimit;}
  if (message.type === 'state') {
    // 0.6.0 (P1): the extension sends only new or changed messages; rebuild the full list. Missing piece -> ask for everything again.
    const rows = rowStore.apply(message.rowsPatch, message.state.rows); if (!rows) { api.postMessage({ type: 'ready' }); return; }
    render({ ...message.state, rows }, message.expandReasoning === true, message.preferences, message.defaultStepsView);
    if (!firstStateShown) { firstStateShown = true; focusComposerSoon(); }
  }
  if (message.type === 'sent') {
    sending = false;attachments=attachments.filter(item=>!(message.attachmentIds??[]).includes(item.id));renderAttachments();
    if (input.value === submitted) setInputText('');
    historyIndex = -1;
    saveDraft(); resizeInput(); controls();
  }
  if (message.type === 'actionError') {if(message.uploadId){pendingUploads.delete(message.uploadId);sendWhenReady=undefined;} popups.close(true); sending = false;renderAttachments(); for (const button of element('approvals').querySelectorAll<HTMLButtonElement>('button:not([data-locked])')) button.disabled = false; controls(); }
});
api.postMessage({ type: 'ready' });
api.postMessage({ type: 'chatFocus', focused: document.hasFocus() });
controls();

resizeInput();
