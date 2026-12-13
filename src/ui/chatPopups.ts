import type { ChatState } from '../chat/state';
import type { StepsView } from '../chat/presentation';
import type { ModelChoice } from '../chat/settings';
import { MODES, inferMode, describeMode } from '../chat/modes';
import { icon } from './icons';
import { escapeHtml as e } from './escape';
import { CHAT_COMMANDS, commandDisabled } from '../chat/commands';
import { contextInfo } from '../chat/composer';
import { ATTACHMENT_NOTE } from '../chat/contextInputs';
import { chatAgents, chatTasks } from '../chat/tasks';
export type PopupKind = 'model' | 'mode' | 'add' | 'commands' | 'context' | 'steps' | 'tasks' | 'agents';
export interface PopupContext { /** 0.8.0: when each running task was first seen (ms), for its time in the Tasks list. */ taskSince?: Record<string, number>; now?: number; state: ChatState; models: ModelChoice[]; stepsView: StepsView; skills?: { id?: string; name: string; description: string; scope: string }[]; commandQuery?: string; allowedModes?:string[]; exportEnabled?:boolean; currentFile?: string; currentSelection?: string }
export function popupContent(kind: PopupKind, context: PopupContext): string {
  const { state } = context;
  const item = (choice: string, value: string, label: string, selected: boolean, description = '', glyph = 'check'): string => `<button type="button" role="${choice === 'more' ? 'menuitem' : 'menuitemradio'}"${choice === 'more' ? '' : ` aria-checked="${selected}"`} tabindex="-1" data-popup-choice="${choice}" data-value="${e(value)}" title="${e(description || label)}">${selected || choice === 'mode' || choice === 'more' ? icon(glyph) : '<span class="menu-check-space"></span>'}<span class="popup-copy"><span>${e(label)}</span>${description ? `<span class="popup-description">${e(description)}</span>` : ''}</span>${choice === 'mode' && selected ? icon('check') : ''}</button>`;
  if (kind === 'model') {
    const model = context.models.find(model => model.model === state.settings.model);
    const options = model?.supportedReasoningEfforts ?? [];
    return `<div class="popup-heading">Model</div><div class="popup-models">${context.models.map(model => item('model', model.model, model.displayName, model.model === state.settings.model, model.model)).join('') || '<p class="popup-description">Loading models…</p>'}</div><div class="popup-effort-heading">Reasoning effort</div><div class="popup-efforts" role="group" aria-label="Reasoning effort">${options.map(option => `<button type="button" role="menuitemradio" tabindex="-1" aria-checked="${option.reasoningEffort === state.settings.effort}" data-popup-choice="effort" data-value="${e(option.reasoningEffort)}" title="${e(option.description)}">${e(option.reasoningEffort)}</button>`).join('') || `<span class="popup-description">${e(state.settings.effort)} (model default)</span>`}</div>`;
  }
  if(kind==='tasks'||kind==='agents'){
    // 0.8.0: the running tasks (or the agents) of this chat; a click goes to the step in the chat.
    const list=kind==='tasks'?chatTasks(state):chatAgents(state);const now=context.now??Date.now();
    const time=(id:string):string=>{const since=context.taskSince?.[id];if(since===undefined)return '';const seconds=Math.max(0,Math.floor((now-since)/1000));return ` · ${seconds<60?`${seconds}s`:`${Math.floor(seconds/60)}m ${String(seconds%60).padStart(2,'0')}s`}`;};
    // Same row as the other menus: a 14 px icon column (the dot), the name and one grey line of details.
    const rows=list.map(task=>`<div class="task-line"><button type="button" role="menuitem" tabindex="-1" class="task-item" data-popup-choice="task" data-value="${e(task.target??'')}" title="${e([task.name,task.about,task.detail].filter(Boolean).join('\n'))}"><span class="task-icon" aria-hidden="true"><span class="task-dot${task.running?'':' done'}"></span></span><span class="popup-copy"><span class="task-name">${e(task.name)}</span><span class="popup-description task-meta">${task.code?`<code>${e(task.about)}</code>`:e(task.about)}</span></span><span class="task-time">${task.running?time(task.id).replace(/^ · /,''):'done'}</span></button>${task.processId?`<button type="button" role="menuitem" tabindex="-1" class="task-stop" data-popup-choice="stopTask" data-value="${e(task.processId)}" title="Stop only this task" aria-label="Stop ${e(task.name)}">${icon('close')}</button>`:''}</div>`).join('');
    // A clear title with the count, and one line that says what the list is.
    const running=list.filter(task=>task.running).length;
    const title=kind==='tasks'?`Running tasks · ${running}`:`Agents · ${running} running${list.length>running?`, ${list.length-running} done`:''}`;
    return `<div class="popup-heading popup-title">${e(title)}</div>${rows||`<p class="popup-description popup-note">${kind==='tasks'?'Nothing is running now.':'No agents in this answer.'}</p>`}`;
  }
  if(kind==='steps')return `<div class="popup-heading">Steps view</div>${[['brief','Brief','Group reasoning and tools into one summary.'],['detailed','Detailed','Show each reasoning and tool step separately.']].map(([value,label,description])=>item('steps',value!,label!,context.stepsView===value,description!)).join('')}`;
  if(kind==='context')return `<div class="popup-heading">Context</div><p class="context-detail">${e(contextInfo(state).tooltip)}</p><button type="button" role="menuitem" tabindex="-1" data-popup-choice="command" data-value="compact"${state.running||state.starting?' disabled aria-disabled="true"':''}>${icon('fold')}<span>Compact</span><small>Summarise older context</small></button>`;
  if (kind === 'mode') {
    const current = state.sandboxPolicy.type === 'externalSandbox' ? undefined : inferMode(state.settings.sandbox, state.settings.approvalPolicy, state.settings.reviewer);
    return `<div class="popup-heading">Mode</div>${!current ? `<p class="popup-description">${e(describeMode(state.settings, state.sandboxPolicy.type === 'externalSandbox').label)}</p>` : ''}${MODES.filter(mode=>!context.allowedModes||context.allowedModes.includes(mode.id)).map(mode => item('mode', mode.id, mode.label, mode.id === current, mode.description, mode.id === 'read-only' ? 'shield' : mode.id === 'write' ? 'edit' : mode.id === 'auto' ? 'xedoc-auto' : 'unlock')).join('')}`;
  }
  if (kind === 'add') return `<div class="popup-heading">Add to message</div>${[
    ['mentionFile','file','Mention a file…','@'],['mentionFolder','folder','Mention a folder…',''],
    ['currentFile','go-to-file','Current file',context.currentFile ?? 'No file open'],['selection','selection','Current selection',context.currentSelection ?? 'No selection'],
    ['attachImage','file-media','Attach image…',''],['attachFile','file','Attach file…',''],
  ].map(([value,glyph,label,detail])=>`<button type="button" role="menuitem" tabindex="-1" data-popup-choice="add" data-value="${value}"${value==='currentFile'&&!context.currentFile || value==='selection'&&!context.currentSelection?' disabled aria-disabled="true"':''}>${icon(glyph!)}<span>${label}</span><small>${e(detail!)}</small></button>`).join('')}<p class="popup-data-note">${ATTACHMENT_NOTE}</p>`;
  const query=(context.commandQuery??'').toLowerCase();
  const commands=CHAT_COMMANDS.filter(command=>`${command.id} ${command.description}`.toLowerCase().includes(query));
  return `<div class="popup-heading">Commands</div><input id="commandFilter" type="search" aria-label="Filter commands" placeholder="Filter commands…" value="${e(context.commandQuery??'')}"><div class="command-list">${commands.map(command=>{
    const disabled=command.id==='export'&&context.exportEnabled===false?'Locked by your IT policy':commandDisabled(command.id,state.running||state.starting||state.disconnected);
    const checked=command.id===context.stepsView;
    return `<button type="button" role="menuitem" tabindex="-1" data-popup-choice="command" data-value="${command.id}" title="${e(disabled??command.description)}"${disabled?' disabled aria-disabled="true"':''}>${icon(command.icon)}<span>/${command.id}</span><small>${e(disabled??command.description)}</small>${checked?icon('check'):''}${command.id==='cls'?'<kbd>Ctrl+L</kbd>':''}</button>`;
  }).join('') || '<p class="popup-description">No matching commands.</p>'}</div>${skillsSection(context.skills ?? [], query)}`;
}
/** 0.7.1: skills in the / menu. Choosing one adds it to the message; Codex then follows that skill. */
function skillsSection(skills: { id?: string; name: string; description: string; scope: string }[], query: string): string {
  const shown = skills.filter(skill => `${skill.name} ${skill.description}`.toLowerCase().includes(query));
  const create = !query || ['create', 'skill', 'new'].some(word => word.startsWith(query));
  if (!shown.length && !create) return '';
  const scope = (value: string): string => value === 'user' ? 'Yours' : value === 'repo' ? 'Project' : value === 'system' ? 'Built-in' : value === 'admin' ? 'IT' : value;
  return `<div class="popup-heading">Skills</div><div class="command-list skill-list">${shown.map(skill => `<button type="button" role="menuitem" tabindex="-1" data-popup-choice="skill" data-value="${e(skill.id ?? `${skill.scope}:${skill.name}`)}" title="${e(skill.description)}">${icon('sparkle')}<span>${e(skill.name)}</span><small>${e(scope(skill.scope))} · ${e(skill.description)}</small></button>`).join('')}${create ? `<button type="button" role="menuitem" tabindex="-1" data-popup-choice="newSkill" data-value="new" title="Ask Codex to create a new skill">${icon('add')}<span>Create a skill…</span><small>Describe it; Codex writes it</small></button>` : ''}</div>`;
}
