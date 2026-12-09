import type { ChatRow } from './state';

/**
 * 0.6.0 performance (P1): remember what one chat tab already shows, so only new or changed messages are masked and sent.
 * Before 0.6.0 the whole chat (MBs in long chats) was masked and sent 25 times per second while Codex worked.
 * Streaming appends to a message in place, so a cheap fingerprint is used instead of comparing whole texts.
 */
const tail = (text: string): string => text.length > 48 ? text.slice(-48) : text;
const parts = (list?: string[]): string => list ? `${list.length}:${list.reduce((total, item) => total + item.length, 0)}:${tail(list.at(-1) ?? '')}` : '-';
export function rowSignature(row: ChatRow): string {
  const changes = row.changes ? `${row.changes.length}:${row.changes.reduce((total, change) => total + change.diff.length + change.path.length, 0)}` : '-';
  return [row.kind, row.status, row.title, row.turnId ?? '', row.plan ? 1 : 0, row.alwaysVisible ? 1 : 0, row.text.length, tail(row.text), changes, parts(row.summary), parts(row.content)].join('\u0001');
}
export interface RowsPatch { full: boolean; order?: string[]; rows: ChatRow[] }
export class RowSync {
  private sent = new Map<string, string>(); private order: string | undefined;
  private masked = new Map<string, { sig: string; row: ChatRow }>();
  /** The tab reloaded or the masking changed: send everything again. */
  reset(clearMasks = false): void { this.sent.clear(); this.order = undefined; if (clearMasks) this.masked.clear(); }
  /** What to send now; undefined when no message was added, changed, removed or moved. */
  diff(rows: readonly ChatRow[], mask: (row: ChatRow) => ChatRow): RowsPatch | undefined {
    const full = this.order === undefined; const ids = rows.map(row => row.id); const order = ids.join('\u0001');
    const changed: ChatRow[] = []; const seen = new Set<string>();
    for (const row of rows) {
      seen.add(row.id); const sig = rowSignature(row); if (!full && this.sent.get(row.id) === sig) continue;
      let cached = this.masked.get(row.id); if (!cached || cached.sig !== sig) { cached = { sig, row: mask(row) }; this.masked.set(row.id, cached); }
      changed.push(cached.row); this.sent.set(row.id, sig);
    }
    for (const id of [...this.sent.keys()]) if (!seen.has(id)) { this.sent.delete(id); this.masked.delete(id); }
    const orderChanged = full || order !== this.order; this.order = order;
    if (!changed.length && !orderChanged) return undefined;
    return { full, ...(orderChanged ? { order: ids } : {}), rows: changed };
  }
}
/** The chat page side: rebuild the full message list from patches; undefined means "ask for the full chat again". */
export class RowStore {
  private rows = new Map<string, ChatRow>(); private order: string[] = [];
  apply(patch: RowsPatch | undefined, fullRows?: ChatRow[]): ChatRow[] | undefined {
    if (!patch) { const rows = fullRows ?? []; this.rows = new Map(rows.map(row => [row.id, row])); this.order = rows.map(row => row.id); return rows; }
    if (patch.full) this.rows.clear();
    for (const row of patch.rows) this.rows.set(row.id, row);
    if (patch.order) { this.order = patch.order; const keep = new Set(patch.order); for (const id of [...this.rows.keys()]) if (!keep.has(id)) this.rows.delete(id); }
    const rows = this.order.map(id => this.rows.get(id));
    return rows.every(row => !!row) ? rows as ChatRow[] : undefined;
  }
}
