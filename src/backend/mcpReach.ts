import { lookup } from 'node:dns/promises';
import { connect } from 'node:net';

/**
 * 0.7.1: can the service behind an MCP server be reached? An MCP program on this PC can start and list its tools
 * while the service it talks to (for example a company server behind a VPN) cannot be reached. Xedoc checks the web
 * addresses in the server's settings: a name lookup and a plain connection, without login and without sending data.
 */
export interface McpAddress { host: string; port: number; proxied: boolean }
export interface McpReach { ok: boolean; hosts: string[] }
type Checker = (address: McpAddress) => Promise<boolean>;

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>,;]+/gi;
const PROXY_KEYS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'];

function strings(value: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(item => strings(item, depth + 1));
  if (value && typeof value === 'object') return Object.values(value).flatMap(item => strings(item, depth + 1));
  return [];
}
function noProxy(host: string, list: string): boolean {
  return list.split(',').map(item => item.trim().toLowerCase()).filter(Boolean).some(item => item === '*' || host === item.replace(/^\./, '') || host.endsWith(item.startsWith('.') ? item : '.' + item));
}

/** The web addresses in one MCP server's settings (its url, command arguments and environment values). */
export function mcpAddresses(server: unknown, environment: NodeJS.ProcessEnv = process.env): McpAddress[] {
  const config = (server && typeof server === 'object' ? server : {}) as Record<string, unknown>;
  const env = (config.env && typeof config.env === 'object' ? config.env : {}) as Record<string, unknown>;
  const proxyEnv = (key: string): string | undefined => { const own = env[key]; return typeof own === 'string' ? own : environment[key]; };
  const proxy = PROXY_KEYS.some(key => !!proxyEnv(key)?.trim());
  const exceptions = String(proxyEnv('NO_PROXY') ?? proxyEnv('no_proxy') ?? '');
  const values = strings([config.url, config.args, Object.entries(env).filter(([key]) => !PROXY_KEYS.includes(key) && !/^no_proxy$/i.test(key)).map(([, value]) => value)]);
  const seen = new Map<string, McpAddress>();
  for (const value of values) for (const match of value.matchAll(URL_PATTERN)) {
    let url: URL; try { url = new URL(match[0]); } catch { continue; }
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase(); if (!host) continue;
    const port = Number(url.port || (url.protocol === 'http:' ? 80 : 443));
    seen.set(`${host}:${port}`, { host, port, proxied: proxy && !noProxy(host, exceptions) });
  }
  return [...seen.values()];
}

/** Name lookup, then a plain TCP connection (only the lookup when a proxy is set: the proxy makes the real connection). */
export const defaultChecker: Checker = async ({ host, port, proxied }) => {
  const timeout = <T>(work: Promise<T>): Promise<T> => Promise.race([work, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000))]);
  try { await timeout(lookup(host)); } catch { return false; }
  if (proxied) return true;
  return new Promise<boolean>(resolve => {
    const socket = connect({ host, port }); const done = (ok: boolean): void => { socket.removeAllListeners(); socket.destroy(); resolve(ok); };
    socket.setTimeout(3000, () => done(false)); socket.once('connect', () => done(true)); socket.once('error', () => done(false));
  });
};

/** Checks addresses with a short cache, so window focus and redraws never repeat the network work. */
export class McpReachability {
  private cache = new Map<string, { ok: boolean; at: number }>();
  constructor(private readonly check: Checker = defaultChecker, private readonly maxAgeMs = 60_000) {}
  async reach(addresses: McpAddress[], force = false): Promise<McpReach | undefined> {
    if (!addresses.length) return undefined;
    const now = Date.now();
    const results = await Promise.all(addresses.map(async address => {
      const key = `${address.host}:${address.port}:${address.proxied}`; const cached = this.cache.get(key);
      if (!force && cached && now - cached.at < this.maxAgeMs) return { address, ok: cached.ok };
      const ok = await this.check(address).catch(() => false); this.cache.set(key, { ok, at: Date.now() }); return { address, ok };
    }));
    const failed = results.filter(result => !result.ok).map(result => result.address.host);
    return { ok: !failed.length, hosts: [...new Set(failed)] };
  }
}
