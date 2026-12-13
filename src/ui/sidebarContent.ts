import {mcpErrorCopy,mcpErrorMessage} from './mcpStatus';
import {compactMcpStatus,mcpToolCount} from './mcpRows';
import { escapeHtml as e } from './escape';
import { icon } from './icons';
import { statusDot, type ServerSummary } from './accountContent';
import { CODEX_PINNED_SECTION_ID } from '../chat/pins';

export type ChatStatus = 'idle' | 'running' | 'waiting' | 'error';
export type StatusFilter = 'all' | 'running' | 'waiting' | 'error';
export interface SidebarChat { id: string; title: string; firstMessage?:string; cwd: string; /** 0.8.0: a general chat (no project folder). */ general?: boolean; updatedAt: number; status: ChatStatus; pinned: boolean; archived: boolean; sectionId: string | null; matchesSearch?: boolean }
export interface SidebarSection { id: string; name: string; color?: string | null; icon?: string | null }
export interface SidebarModel {
  account: { signedIn: boolean; keyHint?: string; busy?: boolean }; chats: SidebarChat[]; sections: SidebarSection[];
  servers: ServerSummary[]; folders: { name: string; path: string }[]; allFolders: boolean; query: string;
  filter: StatusFilter; activeOnly: boolean; activeId?: string; searchNotice?: string;
  error?: { message: string; actions: { label: string; command: string; arguments?: string[] }[] };
}
export interface SidebarUiState { collapsed?: Record<string, boolean>; selected?: string[]; searchOpen?: boolean }
export interface SidebarGroup { id: string; name: string; kind: 'pinned' | 'group' | 'other' | 'archived' | 'workspace'; chats: SidebarChat[]; groups?: SidebarGroup[]; section?: SidebarSection; cwd?: string }
export function relativeTime(timestamp: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now / 1000 - timestamp) / 60));
  return minutes < 1 ? 'now' : minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}
export function sidebarGroups(model: SidebarModel): SidebarGroup[] {
  const term = model.query.toLocaleLowerCase();
  const matches = (chat: SidebarChat): boolean => (!term || chat.title.toLocaleLowerCase().includes(term) || chat.matchesSearch === true) && (model.filter === 'all' || chat.status === model.filter) && (!model.activeOnly || chat.status === 'running');
  const quickHome = model.folders[0]?.path;
  const scope = (cwd?: string): SidebarGroup[] => {
    // 0.8.0: quick chats (no folder) are listed with the chats of the (first) folder, so pin, groups and archive work.
    const source = model.chats.filter(chat => chat.general ? (!cwd || cwd === quickHome) : (!cwd || chat.cwd === cwd));
    const chats = source.filter(matches).sort((a, b) => b.updatedAt - a.updatedAt);
    const active = chats.filter(chat => !chat.archived); const groups: SidebarGroup[] = [];
    const pinned = active.filter(chat => chat.pinned);
    if (pinned.length) groups.push({ id: `pinned:${cwd ?? '*'}`, name: 'Pinned', kind: 'pinned', chats: pinned });
    for (const section of model.sections.filter(section => section.id !== CODEX_PINNED_SECTION_ID)) {
      groups.push({ id: `section:${cwd ?? '*'}:${section.id}`, name: section.name, kind: 'group', section, chats: active.filter(chat => !chat.pinned && chat.sectionId === section.id) });
    }
    groups.push({ id: `other:${cwd ?? '*'}`, name: 'Ungrouped', kind: 'other', chats: active.filter(chat => !chat.pinned && (!chat.sectionId || chat.sectionId === CODEX_PINNED_SECTION_ID)) });
    groups.push({ id: `archived:${cwd ?? '*'}`, name: 'Archived chats', kind: 'archived', chats: chats.filter(chat => chat.archived) });
    return groups.map(group => ({ ...group, cwd }));
  };
  if (!model.allFolders && model.folders.length > 1) return model.folders.map(folder => ({ id: `workspace:${folder.path}`, name: folder.name, kind: 'workspace' as const, chats: [], groups: scope(folder.path) }));
  return scope(!model.allFolders ? model.folders[0]?.path : undefined);
}
export function threadContext(chat: SidebarChat, selected: string[] = []): Record<string, unknown> {
  return { webviewSection: 'xedoc.thread', xedocThreadId: chat.id, xedocSelectedIds: selected.includes(chat.id) ? selected : [chat.id], xedocMulti: selected.includes(chat.id) && selected.length > 1, xedocPinned: chat.pinned, xedocArchived: chat.archived, preventDefaultContextMenuItems: true };
}
const context = (value: unknown): string => ` data-vscode-context="${e(JSON.stringify(value))}"`;
const button = (command: string, label: string, glyph: string, id?: string): string => `<button type="button" data-command="${command}"${id ? ` data-id="${e(id)}"` : ''} title="${e(label)}" aria-label="${e(label)}">${icon(glyph)}</button>`;
export function sidebarContent(model: SidebarModel, ui: SidebarUiState = {}, now = Date.now()): string {
  const collapsed: Record<string, boolean> = { mcp: true, ...ui.collapsed };
  const account = model.account;
  const sectionHead = (id: string, label: string, tail = ''): string => `<div class="section-heading"><button type="button" data-collapse="${id}" aria-expanded="${!collapsed[id]}" aria-controls="section-${id}">${icon(collapsed[id] ? 'chevron-right' : 'chevron-down')}<span>${label}</span></button>${tail}</div>`;
  const chatRow = (chat: SidebarChat): string => `<div class="chat-row${(ui.selected!==undefined?ui.selected.includes(chat.id):model.activeId===chat.id)?' selected':''}" role="treeitem" tabindex="0" draggable="${!chat.archived}" aria-selected="${(ui.selected!==undefined?ui.selected.includes(chat.id):model.activeId===chat.id)}" aria-label="${e(chat.title + ', ' + chat.status + ', ' + relativeTime(chat.updatedAt, now))}" data-chat-id="${e(chat.id)}" data-section-id="${e(chat.sectionId ?? '')}" data-cwd="${e(chat.cwd)}"${context(threadContext(chat, ui.selected))} title="${e(chat.title+(chat.firstMessage?'\n'+chat.firstMessage:'')+'\n'+chat.cwd)}">${chat.status === 'idle' ? '<span class="status-placeholder"></span>' : statusDot(chat.status)}<span class="chat-name">${chat.general ? `<span class="quick-mark" title="Quick chat (no folder)" aria-label="Quick chat">⚡️</span>` : ''}${e(chat.title)}</span><span class="chat-time">${relativeTime(chat.updatedAt, now)}</span><span class="row-actions">${!chat.archived ? button(chat.pinned ? 'unpin' : 'pin', chat.pinned ? 'Unpin chat' : 'Pin chat', chat.pinned ? 'pinned' : 'pin', chat.id) + button('archive', 'Archive chat', 'archive', chat.id) : button('unarchive', 'Unarchive chat', 'unarchive', chat.id)}<button type="button" data-more="true" title="More chat actions" aria-label="More chat actions">${icon('ellipsis')}</button></span></div>`;
  const groupHtml = (group: SidebarGroup): string => {
    const closed = collapsed[group.id] ?? group.kind === 'archived';
    const section = group.section;
    const drop = group.kind === 'group' || group.kind === 'other' ? ` data-drop-section="${e(section?.id ?? '')}"${group.cwd ? ` data-drop-cwd="${e(group.cwd)}"` : ''}` : '';
    const glyph = group.kind === 'pinned' ? 'pinned' : group.kind === 'archived' ? 'archive' : group.kind === 'workspace' ? 'root-folder' : group.kind === 'other' ? 'list-unordered' : /^[\w-]+$/.test(section?.icon ?? '') ? section!.icon! : 'folder';
    const ctx = section ? context({ webviewSection: 'xedoc.section', xedocSectionId: section.id, preventDefaultContextMenuItems: true }) : context({ webviewSection: 'xedoc.builtin', preventDefaultContextMenuItems: true });
    const count = group.groups?.reduce((sum, child) => sum + child.chats.length, 0) ?? group.chats.length;
    return `<div class="chat-group"${ctx}><button type="button" class="group-heading" data-collapse="${e(group.id)}" aria-expanded="${!closed}" aria-controls="children-${e(group.id)}"${drop}>${icon(closed ? 'chevron-right' : 'chevron-down')}${section?.color ? `<span class="group-dot" data-color="${e(section.color)}" aria-hidden="true"></span>` : ''}${!section?.color || section.icon ? icon(glyph) : ''}<span class="group-name">${e(group.name)}</span><span class="count-badge" aria-label="${count} chats">${count}</span></button><div id="children-${e(group.id)}" role="group"${closed ? ' hidden' : ''}>${group.groups ? group.groups.map(groupHtml).join('') : group.chats.map(chatRow).join('')}</div></div>`;
  };
  const active = model.chats.filter(chat => !chat.archived && chat.status === 'running').length;
  const filterLabels = { all: 'All', running: 'Running', waiting: 'Waiting for approval', error: 'Errors' };
  return `${model.error ? `<div class="sidebar-error" role="alert"><p>${e(model.error.message)}</p><button data-copy-key="sidebar-error:${e(model.error.message)}" data-copy-text="${e(model.error.message)}" title="Copy error details">Copy</button><div>${model.error.actions.map(action => `<button type="button" data-error-command="${e(action.command)}" data-arguments="${e(JSON.stringify(action.arguments ?? []))}">${e(action.label)}</button>`).join('')}</div></div>` : ''}
${sectionHead('account', 'Account', '<span class="section-links"><button class="text-link" data-command="account" title="Open Xedoc Settings">Settings</button></span>')}<div class="account-section" id="section-account"${collapsed.account ? ' hidden' : ''}><div class="sidebar-account">${icon('key')}<div><strong>API key</strong><span class="key-hint" title="${e(account.signedIn ? account.keyHint ?? 'API key is set' : 'Not signed in')}">${e(account.signedIn ? account.keyHint ?? 'API key is set' : 'Not signed in')}</span></div>${account.signedIn ? `<span class="status-chip ok">${statusDot('connected')}Connected</span>` : `<button data-command="signIn"${account.busy?' disabled aria-busy="true"':''}>Sign in</button>`}</div></div>
${sectionHead('chats', 'Chats', `<span class="section-links"><button class="quick-link" data-command="newQuickChat" title="Quick chat: a chat without a project folder. Codex cannot read or change your files."><span class="quick-emoji" aria-hidden="true">⚡️</span><span>Quick chat</span></button></span>`)}<div id="section-chats"${collapsed.chats ? ' hidden' : ''}><button class="new-chat" data-command="newChat">${icon('add')}<span>New chat</span><kbd>${/Mac/.test(globalThis.navigator?.platform ?? '') ? '⌘⌥X' : 'Ctrl+Alt+X'}</kbd></button>
<div class="folder-switch" role="group" aria-label="Chat folders"><button data-folder="this" aria-pressed="${!model.allFolders}">${icon('folder')}<span>This folder</span></button><button data-folder="all" aria-pressed="${model.allFolders}">${icon('folder-library')}<span>All folders</span></button></div>
<div class="filter-row"><label class="filter-choice" title="Filter chats: ${filterLabels[model.filter]}">${icon('filter')}<span class="filter-label">${filterLabels[model.filter]}</span>${icon('chevron-down')}<select id="statusFilter" aria-label="Filter chats">${Object.entries(filterLabels).map(([value, label]) => `<option value="${value}"${value === model.filter ? ' selected' : ''}>${label}</option>`).join('')}</select></label><button class="active-filter${model.activeOnly ? ' on' : ''}" data-active="true" aria-pressed="${model.activeOnly}" title="Active chats: ${active}"><span class="active-dot${active ? ' on' : ''}" aria-hidden="true"></span><span class="active-word">Active</span><span class="active-count">${active}</span></button><span class="spacer"></span><button class="search-toggle icon-only" data-search="true" aria-label="Search chats" title="Search chats">${icon('search')}</button><button class="new-group" data-command="newGroup" title="New group" aria-label="New group">${icon('new-folder')}<span class="filter-label">New group</span></button></div>
<div class="inline-search"${ui.searchOpen || model.query ? '' : ' hidden'}><input id="chatSearch" aria-label="Search chats" placeholder="Search chats" value="${e(model.query)}"><button data-command="clearSearch" title="Clear search" aria-label="Clear search">${icon('close')}</button></div>
${model.searchNotice ? `<p class="search-note">${e(model.searchNotice)}</p>` : ''}<div class="chat-list" role="tree" aria-label="Chats" aria-multiselectable="true">${sidebarGroups(model).map(groupHtml).join('')}</div></div>
`;
}

export function sidebarMove(message: Record<string, unknown>, model: Pick<SidebarModel, 'chats' | 'sections' | 'folders'>): { ids: string[]; sectionId: string | null; beforeThreadId?: string } | undefined {
  if (!Array.isArray(message.ids) || !message.ids.length || message.ids.length > 100) return;
  const current = new Map(model.chats.filter(chat => !chat.archived).map(chat => [chat.id, chat]));
  if (!message.ids.every((id): id is string => typeof id === 'string' && current.has(id))) return;
  const ids = [...new Set(message.ids as string[])];
  const sectionId = message.sectionId === '' || message.sectionId === null ? null : typeof message.sectionId === 'string' ? message.sectionId : undefined;
  if (sectionId === undefined || sectionId && (!model.sections.some(section => section.id === sectionId) || sectionId === CODEX_PINNED_SECTION_ID)) return;
  const beforeThreadId = typeof message.beforeThreadId === 'string' ? message.beforeThreadId : undefined;
  if (beforeThreadId && (!current.has(beforeThreadId) || (current.get(beforeThreadId)?.sectionId ?? null) !== sectionId)) return;
  if (typeof message.cwd === 'string' && (!model.folders.some(folder => folder.path === message.cwd) || ids.some(id => current.get(id)?.cwd !== message.cwd))) return;
  return { ids, sectionId, beforeThreadId };
}

export function mcpSidebarContent(servers: ServerSummary[]): string {
  return `<div class="mcp-view" aria-label="MCP servers">${servers.map(server=>`<div class="mcp-entry"><div class="mcp-entry-main"><button class="mcp-row" data-mcp-id="${e(server.id)}" title="Open ${e(server.name)}">${icon('plug')}<strong>${e(server.name)}</strong></button>${compactMcpStatus(server)}${mcpToolCount(server)}<button type="button" data-mcp-test="${e(server.id)}" title="Test ${e(server.name)} without a model call"${server.test?.state==='testing'||server.status==='disabled'?' disabled':''}>${icon('refresh')} Test</button></div>${mcpErrorMessage(server)}${mcpErrorCopy(server,server.id)}</div>`).join('')||'<p class="empty-state">No MCP servers configured.</p>'}</div>`;
}
