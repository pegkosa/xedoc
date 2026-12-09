import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicJson, checkSnapshotSize, digest, isMissing, isSkippedPath, parents, privateDirectory, readImage, relativeFile, sameImage, walkFiles, type FileImage, type FileInventory } from './checkpointFiles';

export const DEFAULT_CHECKPOINT_RETENTION_DAYS = 30;
interface GitCheckpoint { root: string; ref: string; commit: string }
export interface Checkpoint {
  version: 1;
  id: string;
  threadId: string;
  turnId: string;
  createdAt: string;
  workspaceRoot: string;
  files: FileInventory;
  git?: GitCheckpoint;
  /** Finish-of-turn hashes let the UI distinguish subsequent edits. No extra copies. */
  afterTurn?: FileInventory;
}
export interface CheckpointChange {
  path: string;
  change: 'added' | 'modified' | 'deleted' | 'typeChanged';
  /** null means finishTurn has not been called; warn that ownership is unknown. */
  changedAfterTurn: boolean | null;
}
export interface RestorePreview { checkpointId: string; fingerprint: string; files: CheckpointChange[] }
export class StaleCheckpointPreviewError extends Error {
  constructor() { super('Files changed since the rewind preview. Show a new preview and ask for confirmation again.'); }
}

/** Uses plumbing only: no checkout/reset/add/stash, no user's index or branch writes. */
async function git(cwd: string, args: string[], input?: Buffer | string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
    // Do not inherit another tool's alternate index/repository.
    for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete (env as NodeJS.ProcessEnv)[key];
    const child = spawn('git', ['-c', `core.hooksPath=${path.join(cwd, `.xedoc-no-hooks-${randomUUID()}`)}`, '-c', 'core.fsmonitor=false', ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout.on('data', data => out.push(Buffer.from(data)));
    child.stderr.on('data', data => err.push(Buffer.from(data)));
    child.on('error', reject);
    child.stdin.on('error', () => { /* Git's exit status describes a rejected input. */ });
    child.on('close', code => code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`git ${args[0]} failed: ${Buffer.concat(err).toString().trim()}`)));
    child.stdin.end(input);
  });
}

/** One store per working folder. Supply a private subfolder of globalStorageUri.fsPath. */
export class CheckpointStore {
  private queue: Promise<unknown> = Promise.resolve();
  private constructor(readonly workspaceRoot: string, readonly storageRoot: string, private readonly directory: string, private readonly gitRoot?: string) {}

  static async open(options: { workspaceRoot: string; storageRoot: string }): Promise<CheckpointStore> {
    const root = await realpath(options.workspaceRoot);
    await privateDirectory(path.resolve(options.storageRoot));
    const storageRoot = await realpath(options.storageRoot);
    if (root === storageRoot || root.startsWith(storageRoot + path.sep)) throw new Error('Checkpoint storage cannot contain the working folder.');
    const directory = path.join(storageRoot, digest(root));
    await privateDirectory(directory);
    await privateDirectory(path.join(directory, 'copies'));
    let gitRoot: string | undefined;
    try { gitRoot = (await git(root, ['rev-parse', '--show-toplevel'])).toString().replace(/\r?\n$/, ''); }
    catch (error) { if (!(error instanceof Error) || !error.message.includes('not a git repository')) throw error; }
    return new CheckpointStore(root, storageRoot, directory, gitRoot);
  }

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action);
    this.queue = result.catch(() => undefined);
    return result;
  }
  private manifestPath(id: string): string {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid checkpoint id.');
    return path.join(this.directory, `${id}.json`);
  }
  private ref(threadId: string, turnId: string): string { return `refs/xedoc/checkpoints/${digest(threadId)}/${digest(turnId)}`; }
  private async load(id: string): Promise<Checkpoint> {
    const saved = JSON.parse(await readFile(this.manifestPath(id), 'utf8')) as Checkpoint;
    if (saved.version !== 1 || saved.id !== id || saved.workspaceRoot !== this.workspaceRoot || typeof saved.threadId !== 'string' || !saved.threadId || typeof saved.turnId !== 'string' || !saved.turnId || typeof saved.createdAt !== 'string' || !Number.isFinite(Date.parse(saved.createdAt)) || !saved.files || typeof saved.files !== 'object' || Array.isArray(saved.files) || saved.afterTurn !== undefined && (!saved.afterTurn || typeof saved.afterTurn !== 'object' || Array.isArray(saved.afterTurn))) throw new Error('Invalid checkpoint manifest.');
    if (saved.git && (saved.git.root !== this.gitRoot || saved.git.ref !== this.ref(saved.threadId, saved.turnId) || !/^[a-f0-9]{40,64}$/.test(saved.git.commit))) throw new Error('Invalid checkpoint Git reference.');
    for (const inventory of [saved.files, saved.afterTurn ?? {}]) {
      for (const [file, image] of Object.entries(inventory)) {
        relativeFile(file);
        if (!image || !['file', 'symlink'].includes(image.kind) || !/^[a-f0-9]{64}$/.test(image.hash) || !Number.isInteger(image.mode) || image.mode < 0 || image.mode > 0o777 || image.blob !== undefined && !/^[a-f0-9]{40,64}$/.test(image.blob) || inventory === saved.files && saved.git && !image.blob) throw new Error('Invalid checkpoint file entry.');
      }
    }
    saved.files = Object.assign(Object.create(null) as FileInventory, saved.files);
    if (saved.afterTurn) saved.afterTurn = Object.assign(Object.create(null) as FileInventory, saved.afterTurn);
    return saved;
  }

  private async inventory(save: boolean, known: FileInventory = {}): Promise<FileInventory> {
    let names: string[];
    if (this.gitRoot) {
      const raw = await git(this.workspaceRoot, ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.']);
      if (!Buffer.from(raw.toString('utf8')).equals(raw)) throw new Error('Checkpoint filenames must be valid UTF-8.');
      names = raw.toString('utf8').split('\0').filter(name => name && !isSkippedPath(name));
    } else names = await walkFiles(this.workspaceRoot, this.storageRoot);
    const all = [...new Set([...names, ...Object.keys(known)])].sort();
    // Limits first, with lstat only: a too-large folder is refused before any file is read or copied.
    await checkSnapshotSize(this.workspaceRoot, all);
    const files: FileInventory = Object.create(null) as FileInventory;
    for (const relative of all) {
      relativeFile(relative);
      const absolute = path.join(this.workspaceRoot, relative);
      if (absolute === this.storageRoot || absolute.startsWith(this.storageRoot + path.sep)) continue;
      const captured = await readImage(this.workspaceRoot, relative);
      if (!captured) continue;
      const { bytes, image } = captured;
      if (save && this.gitRoot) image.blob = (await git(this.gitRoot, ['hash-object', '-w', '--stdin', '--no-filters'], bytes)).toString().trim();
      else if (save) {
        try { await writeFile(path.join(this.directory, 'copies', image.hash), bytes, { flag: 'wx', mode: 0o600 }); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      }
      files[relative] = image;
    }
    return files;
  }

  private async tree(files: FileInventory): Promise<string> {
    interface Tree { leaves: [string, FileImage][]; children: Map<string, Tree> }
    const root: Tree = { leaves: [], children: new Map() };
    for (const [relative, image] of Object.entries(files)) {
      const parts = relative.split('/'); const name = parts.pop()!;
      let current = root;
      for (const part of parts) {
        if (!current.children.has(part)) current.children.set(part, { leaves: [], children: new Map() });
        current = current.children.get(part)!;
      }
      current.leaves.push([name, image]);
    }
    const write = async (node: Tree): Promise<string> => {
      const entries: Buffer[] = [];
      for (const [name, child] of node.children) entries.push(Buffer.from(`040000 tree ${await write(child)}\t${name}\0`));
      for (const [name, image] of node.leaves) entries.push(Buffer.from(`${image.kind === 'symlink' ? '120000' : image.mode & 0o111 ? '100755' : '100644'} blob ${image.blob}\t${name}\0`));
      return (await git(this.gitRoot!, ['mktree', '-z'], Buffer.concat(entries))).toString().trim();
    };
    return write(root);
  }

  /** Await before turn/start, including queued turns. Repeated keys preserve the original image. */
  create(options: { threadId: string; turnId: string; now?: Date }): Promise<Checkpoint> {
    return this.serial(async () => {
      if (!options.threadId || !options.turnId) throw new Error('A thread and turn key are required.');
      const id = digest(`${options.threadId}\0${options.turnId}`);
      try { return await this.load(id); } catch (error) { if (!isMissing(error)) throw error; }
      const checkpoint: Checkpoint = { version: 1, id, threadId: options.threadId, turnId: options.turnId, createdAt: (options.now ?? new Date()).toISOString(), workspaceRoot: this.workspaceRoot, files: await this.inventory(true) };
      if (this.gitRoot) {
        const tree = await this.tree(checkpoint.files);
        const commit = (await git(this.gitRoot, ['-c', 'user.name=Xedoc', '-c', 'user.email=xedoc@localhost', '-c', 'commit.gpgSign=false', 'commit-tree', tree], 'Xedoc working-folder checkpoint\n')).toString().trim();
        const ref = this.ref(options.threadId, options.turnId);
        await git(this.gitRoot, ['update-ref', '--no-deref', ref, commit, '0'.repeat(commit.length)]);
        checkpoint.git = { root: this.gitRoot, ref, commit };
      }
      try { await atomicJson(this.manifestPath(id), checkpoint); }
      catch (error) { if (checkpoint.git) await git(checkpoint.git.root, ['update-ref', '--no-deref', '-d', checkpoint.git.ref, checkpoint.git.commit]); throw error; }
      return checkpoint;
    });
  }

  /** Use a generated key before turn/start, then bind its response's actual turn.id. */
  bindTurn(id: string, turnId: string): Promise<Checkpoint> {
    return this.serial(async () => {
      if (!turnId) throw new Error('A turn id is required.');
      const checkpoint = await this.load(id);
      if (checkpoint.turnId === turnId) return checkpoint;
      const previous = checkpoint.git;
      if (previous) {
        const ref = this.ref(checkpoint.threadId, turnId);
        await git(previous.root, ['update-ref', '--no-deref', ref, previous.commit, '0'.repeat(previous.commit.length)]);
        checkpoint.git = { ...previous, ref };
      }
      checkpoint.turnId = turnId;
      try { await atomicJson(this.manifestPath(id), checkpoint); }
      catch (error) {
        if (checkpoint.git && previous) await git(previous.root, ['update-ref', '--no-deref', '-d', checkpoint.git.ref, checkpoint.git.commit]);
        throw error;
      }
      if (previous) await git(previous.root, ['update-ref', '--no-deref', '-d', previous.ref, previous.commit]);
      return checkpoint;
    });
  }

  finishTurn(id: string): Promise<void> {
    return this.serial(async () => {
      const checkpoint = await this.load(id);
      if (checkpoint.afterTurn) return; // replay must not redefine the end of the turn
      checkpoint.afterTurn = await this.inventory(false, checkpoint.files);
      await atomicJson(this.manifestPath(id), checkpoint);
    });
  }

  list(threadId?: string): Promise<Checkpoint[]> {
    return this.serial(async () => {
      const result: Checkpoint[] = [];
      for (const name of await readdir(this.directory)) if (/^[a-f0-9]{64}\.json$/.test(name)) {
        const checkpoint = await this.load(name.slice(0, -5));
        if (threadId === undefined || checkpoint.threadId === threadId) result.push(checkpoint);
      }
      return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    });
  }

  private async previewFor(checkpoint: Checkpoint): Promise<RestorePreview> {
    const current = await this.inventory(false, { ...checkpoint.files, ...checkpoint.afterTurn });
    const changed = [...new Set([...Object.keys(checkpoint.files), ...Object.keys(current)])].sort().filter(file => !sameImage(checkpoint.files[file], current[file]));
    const files: CheckpointChange[] = changed.map(file => ({ path: file, change: !checkpoint.files[file] ? 'added' : !current[file] ? 'deleted' : checkpoint.files[file]!.kind !== current[file]!.kind ? 'typeChanged' : 'modified', changedAfterTurn: checkpoint.afterTurn ? !sameImage(checkpoint.afterTurn[file], current[file]) : null }));
    return { checkpointId: checkpoint.id, files, fingerprint: digest(JSON.stringify(changed.map(file => [file, checkpoint.files[file], current[file], checkpoint.afterTurn?.[file]]))) };
  }
  preview(id: string): Promise<RestorePreview> { return this.serial(async () => this.previewFor(await this.load(id))); }

  /** Read a saved file version for a read-only diff. No working-tree writes. */
  readFile(id: string, file: string): Promise<Buffer | undefined> {
    return this.serial(async () => {
      const checkpoint=await this.load(id);const image=checkpoint.files[relativeFile(file)];if(!image)return undefined;
      const bytes=checkpoint.git?await git(checkpoint.git.root,['cat-file','blob',image.blob!]):await readFile(path.join(this.directory,'copies',image.hash));
      if(digest(bytes)!==image.hash)throw new Error(`Checkpoint content is corrupt: ${file}`);return bytes;
    });
  }

  /** The caller must show and confirm this exact preview. A stale preview refuses all writes. */
  restore(id: string, options: { preview: RestorePreview; skip?: readonly string[] }): Promise<{ restored: string[]; skipped: string[] }> {
    return this.serial(async () => {
      const checkpoint = await this.load(id);
      const preview = await this.previewFor(checkpoint);
      if (options.preview.checkpointId !== id || options.preview.fingerprint !== preview.fingerprint) throw new StaleCheckpointPreviewError();
      const skips = new Set(options.skip ?? []);
      for (const file of skips) if (!preview.files.some(change => change.path === relativeFile(file))) throw new Error(`Skipped file is absent from the preview: ${file}`);
      const selected = preview.files.filter(change => !skips.has(change.path)).map(change => change.path);
      const removals = new Set(selected.filter(file => !checkpoint.files[file]));
      // Preflight every path and blob before making the first filesystem change.
      const images = new Map<string, Buffer>();
      for (const file of selected) {
        for (const ancestor of parents(file)) {
          try { if (!(await lstat(path.join(this.workspaceRoot, ancestor))).isDirectory() && !removals.has(ancestor)) throw new Error(`Rewind is blocked by ${ancestor}. Skip its dependent files too.`); }
          catch (error) { if (!isMissing(error)) throw error; }
        }
        const image = checkpoint.files[file];
        if (!image) continue;
        const bytes = checkpoint.git ? await git(checkpoint.git.root, ['cat-file', 'blob', image.blob!]) : await readFile(path.join(this.directory, 'copies', image.hash));
        if (digest(bytes) !== image.hash) throw new Error(`Checkpoint content is corrupt: ${file}`);
        images.set(file, bytes);
        try {
          if ((await lstat(path.join(this.workspaceRoot, file))).isDirectory()) {
            await this.preflightDirectory(file, removals);
          }
        } catch (error) { if (!isMissing(error)) throw error; }
      }
      for (const file of [...removals].sort((a, b) => b.split('/').length - a.split('/').length)) {
        await this.checkParents(file);
        await unlink(path.join(this.workspaceRoot, file));
        await this.pruneParents(file);
      }
      for (const [file, bytes] of [...images].sort(([a], [b]) => a.split('/').length - b.split('/').length)) {
        const target = path.join(this.workspaceRoot, file);
        await this.checkParents(file);
        await mkdir(path.dirname(target), { recursive: true });
        await this.checkParents(file);
        try {
          const stat = await lstat(target);
          if (stat.isDirectory()) await this.removeEmptyDirectories(target);
          else if (stat.isSymbolicLink() || checkpoint.files[file]!.kind === 'symlink') await unlink(target);
        } catch (error) { if (!isMissing(error)) throw error; }
        const image = checkpoint.files[file]!;
        if (image.kind === 'symlink') await symlink(bytes.toString(), target);
        else {
          const temporary = path.join(path.dirname(target), `.xedoc-restore-${randomUUID()}`);
          try { await writeFile(temporary, bytes, { flag: 'wx', mode: image.mode }); await chmod(temporary, image.mode); await rename(temporary, target); }
          finally { await rm(temporary, { force: true }); }
        }
      }
      return { restored: selected, skipped: [...skips] };
    });
  }

  private async removeEmptyDirectories(folder: string): Promise<void> {
    for (const child of await readdir(folder, { withFileTypes: true })) if (child.isDirectory()) await this.removeEmptyDirectories(path.join(folder, child.name));
    await rmdir(folder); // never recursively remove an unreviewed file
  }
  private async checkParents(file: string): Promise<void> {
    if (await realpath(this.workspaceRoot) !== this.workspaceRoot) throw new Error('Working folder moved or became a symbolic link during rewind.');
    for (const ancestor of parents(file)) {
      try { if (!(await lstat(path.join(this.workspaceRoot, ancestor))).isDirectory()) throw new Error(`Rewind path changed: ${ancestor}`); }
      catch (error) { if (!isMissing(error)) throw error; }
    }
  }
  private async preflightDirectory(relative: string, removals: ReadonlySet<string>): Promise<void> {
    for (const child of await readdir(path.join(this.workspaceRoot, relative), { withFileTypes: true })) {
      const file = `${relative}/${child.name}`;
      if (child.name.toLowerCase() === '.git' || path.join(this.workspaceRoot, file) === this.storageRoot) throw new Error(`Rewind would overwrite protected metadata: ${file}`);
      if (child.isDirectory()) await this.preflightDirectory(file, removals);
      else if (!removals.has(file)) throw new Error(`Rewind would overwrite a skipped or ignored file: ${file}`);
    }
  }
  private async pruneParents(file: string): Promise<void> {
    for (const parent of parents(file).reverse()) {
      try { await rmdir(path.join(this.workspaceRoot, parent)); }
      catch (error) { if (['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) break; if (!isMissing(error)) throw error; }
    }
  }

  /** Retention is based on checkpoint creation, not file mtimes; never runs Git GC. */
  cleanup(retentionDays = DEFAULT_CHECKPOINT_RETENTION_DAYS, now = new Date()): Promise<string[]> {
    return this.serial(async () => {
      if (!Number.isInteger(retentionDays) || retentionDays < 1 || !Number.isFinite(now.getTime())) throw new Error('Checkpoint retention must be a positive whole number of days.');
      const cutoff = now.getTime() - retentionDays * 86_400_000;
      const removed: string[] = []; const retainedHashes = new Set<string>();
      for (const name of await readdir(this.directory)) if (/^[a-f0-9]{64}\.json$/.test(name)) {
        const checkpoint = await this.load(name.slice(0, -5));
        if (new Date(checkpoint.createdAt).getTime() < cutoff) {
          if (checkpoint.git) await git(checkpoint.git.root, ['update-ref', '--no-deref', '-d', checkpoint.git.ref, checkpoint.git.commit]);
          await unlink(this.manifestPath(checkpoint.id)); removed.push(checkpoint.id);
        } else for (const image of Object.values(checkpoint.files)) retainedHashes.add(image.hash);
      }
      for (const name of await readdir(path.join(this.directory, 'copies'))) if (/^[a-f0-9]{64}$/.test(name) && !retainedHashes.has(name)) await unlink(path.join(this.directory, 'copies', name));
      return removed;
    });
  }
}
