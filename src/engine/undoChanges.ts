import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Turn } from '../protocol/v2/Turn';
import type { FileUpdateChange } from '../protocol/v2/FileUpdateChange';

/**
 * "Edit and undo changes" (0.5.4): undo the file changes Codex itself reported, without any copy of the folder.
 * Codex 0.173.0 reports every apply_patch change in the chat history (verified with the real app-server):
 *   add    -> diff = full new content            undo: delete the file if it is still exactly that content
 *   delete -> diff = full old content            undo: create the file again
 *   update -> diff = unified hunks ("@@ -a,b +c,d @@")  undo: put the old lines back where the new lines still are
 *   update + move_path -> hunks + "\n\nMoved to: <path>"  undo: same, at the old name, and remove the new name
 * Changes made by shell commands (builds, sed, scripts) are not reported by Codex, so they are not undone.
 */
export type UndoAction = 'undo' | 'delete' | 'restore' | 'moveBack';
export interface UndoEntry { key: number; path: string; from?: string; action: UndoAction; count: number; ok: boolean; reason?: string }
export interface UndoPlan { entries: UndoEntry[]; fingerprint: string; finals: Map<string, string | null>; groups: Map<number, string[]> }
export class StaleUndoError extends Error { constructor() { super('Files changed since the list was shown. Check the new list and confirm again.'); this.name = 'StaleUndoError'; } }

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

interface Hunk { oldStart: number; newStart: number; oldLines: string[]; newLines: string[] }
interface ParsedDiff { hunks: Hunk[]; oldNoEol: boolean; newNoEol: boolean }

export function parseHunks(diff: string): ParsedDiff | undefined {
  const lines = diff.split('\n'); if (lines.at(-1) === '') lines.pop();
  const hunks: Hunk[] = []; let current: Hunk | undefined; let last: ' ' | '-' | '+' | undefined; let oldNoEol = false, newNoEol = false;
  for (const line of lines) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) { current = { oldStart: Number(header[1]), newStart: Number(header[3]), oldLines: [], newLines: [] }; hunks.push(current); last = undefined; continue; }
    if (!current) { if (line.startsWith('---') || line.startsWith('+++')) continue; return undefined; }
    const kind = line[0];
    if (kind === ' ' || line === '') { current.oldLines.push(line.slice(1)); current.newLines.push(line.slice(1)); last = ' '; }
    else if (kind === '-') { current.oldLines.push(line.slice(1)); last = '-'; }
    else if (kind === '+') { current.newLines.push(line.slice(1)); last = '+'; }
    else if (kind === '\\') { if (last === '-' || last === ' ') oldNoEol = true; if (last === '+' || last === ' ') newNoEol = true; }
    else return undefined;
  }
  return hunks.length ? { hunks, oldNoEol, newNoEol } : undefined;
}

const sameBlock = (lines: string[], at: number, block: string[]): boolean => at >= 0 && at + block.length <= lines.length && block.every((line, index) => lines[at + index] === line);

/** Turns the NEW text back into the OLD text. undefined when the new lines are no longer where Codex left them. */
export function reverseHunks(content: string, diff: string): string | undefined {
  const parsed = parseHunks(diff); if (!parsed) return undefined;
  const eol = content.endsWith('\n'); const lines = content.split('\n'); if (eol) lines.pop();
  if (content === '') lines.length = 0;
  // Bottom to top keeps the earlier positions valid.
  for (const hunk of [...parsed.hunks].reverse()) {
    const expected = Math.max(0, hunk.newLines.length ? hunk.newStart - 1 : hunk.newStart);
    let at = sameBlock(lines, expected, hunk.newLines) ? expected : -1;
    if (at < 0 && hunk.newLines.length) {
      // The file moved a little (other edits above): accept only one exact match.
      const matches: number[] = []; for (let index = 0; index <= lines.length - hunk.newLines.length && matches.length < 2; index++) if (sameBlock(lines, index, hunk.newLines)) matches.push(index);
      if (matches.length === 1) at = matches[0]!;
    }
    if (at < 0) return undefined;
    lines.splice(at, hunk.newLines.length, ...hunk.oldLines);
  }
  const endsWithNewline = parsed.oldNoEol ? false : parsed.newNoEol ? true : eol;
  return lines.length ? lines.join('\n') + (endsWithNewline ? '\n' : '') : '';
}

function insideFolder(root: string, file: string): boolean { const relative = path.relative(root, file); return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative); }

async function readCurrent(file: string): Promise<{ content: string | null; error?: string }> {
  try {
    const stat = await lstat(file);
    if (stat.isSymbolicLink()) return { content: null, error: 'it is a symbolic link' };
    if (!stat.isFile()) return { content: null, error: 'it is not a normal file' };
    if (stat.size > MAX_FILE_BYTES) return { content: null, error: 'it is larger than 20 MB' };
    return { content: await readFile(file, 'utf8') };
  } catch (error) { if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return { content: null }; throw error; }
}

/** The completed Codex file changes of this turn and every later turn, in order. */
export function changesFrom(turns: readonly Turn[], turnId: string): FileUpdateChange[] {
  const start = turns.findIndex(turn => turn.id === turnId); if (start < 0) return [];
  return turns.slice(start).flatMap(turn => turn.items.flatMap(item => item.type === 'fileChange' && item.status === 'completed' ? item.changes : []));
}

/** Plans the undo on a virtual copy (nothing is written). Every file is all-or-nothing; a move is one unit. */
export async function planUndo(changes: readonly FileUpdateChange[], root: string): Promise<UndoPlan> {
  const disk = new Map<string, string | null>(), virtual = new Map<string, string | null>(), problems = new Map<string, string>();
  const parent = new Map<string, string>(); const find = (file: string): string => { let item = file; while (parent.get(item) && parent.get(item) !== item) item = parent.get(item)!; return item; };
  const union = (a: string, b: string): void => { const x = find(a), y = find(b); if (x !== y) parent.set(y, x); };
  const counts = new Map<string, number>(); const moves = new Map<string, string>(); const order: string[] = [];
  const get = async (file: string): Promise<string | null> => {
    if (!virtual.has(file)) { const current = await readCurrent(file); disk.set(file, current.content); virtual.set(file, current.content); if (current.error) problems.set(file, `Cannot undo: ${current.error}.`); }
    return virtual.get(file)!;
  };
  const touch = (file: string): void => { if (!parent.has(file)) { parent.set(file, file); order.push(file); } counts.set(file, (counts.get(file) ?? 0) + 1); };
  for (const change of [...changes].reverse()) {
    const file = path.resolve(root, change.path);
    touch(file);
    if (!insideFolder(root, file)) { problems.set(file, 'Cannot undo: the file is outside this chat folder.'); continue; }
    const kind = change.kind;
    if (kind.type === 'add') {
      const current = await get(file);
      if (current === change.diff) virtual.set(file, null);
      else if (current !== null) problems.set(file, 'Cannot undo: the file was changed after Codex created it.');
    } else if (kind.type === 'delete') {
      const current = await get(file);
      if (current === null) virtual.set(file, change.diff);
      else if (current !== change.diff) problems.set(file, 'Cannot undo: a different file now has this name.');
    } else if (kind.move_path) {
      const target = path.resolve(root, kind.move_path); touch(target); union(file, target); moves.set(file, target);
      if (!insideFolder(root, target)) { problems.set(target, 'Cannot undo: the file is outside this chat folder.'); continue; }
      const moved = await get(target); const original = await get(file);
      const suffix = `\n\nMoved to: ${kind.move_path}`; const diff = change.diff.endsWith(suffix) ? change.diff.slice(0, -suffix.length) : change.diff;
      if (moved === null) { problems.set(target, 'Cannot undo: the moved file is missing.'); continue; }
      if (original !== null) { problems.set(file, 'Cannot undo: a file with the old name exists again.'); continue; }
      const before = diff.trim() ? reverseHunks(moved, diff) : moved;
      if (before === undefined) { problems.set(target, 'Cannot undo: the lines Codex changed were changed again later.'); continue; }
      virtual.set(file, before); virtual.set(target, null);
    } else {
      const current = await get(file);
      if (current === null) { problems.set(file, 'Cannot undo: the file is missing now.'); continue; }
      const before = reverseHunks(current, change.diff);
      if (before === undefined) { problems.set(file, 'Cannot undo: the lines Codex changed were changed again later.'); continue; }
      virtual.set(file, before);
    }
  }
  // One entry per unit (a moved file and its new name are one unit).
  const units = new Map<string, string[]>(); for (const file of order) { const rootFile = find(file); units.set(rootFile, [...(units.get(rootFile) ?? []), file]); }
  const entries: UndoEntry[] = []; const groups = new Map<number, string[]>(); const finals = new Map<string, string | null>();
  for (const files of units.values()) {
    const changed = files.filter(file => virtual.get(file) !== disk.get(file));
    const reason = files.map(file => problems.get(file)).find(Boolean);
    if (!changed.length && !reason) continue; // e.g. Codex created and later deleted the same file: nothing to do
    const key = entries.length; const source = files.find(file => moves.has(file));
    const display = (file: string): string => path.relative(root, file).split(path.sep).join('/');
    const main = source ?? files[0]!; const count = Math.max(...files.map(file => counts.get(file) ?? 0));
    const action: UndoAction = source ? 'moveBack' : disk.get(main) === null && virtual.get(main) !== null ? 'restore' : disk.get(main) !== null && virtual.get(main) === null ? 'delete' : 'undo';
    entries.push({ key, path: display(main), ...(source ? { from: display(moves.get(source)!) } : {}), action, count, ok: !reason, ...(reason ? { reason } : {}) });
    groups.set(key, files); for (const file of files) finals.set(file, virtual.get(file) ?? null);
  }
  const fingerprint = sha(JSON.stringify([...disk.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([file, content]) => [file, content === null ? null : sha(content)])));
  return { entries, fingerprint, finals, groups };
}

async function writeAtomic(file: string, content: string): Promise<void> {
  let mode: number | undefined; try { mode = (await lstat(file)).mode & 0o777; } catch { /* new file */ }
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.xedoc-${randomUUID()}.tmp`);
  try { await writeFile(temporary, content, { flag: 'wx', mode: mode ?? 0o644 }); if (mode !== undefined) await chmod(temporary, mode); await rename(temporary, file); }
  finally { await rm(temporary, { force: true }); }
}

/** Applies a fresh plan. Refuses if the files changed since the shown plan. Unticked keys are left as they are. */
export async function applyUndo(changes: readonly FileUpdateChange[], root: string, shown: UndoPlan, skipKeys: ReadonlySet<number>): Promise<{ undone: number; skipped: number }> {
  const plan = await planUndo(changes, root);
  if (plan.fingerprint !== shown.fingerprint) throw new StaleUndoError();
  let undone = 0, skipped = 0;
  for (const entry of plan.entries) {
    if (!entry.ok || skipKeys.has(entry.key)) { skipped++; continue; }
    const files = plan.groups.get(entry.key) ?? [];
    // Write restored content first, remove files last: a move back never loses the text.
    for (const file of files) { const final = plan.finals.get(file); if (typeof final === 'string') await writeAtomic(file, final); }
    for (const file of files) { if (plan.finals.get(file) === null) await rm(file, { force: true }); }
    undone++;
  }
  return { undone, skipped };
}
