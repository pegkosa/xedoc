import type { ThreadTokenUsage } from '../protocol/v2/ThreadTokenUsage';

export interface UsageData { days: Record<string, number>; turns: Record<string, number>; chats: Record<string, number> }
/** Only numeric counters, never prompts or account credentials. Replay-safe. */
export class UsageLedger {
  readonly data: UsageData;
  constructor(saved?: Partial<UsageData>) { this.data = { days: { ...saved?.days }, turns: { ...saved?.turns }, chats: { ...saved?.chats } }; }
  record(threadId: string, _turnId: string, usage: ThreadTokenUsage, date = new Date(), consumed = true): boolean {
    const total = usage.total.totalTokens; const last = usage.last.totalTokens;
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(last) || total < 0 || last < 0) return false;
    const key = `total:${threadId}`;
    const previous = this.data.turns[key] ?? Math.max(0, total - last);
    // Thread total covers every model call, including tool loops in one turn.
    // A repeated event or replay cannot charge the same tokens twice.
    this.data.turns[key] = Math.max(total, previous);
    this.data.chats[threadId] = total;
    const delta = Math.max(0, total - previous);
    if (!delta || !consumed) return false;
    const day = date.toISOString().slice(0, 10);
    this.data.days[day] = (this.data.days[day] ?? 0) + delta;
    return true;
  }
  periods(date = new Date()): { today: number; week: number; month: number } {
    const day = date.toISOString().slice(0, 10);
    const week = new Date(day); week.setUTCDate(week.getUTCDate() - (week.getUTCDay() + 6) % 7);
    const first = week.toISOString().slice(0, 10); const month = day.slice(0, 7);
    const entries = Object.entries(this.data.days).filter(([key]) => key <= day);
    return { today: this.today(date), week: entries.filter(([key]) => key >= first).reduce((sum, [, count]) => sum + count, 0), month: entries.filter(([key]) => key.startsWith(month)).reduce((sum, [, count]) => sum + count, 0) };
  }
  today(date = new Date()): number { return this.data.days[date.toISOString().slice(0, 10)] ?? 0; }
}
export function tokensLabel(tokens: number): string {
  return tokens >= 1000 ? `${new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(tokens / 1000)}k tokens` : `${Math.max(0, tokens)} tokens`;
}
