/** 0.7.5: "Import from Claude" reads the MCP servers of Claude Code and Claude Desktop and converts them to Codex settings.
 *  Only the mcpServers parts of these files are read; nothing else in them is used, copied or logged. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

type Table = Record<string, unknown>;
export interface ClaudeMcpServer {
  /** The name in Xedoc (Codex allows letters, digits, _ and -). */
  name: string;
  /** Where it was found, for example "Claude Code · this folder". */
  source: string;
  /** One line for the list: the command or the web address. */
  summary: string;
  /** The Codex settings, or why the server cannot be used by Codex. */
  table?: Table;
  skip?: string;
}

const object = (value: unknown): Table => value && typeof value === 'object' && !Array.isArray(value) ? value as Table : {};
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const stringMap = (value: unknown): Record<string, string> => Object.fromEntries(Object.entries(object(value)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));

export function codexServerName(name: string): string {
  return name.trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'server';
}

/** One server entry of Claude Code or Claude Desktop in Codex form. ${VAR} values become pass-through environment variables where Codex supports it. */
export function claudeToCodex(entry: unknown): { table?: Table; skip?: string; summary: string } {
  const server = object(entry); const type = typeof server.type === 'string' ? server.type.toLowerCase() : '';
  const url = typeof server.url === 'string' ? server.url.trim() : '';
  if (type === 'sse') return { skip: 'SSE servers are not supported by Codex', summary: url || 'SSE server' };
  if (typeof server.command === 'string' && server.command.trim() && type !== 'http') {
    const table: Table = { command: server.command.trim() };
    const args = strings(server.args); if (args.length) table.args = args;
    const env: Record<string, string> = {}, passThrough: string[] = [];
    for (const [key, value] of Object.entries(stringMap(server.env))) {
      if (value === `\${${key}}`) passThrough.push(key); else env[key] = value;
    }
    if (Object.keys(env).length) table.env = env;
    if (passThrough.length) table.env_vars = passThrough;
    return { table, summary: [table.command, ...args].join(' ') };
  }
  if (url && /^https?:\/\//i.test(url)) {
    const table: Table = { url };
    const headers: Record<string, string> = {}, fromEnv: Record<string, string> = {};
    for (const [header, value] of Object.entries(stringMap(server.headers))) {
      const bearer = /^Bearer \$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value), whole = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value);
      if (header.toLowerCase() === 'authorization' && bearer) table.bearer_token_env_var = bearer[1];
      else if (whole) fromEnv[header] = whole[1]!;
      else headers[header] = value;
    }
    if (Object.keys(headers).length) table.http_headers = headers;
    if (Object.keys(fromEnv).length) table.env_http_headers = fromEnv;
    return { table, summary: url };
  }
  return { skip: 'No command or web address', summary: 'unknown server' };
}

/** Claude Desktop keeps its settings in a different place on each system. */
export function claudeDesktopConfig(home: string, platform: NodeJS.Platform = process.platform, appData = process.env.APPDATA): string {
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  if (platform === 'win32') return join(appData || join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
  return join(home, '.config', 'Claude', 'claude_desktop_config.json');
}

async function readJson(path: string): Promise<Table | undefined> {
  let text: string;
  try { text = await readFile(path, 'utf8'); } catch { return undefined; }
  try { return object(JSON.parse(text)); } catch { throw new Error(`Cannot read ${path}: it is not valid JSON.`); }
}

/** All servers found, the most specific first (this folder, the project file, the user, Claude Desktop); a name is listed once. */
export async function claudeMcpServers(home: string, folders: readonly string[], platform: NodeJS.Platform = process.platform): Promise<ClaudeMcpServer[]> {
  const found: ClaudeMcpServer[] = []; const names = new Set<string>();
  const add = (servers: unknown, source: string): void => {
    for (const [original, entry] of Object.entries(object(servers))) {
      const name = codexServerName(original); if (names.has(name)) continue; names.add(name);
      found.push({ name, source, ...claudeToCodex(entry) });
    }
  };
  const user = await readJson(join(home, '.claude.json'));
  for (const folder of folders) add(object(object(user?.projects)[folder]).mcpServers, 'Claude Code · this folder');
  for (const folder of folders) add((await readJson(join(folder, '.mcp.json')))?.mcpServers, 'Claude Code · .mcp.json');
  add(user?.mcpServers, 'Claude Code');
  add((await readJson(claudeDesktopConfig(home, platform)))?.mcpServers, 'Claude Desktop');
  return found;
}
