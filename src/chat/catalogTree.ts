import type { Thread } from '../protocol/v2/Thread';
import type { ThreadSection } from '../protocol/v2/ThreadSection';
import { CODEX_PINNED_SECTION_ID } from './pins';

export type CatalogNode =
  | { kind: 'thread'; thread: Thread; archived: boolean }
  | { kind: 'section'; section: ThreadSection; cwd?: string; count: number; children: CatalogNode[] }
  | { kind: 'bucket'; id: string; label: string; bucket: 'pinned' | 'other' | 'archived'; cwd?: string; children: CatalogNode[] }
  | { kind: 'workspace'; id: string; label: string; cwd: string; children: CatalogNode[] };

export function catalogTree(threads: Thread[], archived: Thread[], sections: ThreadSection[], pinned: readonly string[], folders: { name: string; path: string }[], allFolders: boolean): CatalogNode[] {
  const pinSet = new Set(pinned);
  const scope = (cwd?: string): CatalogNode[] => {
    const active = threads.filter(thread => !cwd || thread.cwd === cwd);
    const old = archived.filter(thread => !cwd || thread.cwd === cwd);
    const node = (thread: Thread, archived = false): CatalogNode => ({ kind: 'thread', thread, archived });
    const recent = (values: Thread[]): Thread[] => [...values].sort((a, b) => b.updatedAt - a.updatedAt);
    const pinnedThreads = recent(active.filter(thread => pinSet.has(thread.id)));
    const result: CatalogNode[] = [{ kind: 'bucket', id: `pinned:${cwd ?? '*'}`, label: 'Pinned', bucket: 'pinned', cwd, children: pinnedThreads.map(thread => node(thread)) }];
    for (const section of sections.filter(section => section.id !== CODEX_PINNED_SECTION_ID)) {
      const members = active.filter(thread => thread.section?.id === section.id);
      if (!allFolders && cwd && !members.length) continue;
      result.push({ kind: 'section', section, cwd, count: members.length, children: members.filter(thread => !pinSet.has(thread.id)).map(thread => node(thread)) });
    }
    result.push({ kind: 'bucket', id: `other:${cwd ?? '*'}`, label: 'Other chats', bucket: 'other', cwd, children: recent(active.filter(thread => (!thread.section || thread.section.id === CODEX_PINNED_SECTION_ID) && !pinSet.has(thread.id))).map(thread => node(thread)) });
    result.push({ kind: 'bucket', id: `archived:${cwd ?? '*'}`, label: 'Archived', bucket: 'archived', cwd, children: recent(old).map(thread => node(thread, true)) });
    return result;
  };
  if (!allFolders && folders.length > 1) return folders.map(folder => ({ kind: 'workspace', id: `workspace:${folder.path}`, label: folder.name, cwd: folder.path, children: scope(folder.path) }));
  return scope(!allFolders ? folders[0]?.path : undefined);
}
