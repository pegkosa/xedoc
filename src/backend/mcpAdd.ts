/** 0.7.5: the "Add server" form on the MCP page. The form sends plain text; this checks it and builds the Codex settings. */
type Table = Record<string, unknown>;
export interface McpAddInput { name?: unknown; kind?: unknown; command?: unknown; env?: unknown; url?: unknown; token?: unknown; headers?: unknown }
export type McpAddResult = { ok: true; name: string; table: Table } | { ok: false; field: 'name' | 'command' | 'env' | 'url' | 'token' | 'headers'; error: string };

const text = (value: unknown): string => typeof value === 'string' ? value : '';
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Splits a command line like a shell: spaces separate words; "…" and '…' keep spaces; \ escapes the next character. */
export function splitCommandLine(line: string): string[] | undefined {
  const words: string[] = []; let word = '', quote: string | undefined, started = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (quote) { if (char === quote) quote = undefined; else if (char === '\\' && quote === '"' && index + 1 < line.length) word += line[++index]; else word += char; continue; }
    if (char === '"' || char === "'") { quote = char; started = true; continue; }
    if (char === '\\' && index + 1 < line.length) { word += line[++index]; started = true; continue; }
    if (/\s/.test(char)) { if (started) { words.push(word); word = ''; started = false; } continue; }
    word += char; started = true;
  }
  if (quote) return undefined;
  if (started) words.push(word);
  return words;
}

/** Lines such as NAME=value or Name: value; empty lines are skipped. Returns the number of a wrong line instead. */
function pairs(value: string, separator: '=' | ':', key: RegExp): Record<string, string> | number {
  const result: Record<string, string> = {}; const lines = value.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const at = line.indexOf(separator); const name = at > 0 ? line.slice(0, at).trim() : '';
    if (!key.test(name)) return index + 1;
    result[name] = line.slice(at + 1).trim();
  }
  return result;
}

export function mcpServerFromForm(input: McpAddInput, existing: ReadonlySet<string>): McpAddResult {
  const name = text(input.name).trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) return { ok: false, field: 'name', error: 'Use letters, digits, _ or - for the name (no spaces).' };
  if (existing.has(name)) return { ok: false, field: 'name', error: `A server named ${name} already exists.` };
  if (input.kind === 'http') {
    const url = text(input.url).trim(); let parsed: URL | undefined;
    try { parsed = new URL(url); } catch { parsed = undefined; }
    if (!parsed || !/^https?:$/.test(parsed.protocol)) return { ok: false, field: 'url', error: 'Enter a web address that starts with https:// or http://.' };
    const table: Table = { url };
    const token = text(input.token).trim();
    if (token && !ENV_NAME.test(token)) return { ok: false, field: 'token', error: 'Enter the name of an environment variable, for example DOCS_TOKEN.' };
    if (token) table.bearer_token_env_var = token;
    const headers = pairs(text(input.headers), ':', /^[A-Za-z0-9-]+$/);
    if (typeof headers === 'number') return { ok: false, field: 'headers', error: `Line ${headers}: write a header as Name: value.` };
    if (Object.keys(headers).length) table.http_headers = headers;
    return { ok: true, name, table };
  }
  const words = splitCommandLine(text(input.command).trim());
  if (!words) return { ok: false, field: 'command', error: 'A quote is not closed.' };
  if (!words.length) return { ok: false, field: 'command', error: 'Enter the command that starts the server.' };
  const table: Table = { command: words[0] };
  if (words.length > 1) table.args = words.slice(1);
  const env = pairs(text(input.env), '=', ENV_NAME);
  if (typeof env === 'number') return { ok: false, field: 'env', error: `Line ${env}: write a variable as NAME=value.` };
  if (Object.keys(env).length) table.env = env;
  return { ok: true, name, table };
}
