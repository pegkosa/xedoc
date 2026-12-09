import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { parse, stringify } from 'smol-toml';

type Table = Record<string, unknown>;
export const PRIVACY_OVERRIDES = ['analytics.enabled=false', 'feedback.enabled=false', 'otel.exporter="none"', 'otel.trace_exporter="none"', 'otel.metrics_exporter="none"'];
export function xedocHome(configured = '', userHome = homedir()): string {
  const path = configured === '~' ? userHome : configured.startsWith('~/') || configured.startsWith('~\\') ? join(userHome, configured.slice(2)) : configured || join(userHome, '.xedoc');
  if (!isAbsolute(path)) throw new Error('Xedoc home must be an absolute path. Set xedoc.home to a folder on this host.');
  return path;
}
function table(value: unknown): Table { return value && typeof value === 'object' && !Array.isArray(value) ? value as Table : {}; }
function config(text: string): Table {
  try { return parse(text); } catch { throw new Error('Cannot read config.toml: invalid TOML. Fix it in Edit MCP settings and try again.'); }
}
async function readConfig(path: string): Promise<string> {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
}
async function saveConfig(path: string, previous: string, next: string): Promise<void> {
  if (await readConfig(path) !== previous) throw new Error('config.toml changed while it was being edited. Try again.');
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`;
  await writeFile(temporary, next, { mode: 0o600, flag: 'wx' });
  await rename(temporary, path);
  if (process.platform !== 'win32') await chmod(path, 0o600);
}
/** A separate Codex profile; no auth or history is read from the official tools. */
async function createHome(home: string): Promise<void> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') await chmod(home, 0o700);
}
export async function editableConfig(home: string): Promise<string> {
  await createHome(home); const path = join(home, 'config.toml');
  try { await writeFile(path, '# Configure MCP servers under [mcp_servers.<name>]\n', { mode: 0o600, flag: 'wx' }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  return path;
}
export async function prepareHome(home: string): Promise<void> {
  await createHome(home);
  const path = join(home, 'config.toml'); const previous = await readConfig(path); const data = config(previous);
  const desired = { ...data, analytics: { ...table(data.analytics), enabled: false }, feedback: { ...table(data.feedback), enabled: false }, otel: { ...table(data.otel), exporter: 'none', trace_exporter: 'none', metrics_exporter: 'none' } };
  if (JSON.stringify(desired) !== JSON.stringify(data)) await saveConfig(path, previous, stringify(desired));
  else if (process.platform !== 'win32') await chmod(path, 0o600);
}
export async function importCandidates(source: string, destination: string): Promise<{ name: string; exists: boolean }[]> {
  const data = config(await readConfig(join(source, 'config.toml'))); const current = config(await readConfig(join(destination, 'config.toml')));
  const existing = table(current.mcp_servers);
  return Object.keys(table(data.mcp_servers)).map(name => ({ name, exists: Object.hasOwn(existing, name) }));
}
export async function importMcp(source: string, destination: string, names: string[]): Promise<number> {
  const imported = table(config(await readConfig(join(source, 'config.toml'))).mcp_servers);
  const selected: Table = Object.create(null) as Table;
  for (const name of names) if (Object.hasOwn(imported, name)) selected[name] = imported[name];
  return appendMcpServers(destination, selected);
}
/** Names of the MCP servers already in Xedoc's config.toml. */
export async function configuredMcpNames(destination: string): Promise<Set<string>> {
  return new Set(Object.keys(table(config(await readConfig(join(destination, 'config.toml'))).mcp_servers)));
}
/** Appends new [mcp_servers.<name>] tables to Xedoc's config.toml. Existing servers and all other settings stay as they are;
 *  a name that already exists is skipped. Returns how many servers were added. */
export async function appendMcpServers(destination: string, servers: Table): Promise<number> {
  await createHome(destination);
  const path = join(destination, 'config.toml'); const previous = await readConfig(path); const existing = table(config(previous).mcp_servers);
  const selected: Table = Object.create(null) as Table;
  for (const [name, value] of Object.entries(servers)) if (!Object.hasOwn(existing, name)) selected[name] = value;
  if (!Object.keys(selected).length) return 0;
  // Append only the new server tables; no account/auth/chat files or unrelated settings are ever copied.
  await saveConfig(path, previous, (previous.trimEnd() ? previous.trimEnd() + '\n\n' : '') + stringify({ mcp_servers: selected }));
  return Object.keys(selected).length;
}
