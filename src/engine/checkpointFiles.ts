import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, readdir, readlink, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface FileImage {
  kind: 'file' | 'symlink';
  hash: string;
  mode: number;
  /** Native Git blob id, absent for the copy backend. */
  blob?: string;
}
export type FileInventory = Record<string, FileImage>;
export const digest = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

export function relativeFile(value: string): string {
  if (!value || value.includes('\0') || path.isAbsolute(value) || path.win32.isAbsolute(value) || value.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')) {
    throw new Error('Checkpoint path must be relative and cannot enter Git metadata.');
  }
  // Manifest paths always use '/', including on a Windows workspace host.
  if (path.sep === '\\' && value.includes('\\')) throw new Error('Checkpoint paths must use forward slashes.');
  return value;
}

export async function readImage(root: string, relative: string): Promise<{ image: FileImage; bytes: Buffer } | undefined> {
  const file = path.join(root, relativeFile(relative));
  // Never read through a symlink in an ancestor, including a directory replaced since the checkpoint.
  for (const part of parents(relative)) {
    try { if (!(await lstat(path.join(root, part))).isDirectory()) return undefined; }
    catch (error) { if (isMissing(error)) return undefined; throw error; }
  }
  try {
    const stat = await lstat(file);
    if (!stat.isFile() && !stat.isSymbolicLink()) {
      if (stat.isDirectory()) return undefined;
      throw new Error(`Cannot checkpoint special file: ${relative}`);
    }
    const kind = stat.isSymbolicLink() ? 'symlink' : 'file';
    const bytes = kind === 'symlink' ? Buffer.from(await readlink(file)) : await readFile(file);
    return { bytes, image: { kind, hash: digest(bytes), mode: kind === 'symlink' ? 0o777 : stat.mode & 0o777 } };
  } catch (error) { if (isMissing(error)) return undefined; throw error; }
}

export const isMissing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '');
export const sameImage = (a?: FileImage, b?: FileImage): boolean => a?.kind === b?.kind && a?.hash === b?.hash && a?.mode === b?.mode;
export function parents(relative: string): string[] {
  const parts = relative.split('/');
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'));
}

/**
 * File snapshots are a convenience for "Edit and rewind". They must never make a chat slow or fail,
 * so they stop early for big folders (e.g. a very large source tree) instead of reading everything.
 */
export const SNAPSHOT_LIMITS = { files: 20_000, fileBytes: 50 * 1024 * 1024, totalBytes: 200 * 1024 * 1024 };
/** Version-control and dependency folders are never part of a snapshot. */
export const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(['.git', '.repo', '.svn', '.hg', 'node_modules']);
export const isSkippedPath = (relative: string): boolean => relative.split('/').some(part => SKIPPED_FOLDERS.has(part.toLowerCase()));
export class SnapshotTooLargeError extends Error {
  constructor(readonly reason: string) { super(`File snapshots are off for this folder: ${reason}.`); this.name = 'SnapshotTooLargeError'; }
}
const megabytes = (bytes: number): string => `${Math.round(bytes / (1024 * 1024))} MB`;

export async function walkFiles(root: string, excludedRoot: string, maxFiles = SNAPSHOT_LIMITS.files): Promise<string[]> {
  const result: string[] = [];
  async function walk(folder: string, prefix: string): Promise<void> {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (SKIPPED_FOLDERS.has(entry.name.toLowerCase())) continue;
      const full = path.join(folder, entry.name);
      if (full === excludedRoot) continue;
      const relative = prefix + entry.name;
      relativeFile(relative);
      if (entry.isDirectory()) await walk(full, `${relative}/`);
      else {
        result.push(relative);
        // Stop at once: a huge tree must not be walked to the end.
        if (result.length > maxFiles) throw new SnapshotTooLargeError(`more than ${maxFiles.toLocaleString('en-US')} files`);
      }
    }
  }
  await walk(root, '');
  return result.sort();
}

/** Checks sizes with lstat only (no file is read) before a snapshot reads anything. */
export async function checkSnapshotSize(root: string, names: readonly string[], limits = SNAPSHOT_LIMITS): Promise<void> {
  if (names.length > limits.files) throw new SnapshotTooLargeError(`more than ${limits.files.toLocaleString('en-US')} files`);
  let total = 0;
  for (const relative of names) {
    let stat;
    try { stat = await lstat(path.join(root, relative)); } catch (error) { if (isMissing(error)) continue; throw error; }
    if (!stat.isFile()) continue;
    if (stat.size > limits.fileBytes) throw new SnapshotTooLargeError(`${relative} is larger than ${megabytes(limits.fileBytes)}`);
    total += stat.size;
    if (total > limits.totalBytes) throw new SnapshotTooLargeError(`more than ${megabytes(limits.totalBytes)} of files`);
  }
}

export async function privateDirectory(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (!(await lstat(folder)).isDirectory()) throw new Error('Checkpoint storage must be a directory, not a symbolic link.');
  await chmod(folder, 0o700);
}
export async function atomicJson(file: string, value: unknown): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
}
