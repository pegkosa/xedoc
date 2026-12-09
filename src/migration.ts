import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Xedoc moved from the local publisher id to its Marketplace id. VS Code keeps saved data (pins, groups,
 * preferences, usage, drafts) per extension id, so the new id starts empty. The last build under the old id
 * exports its data to a private file in the Xedoc home; the new id imports it once.
 */
export const OLD_EXTENSION_ID = 'xedoc-local.xedoc';
export const NEW_EXTENSION_ID = 'pegkosa.xedoc';
const IMPORTED_KEY = 'xedoc.migratedFrom';

export interface Memento { keys(): readonly string[]; get<T>(key: string): T | undefined; update(key: string, value: unknown): Thenable<void> | Promise<void>; }
export interface MigrationContext { extensionId: string; globalState: Memento; workspaceState: Memento; workspaceKey?: string; }
interface Exported { format: 1; from: string; exportedAt: string; global: Record<string, unknown>; workspaces: Record<string, Record<string, unknown>>; }

export function migrationFile(home: string): string { return join(home, 'migration', `${OLD_EXTENSION_ID}.json`); }
function values(state: Memento): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of state.keys()) if (key !== IMPORTED_KEY) result[key] = state.get(key);
  return result;
}
function merged(previous: Exported | undefined, context: MigrationContext): Exported {
  const workspaces = { ...(previous?.from === OLD_EXTENSION_ID ? previous.workspaces : {}) };
  if (context.workspaceKey) workspaces[context.workspaceKey] = values(context.workspaceState);
  return { format: 1, from: OLD_EXTENSION_ID, exportedAt: new Date().toISOString(), global: values(context.globalState), workspaces };
}
function parse(text: string | undefined): Exported | undefined {
  if (!text) return undefined;
  try { const data = JSON.parse(text) as Exported; return data?.format === 1 && data.from === OLD_EXTENSION_ID && data.global && typeof data.global === 'object' ? data : undefined; } catch { return undefined; }
}

/** Old id only: write everything this build saved (all chats' global data plus this window's workspace data). */
export async function exportState(context: MigrationContext, home: string): Promise<boolean> {
  if (context.extensionId !== OLD_EXTENSION_ID) return false;
  const file = migrationFile(home); await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const previous = parse(await readFile(file, 'utf8').catch(() => undefined));
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(merged(previous, context)), { mode: 0o600 }); await rename(temporary, file);
  return true;
}
/** Same as exportState, for deactivate(), where VS Code does not wait for promises. */
export function exportStateSync(context: MigrationContext, home: string): boolean {
  if (context.extensionId !== OLD_EXTENSION_ID) return false;
  const file = migrationFile(home); mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  let previous: Exported | undefined; try { previous = parse(readFileSync(file, 'utf8')); } catch { previous = undefined; }
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(merged(previous, context)), { mode: 0o600 }); renameSync(temporary, file);
  return true;
}

/**
 * New id only, before anything reads saved data: copy the exported values that this id does not have yet.
 * Global data is imported once; each workspace's data once, when that workspace is opened. Nothing that the
 * new id already saved is overwritten.
 */
export async function importState(context: MigrationContext, home: string): Promise<{ global: number; workspace: number }> {
  const result = { global: 0, workspace: 0 };
  if (context.extensionId !== NEW_EXTENSION_ID) return result;
  const globalDone = context.globalState.get(IMPORTED_KEY) === OLD_EXTENSION_ID;
  const workspaceDone = !context.workspaceKey || context.workspaceState.get(IMPORTED_KEY) === OLD_EXTENSION_ID;
  if (globalDone && workspaceDone) return result;
  const data = parse(await readFile(migrationFile(home), 'utf8').catch(() => undefined));
  if (!data) return result;
  const copy = async (state: Memento, source: Record<string, unknown>): Promise<number> => {
    let count = 0; const present = new Set(state.keys());
    for (const [key, value] of Object.entries(source)) if (!present.has(key) && value !== undefined) { await state.update(key, value); count++; }
    await state.update(IMPORTED_KEY, OLD_EXTENSION_ID); return count;
  };
  if (!globalDone) result.global = await copy(context.globalState, data.global);
  if (!workspaceDone && context.workspaceKey && data.workspaces[context.workspaceKey]) result.workspace = await copy(context.workspaceState, data.workspaces[context.workspaceKey]!);
  return result;
}
