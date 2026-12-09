import type { ThreadTokenUsageUpdatedNotification } from '../protocol/v2/ThreadTokenUsageUpdatedNotification';
import type { TokenUsageBreakdown } from '../protocol/v2/TokenUsageBreakdown';

export const USAGE_STORAGE_KEY = 'xedoc.usage.v1';
/** Prices per million tokens, in one currency chosen by the administrator/user. */
export interface ModelCostRate { input: number; output: number; cachedInput?: number; cacheWriteInput?: number }
export type CostRates = Record<string, ModelCostRate>;
export interface UsageWarningLimit { period: 'day' | 'week'; tokens: number }
export type UsageZone = 'utc' | 'local';
export interface UsageSample { at: string; model: string | null; tokens: TokenUsageBreakdown }
export interface TurnUsage {
  threadId: string; turnId: string; startedAt: string; model: string | null;
  baseline: TokenUsageBreakdown; highWater: TokenUsageBreakdown; samples: UsageSample[];
}
export interface UsageState { version: 1; turns: TurnUsage[] }
/** VS Code globalState is sufficient; use Xedoc's own ExtensionContext. */
export interface UsageStorage {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}
export interface UsageTotals extends TokenUsageBreakdown {
  /** null if any consumed tokens have no complete price. Zero for an empty period. */
  estimatedCost: number | null; pricedTokens: number; unpricedTokens: number;
}
export interface UsageSummary { today: UsageTotals; week: UsageTotals; month: UsageTotals; all: UsageTotals }
export interface UsageQuery { now?: Date; zone?: UsageZone; threadId?: string; rates?: CostRates }
export interface UsageWarning { period: 'day' | 'week'; tokens: number; limit: number }

const FIELDS: (keyof TokenUsageBreakdown)[] = ['totalTokens', 'inputTokens', 'cachedInputTokens', 'cacheWriteInputTokens', 'outputTokens', 'reasoningOutputTokens'];
export function emptyTokenUsage(): TokenUsageBreakdown {
  return { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
}
function validTokens(value: unknown): value is TokenUsageBreakdown {
  return !!value && typeof value === 'object' && FIELDS.every(key => Number.isSafeInteger((value as TokenUsageBreakdown)[key]) && (value as TokenUsageBreakdown)[key] >= 0);
}
function iso(date: Date): string {
  if (!Number.isFinite(date.getTime())) throw new Error('Usage timestamp must be a valid date.');
  return date.toISOString();
}
function copyTokens(value: TokenUsageBreakdown): TokenUsageBreakdown {
  if (!validTokens(value)) throw new Error('Usage counters must be non-negative safe integers.');
  return Object.fromEntries(FIELDS.map(key => [key, value[key]])) as unknown as TokenUsageBreakdown;
}
function hydrate(saved: unknown): UsageState {
  if (saved == null) return { version: 1, turns: [] };
  if (typeof saved !== 'object' || (saved as UsageState).version !== 1 || !Array.isArray((saved as UsageState).turns)) throw new Error('Unsupported Xedoc usage storage; counters were not overwritten.');
  const turns: TurnUsage[] = [];
  const keys = new Set<string>();
  for (const turn of (saved as UsageState).turns) {
    const key = JSON.stringify([turn?.threadId, turn?.turnId]);
    if (!turn || typeof turn.threadId !== 'string' || !turn.threadId || typeof turn.turnId !== 'string' || !turn.turnId || !validTokens(turn.baseline) || !validTokens(turn.highWater) || !Array.isArray(turn.samples) || !Number.isFinite(Date.parse(turn.startedAt)) || (turn.model !== null && typeof turn.model !== 'string') || keys.has(key)) throw new Error('Invalid Xedoc usage storage; counters were not overwritten.');
    keys.add(key);
    const samples = turn.samples.map(sample => {
      if (!sample || !Number.isFinite(Date.parse(sample.at)) || (sample.model !== null && typeof sample.model !== 'string')) throw new Error('Invalid Xedoc usage sample.');
      return { at: iso(new Date(sample.at)), model: sample.model, tokens: copyTokens(sample.tokens) };
    });
    turns.push({ threadId: turn.threadId, turnId: turn.turnId, startedAt: iso(new Date(turn.startedAt)), model: turn.model, baseline: copyTokens(turn.baseline), highWater: copyTokens(turn.highWater), samples });
  }
  return { version: 1, turns };
}

/**
 * Durable counters only: no messages, keys, paths or account data. Writes are serialized
 * and become visible only after persistence succeeds. One store per extension host.
 */
export class UsageStore {
  private state: UsageState;
  private pending: Promise<unknown> = Promise.resolve();
  constructor(private readonly storage: UsageStorage) { this.state = hydrate(storage.get<unknown>(USAGE_STORAGE_KEY)); }
  snapshot(): UsageState { return structuredClone(this.state); }

  /**
   * Call on turn/started with the thread's cumulative total captured BEFORE this turn.
   * For a new empty thread use emptyTokenUsage(). A reverted/forked thread must use
   * its current baseline, even when lower than a previous turn's cumulative counter.
   */
  beginTurn(threadId: string, turnId: string, options: { baseline: TokenUsageBreakdown; model?: string; at?: Date }): Promise<boolean> {
    const baseline = copyTokens(options.baseline);
    const at = iso(options.at ?? new Date());
    if (!threadId || !turnId) return Promise.reject(new Error('Usage requires a thread and turn identifier.'));
    return this.mutate(state => {
      if (state.turns.some(turn => turn.threadId === threadId && turn.turnId === turnId)) return false;
      state.turns.push({ threadId, turnId, startedAt: at, model: options.model || null, baseline, highWater: { ...baseline }, samples: [] });
      return true;
    });
  }

  /** Only live events for registered turns are charged; history/replayed totals are never inferred. */
  record(event: ThreadTokenUsageUpdatedNotification, options: { source: 'live' | 'history'; model?: string; at?: Date }): Promise<boolean> {
    if (options.source === 'history') return Promise.resolve(false);
    const current = copyTokens(event.tokenUsage.total);
    const at = iso(options.at ?? new Date());
    return this.mutate(state => {
      const turn = state.turns.find(turn => turn.threadId === event.threadId && turn.turnId === event.turnId);
      if (!turn) throw new Error('Call beginTurn with the pre-turn cumulative baseline before recording live usage.');
      if (current.totalTokens <= turn.highWater.totalTokens) return false;
      const tokens = emptyTokenUsage();
      for (const key of FIELDS) tokens[key] = Math.max(0, current[key] - turn.highWater[key]);
      // A model call's cached/reasoning counts are subsets, never additional tokens.
      turn.samples.push({ at, model: options.model || turn.model, tokens });
      for (const key of FIELDS) turn.highWater[key] = Math.max(turn.highWater[key], current[key]);
      return true;
    });
  }

  summary(query: UsageQuery = {}): UsageSummary { return summarizeUsage(this.state, query); }
  /**
   * 0.6.0 (P8): a chat's recorded tokens (the same number as summary({threadId}).all.totalTokens).
   * The whole history is read once per usage change, not on every chat update.
   */
  threadTokens(threadId: string, now = new Date()): number {
    const time = +now; const cache = this.totals;
    if (cache?.state !== this.state || time >= cache.nextFuture) {
      const byThread = new Map<string, number>(); let nextFuture = Infinity;
      for (const turn of this.state.turns) for (const sample of turn.samples) {
        const at = Date.parse(sample.at);
        if (at > time) { nextFuture = Math.min(nextFuture, at); continue; }
        byThread.set(turn.threadId, (byThread.get(turn.threadId) ?? 0) + sample.tokens.totalTokens);
      }
      this.totals = { state: this.state, byThread, nextFuture };
    }
    return this.totals!.byThread.get(threadId) ?? 0;
  }
  private totals?: { state: UsageState; byThread: Map<string, number>; nextFuture: number };
  warning(limit: UsageWarningLimit | null = null, query: UsageQuery = {}): UsageWarning | null {
    if (!limit || (limit.period !== 'day' && limit.period !== 'week') || !Number.isSafeInteger(limit.tokens) || limit.tokens <= 0) return null;
    const summary = this.summary(query);
    const tokens = (limit.period === 'day' ? summary.today : summary.week).totalTokens;
    return tokens >= limit.tokens ? { period: limit.period, tokens, limit: limit.tokens } : null;
  }

  private mutate(change: (state: UsageState) => boolean): Promise<boolean> {
    const write = this.pending.then(async () => {
      const next = structuredClone(this.state);
      if (!change(next)) return false;
      await this.storage.update(USAGE_STORAGE_KEY, next);
      this.state = next;
      return true;
    });
    this.pending = write.catch(() => undefined);
    return write;
  }
}

function boundary(now: Date, zone: UsageZone): { today: number; week: number; month: number } {
  iso(now);
  const today = new Date(now);
  if (zone === 'utc') today.setUTCHours(0, 0, 0, 0); else today.setHours(0, 0, 0, 0);
  const week = new Date(today); const month = new Date(today);
  if (zone === 'utc') {
    week.setUTCDate(week.getUTCDate() - (week.getUTCDay() + 6) % 7);
    month.setUTCDate(1);
  } else {
    week.setDate(week.getDate() - (week.getDay() + 6) % 7);
    month.setDate(1);
  }
  return { today: +today, week: +week, month: +month };
}
function emptyTotals(): UsageTotals { return { ...emptyTokenUsage(), estimatedCost: 0, pricedTokens: 0, unpricedTokens: 0 }; }
function price(sample: UsageSample, rates: CostRates): number | null {
  const rate = sample.model ? Object.prototype.hasOwnProperty.call(rates, sample.model) ? rates[sample.model] : undefined : undefined;
  if (!rate) return null;
  const tokens = sample.tokens;
  const regular = tokens.inputTokens - tokens.cachedInputTokens - tokens.cacheWriteInputTokens;
  if (regular < 0 || tokens.reasoningOutputTokens > tokens.outputTokens || tokens.inputTokens + tokens.outputTokens !== tokens.totalTokens) return null;
  const groups: [number, number | undefined][] = [[regular, rate.input], [tokens.cachedInputTokens, rate.cachedInput], [tokens.cacheWriteInputTokens, rate.cacheWriteInput], [tokens.outputTokens, rate.output]];
  let cost = 0;
  for (const [count, amount] of groups) {
    if (!count) continue;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
    cost += count * amount / 1_000_000;
  }
  return Number.isFinite(cost) ? cost : null;
}
function add(totals: UsageTotals, sample: UsageSample, rates: CostRates): void {
  for (const key of FIELDS) totals[key] += sample.tokens[key];
  const cost = price(sample, rates);
  if (cost === null) { totals.unpricedTokens += sample.tokens.totalTokens; totals.estimatedCost = null; }
  else { totals.pricedTokens += sample.tokens.totalTokens; if (totals.estimatedCost !== null) totals.estimatedCost += cost; }
}
export function summarizeUsage(state: UsageState, query: UsageQuery = {}): UsageSummary {
  const now = query.now ?? new Date(); const starts = boundary(now, query.zone ?? 'utc');
  const summary: UsageSummary = { today: emptyTotals(), week: emptyTotals(), month: emptyTotals(), all: emptyTotals() };
  for (const turn of state.turns) {
    if (query.threadId !== undefined && turn.threadId !== query.threadId) continue;
    for (const sample of turn.samples) {
      const at = Date.parse(sample.at);
      if (at > +now) continue;
      add(summary.all, sample, query.rates ?? {});
      for (const period of ['today', 'week', 'month'] as const) if (at >= starts[period]) add(summary[period], sample, query.rates ?? {});
    }
  }
  return summary;
}
