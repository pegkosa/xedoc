import { EventEmitter } from 'node:events';
import { AppServerClient, type Responses } from '../backend/rpc';
import type { Thread } from '../protocol/v2/Thread';
import type { ThreadSection } from '../protocol/v2/ThreadSection';
import type { ThreadSectionAppearance } from '../protocol/v2/ThreadSectionAppearance';
import type { ServerNotification } from '../protocol/ServerNotification';
import type { ChatState } from './state';
import { CODEX_PINNED_SECTION_ID, protectSectionId, validateGroupName } from './pins';
import { rowFromItem } from './state';
import {isXedocThread,isUsedChat} from './visibility';

export class ChatCatalog extends EventEmitter {
  readonly archived = new Map<string, Thread>();
  readonly sections = new Map<string, ThreadSection>();
  query = '';
  searching = false;
  searchMatches = new Set<string>();
  searchNotice?: string;
  private generation = 0;
  private usedHistory=new Set<string>();
  private checkedHistory=new Map<string,number>();
  constructor(readonly client: AppServerClient, readonly threads: Map<string, Thread>, private readonly openChats: Map<string, ChatState>) {
    super();
    client.on('notification', (event: ServerNotification) => {
      if (['thread/started','thread/name/updated','thread/status/changed','thread/archived','thread/unarchived','thread/deleted','thread/section/changed','thread/settings/updated','thread/reverted','thread/closed','turn/started','turn/completed'].includes(event.method)) this.emit('refreshNeeded');
      if (event.method === 'thread/deleted') { this.threads.delete(event.params.threadId); this.archived.delete(event.params.threadId);this.usedHistory.delete(event.params.threadId);this.checkedHistory.delete(event.params.threadId); this.emit('deleted', event.params.threadId); this.emit('changed'); }
    });
  }

  isUsed(thread:Thread):boolean {return isXedocThread(thread)&&(isUsedChat(thread,this.openChats.get(thread.id))||this.usedHistory.has(thread.id));}

  /** A saved image-only request may have no preview. Read history, never resume/start it. */
  private async checkUserHistory(threads:Thread[],generation:number):Promise<void>{
    let offset=0;
    await Promise.all(Array.from({length:Math.min(3,threads.length)},async()=>{
      while(offset<threads.length&&generation===this.generation){
        const thread=threads[offset++];if(!thread||this.isUsed(thread)||this.openChats.has(thread.id)||this.checkedHistory.get(thread.id)===thread.updatedAt)continue;
        try{
          await this.client.request('thread/read',{threadId:thread.id,includeTurns:false});
          let cursor:string|null=null,used=false;
          do{
            const page:Responses['thread/turns/list']=await this.client.request('thread/turns/list',{threadId:thread.id,cursor,limit:50,sortDirection:'asc',itemsView:'full'});
            for(const turn of page.data){
              if(turn.items.some(item=>item.type==='userMessage')){used=true;break;}
              if(turn.itemsView!=='full'){
                let itemCursor:string|null=null;
                do{const items:Responses['thread/items/list']=await this.client.request('thread/items/list',{threadId:thread.id,turnId:turn.id,cursor:itemCursor,limit:100});if(items.data.some(entry=>entry.item.type==='userMessage')){used=true;break;}itemCursor=items.nextCursor;}while(itemCursor&&generation===this.generation);
              }
              if(used)break;
            }
            cursor=page.nextCursor;
          }while(cursor&&!used&&generation===this.generation);
          if(generation===this.generation){this.checkedHistory.set(thread.id,thread.updatedAt);if(used)this.usedHistory.add(thread.id);}
        }catch{
          // Unmaterialized new threads have no saved history yet. Retry after an
          // update; an unavailable history is never treated as a user message.
        }
      }
    }));
  }

  private async listThreads(cwd: string[] | undefined, archived: boolean, query?: string, sectionId?: string): Promise<Thread[]> {
    const result: Thread[] = []; let cursor: string | null = null;
    do {
      const page: Responses['thread/list'] = await this.client.request('thread/list', { cwd, archived, cursor, limit: 100, modelProviders: [], sectionId, sortKey: sectionId && !archived ? 'section_position' : 'updated_at', sortDirection: sectionId && !archived ? 'asc' : 'desc', searchTerm: query || undefined });
      result.push(...page.data.filter(isXedocThread)); cursor = page.nextCursor;
    } while (cursor);
    return result;
  }
  async refresh(cwd?: string[], query = ''): Promise<void> {
    const generation = ++this.generation;
    this.query = query; this.searching = !!query; this.searchMatches.clear(); this.searchNotice = undefined; this.emit('changed');
    const sections: ThreadSection[] = []; let cursor: string | null = null;
    do {
      const page: Responses['threadSection/list'] = await this.client.request('threadSection/list', { cursor, limit: 100 });
      sections.push(...page.data); cursor = page.nextCursor;
    } while (cursor);
    const [threads, archived] = await Promise.all([this.listThreads(cwd, false), this.listThreads(cwd, true)]);
    await this.checkUserHistory([...threads,...archived],generation);
    const orderedGroups = await Promise.all(sections.filter(section => threads.some(thread => thread.section?.id === section.id)).map(section => this.listThreads(cwd, false, undefined, section.id)));
    if (generation !== this.generation) return;
    for (const thread of this.threads.values()) if (this.openChats.has(thread.id) && !threads.some(value => value.id === thread.id) && !archived.some(value => value.id === thread.id) && (!cwd || cwd.includes(thread.cwd))) threads.push(thread);
    this.threads.clear();
    for (const thread of [...orderedGroups.flat(), ...threads]) if (!this.threads.has(thread.id)) this.threads.set(thread.id, thread);
    this.archived.clear(); archived.forEach(thread => this.archived.set(thread.id, thread));
    this.sections.clear(); sections.filter(section => section.id !== CODEX_PINNED_SECTION_ID).forEach(section => this.sections.set(section.id, section));
    this.emit('changed');
    if (query) {
      const term = query.toLocaleLowerCase();
      const [titleMatches, archivedMatches] = await Promise.all([this.listThreads(cwd, false, query), this.listThreads(cwd, true, query)]);
      if (generation !== this.generation) return;
      for (const thread of [...titleMatches, ...archivedMatches]) this.searchMatches.add(thread.id);
      const candidates = [...threads, ...archived].filter(thread => this.isUsed(thread)&&!this.searchMatches.has(thread.id));
      // searchTerm is documented as a title filter. Read saved items as well to
      // support content search without inventing a server method or model call.
      let offset = 0;
      await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, async () => {
        while (offset < candidates.length && generation === this.generation) {
          const thread = candidates[offset++]; if (!thread) continue;
          try { if (await this.containsText(thread.id, term, () => generation !== this.generation)) this.searchMatches.add(thread.id); }
          catch { this.searchNotice = 'Some saved histories could not be searched.'; }
          this.emit('changed');
        }
      }));
    }
    if (generation !== this.generation) return;
    this.searching = false; this.emit('changed');
  }
  private async containsText(id: string, term: string, cancelled: () => boolean): Promise<boolean> {
    const cached = this.openChats.get(id);
    if (cached) return cached.rows.some(row => row.text.toLocaleLowerCase().includes(term));
    let cursor: string | null = null;
    do {
      if (cancelled()) return false;
      const page: Responses['thread/turns/list'] = await this.client.request('thread/turns/list', { threadId: id, cursor, sortDirection: 'asc', limit: 50, itemsView: 'full' });
      for (const turn of page.data) {
        if (turn.items.some(item => rowFromItem(turn.id, item, true).text.toLocaleLowerCase().includes(term))) return true;
        if (turn.itemsView !== 'full') {
          let itemCursor: string | null = null;
          do {
            if (cancelled()) return false;
            const items: Responses['thread/items/list'] = await this.client.request('thread/items/list', { threadId: id, turnId: turn.id, cursor: itemCursor, limit: 100 });
            if (items.data.some(entry => rowFromItem(turn.id, entry.item, true).text.toLocaleLowerCase().includes(term))) return true;
            itemCursor = items.nextCursor;
          } while (itemCursor);
        }
      }
      cursor = page.nextCursor;
    } while (cursor);
    return false;
  }
  async rename(id: string, name: string): Promise<void> {
    await this.client.request('thread/name/set', { threadId: id, name });
    const thread = this.threads.get(id) ?? this.archived.get(id); if (thread) thread.name = name;
    const chat = this.openChats.get(id); if (chat) chat.title = name;
    this.emit('changed');
  }
  async archive(ids: string[], archived: boolean): Promise<void> {
    for (const id of ids) {
      if (archived) {
        await this.client.request('thread/archive', { threadId: id });
        const thread = this.threads.get(id); if (thread) { this.archived.set(id, thread); this.threads.delete(id); }
      } else {
        const result = await this.client.request('thread/unarchive', { threadId: id });
        this.threads.set(id, result.thread); this.archived.delete(id);
      }
    }
    this.emit('changed');
  }
  /** Deletes forks before the chats they came from: codex 0.173.0 refuses to delete a chat while a fork still uses its
   * history ("forked history still references it", codex 0.173.0). Those chats are returned, not thrown. */
  async delete(ids: string[]): Promise<{ deleted: string[]; blocked: { id: string; forks: string[] }[] }> {
    const known = (): Thread[] => [...this.threads.values(), ...this.archived.values()];
    const parentOf = (id: string): string | null | undefined => (this.threads.get(id) ?? this.archived.get(id))?.forkedFromId;
    const remaining = [...new Set(ids)]; const order: string[] = [];
    while (remaining.length) { const next = remaining.filter(id => !remaining.some(other => other !== id && parentOf(other) === id)); const pick = next.length ? next : [remaining[0]!]; for (const id of pick) { order.push(id); remaining.splice(remaining.indexOf(id), 1); } }
    const deleted: string[] = [], blocked: { id: string; forks: string[] }[] = [];
    for (const id of order) {
      try { await this.client.request('thread/delete', { threadId: id }); }
      catch (error) { if (/forked history still references/i.test(error instanceof Error ? error.message : String(error))) { blocked.push({ id, forks: known().filter(thread => thread.forkedFromId === id).map(thread => thread.id) }); continue; } this.emit('changed'); throw error; }
      this.threads.delete(id); this.archived.delete(id);this.usedHistory.delete(id);this.checkedHistory.delete(id); this.openChats.delete(id); this.emit('deleted', id); deleted.push(id);
    }
    this.emit('changed'); return { deleted, blocked };
  }
  async fork(id: string): Promise<Thread> {
    const result = await this.client.request('thread/fork', { threadId: id, excludeTurns: true });
    this.threads.set(result.thread.id, result.thread); this.emit('changed'); return result.thread;
  }
  async createSection(name: string): Promise<ThreadSection> {
    validateGroupName(name);
    const result = await this.client.request('threadSection/create', { name });
    this.sections.set(result.section.id, result.section); this.emit('changed'); return result.section;
  }
  async updateSection(id: string, name: string, appearance?: ThreadSectionAppearance | null): Promise<void> {
    protectSectionId(id);
    if (name !== this.sections.get(id)?.name) validateGroupName(name);
    const result = await this.client.request('threadSection/update', { sectionId: id, name, appearance });
    this.sections.set(id, result.section); this.emit('changed');
  }
  async deleteSection(id: string): Promise<void> {
    protectSectionId(id);
    await this.client.request('threadSection/delete', { sectionId: id }); this.sections.delete(id);
    for (const thread of [...this.threads.values(), ...this.archived.values()]) if (thread.section?.id === id) thread.section = null;
    this.emit('changed');
  }
  async move(ids: string[], sectionId: string | null, beforeThreadId?: string): Promise<void> {
    for (const id of ids.filter(id => id !== beforeThreadId)) {
      await this.client.request('thread/section/move', { threadId: id, sectionId, beforeThreadId });
      const thread = this.threads.get(id) ?? this.archived.get(id); if (thread) thread.section = sectionId ? this.sections.get(sectionId) ?? null : null;
    }
    this.emit('changed');
  }
}
