import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

/** 0.8.0: after Delete Chat, Codex has removed the chat, but SQLite keeps deleted text in free pages and in its log
 *  (WAL) until they are reused. Xedoc then writes the log into the database files and rebuilds them (VACUUM), so the
 *  deleted text is really gone. It runs in a worker thread (VS Code stays responsive) and waits up to 10 s for Codex.
 *  Without SQLite support in this VS Code's Node.js, nothing happens. */
export const CLEANED_DATABASES = /^(?:state|thread_history|logs)_\d+\.sqlite$/;
const WORKER = `
const { workerData, parentPort } = require('node:worker_threads');
const result = { cleaned: [], skipped: [] };
let sqlite; try { sqlite = require('node:sqlite'); } catch { sqlite = undefined; }
if (!sqlite) for (const path of workerData) result.skipped.push([path, 'SQLite is unavailable in this Node.js']);
else for (const path of workerData) {
  let db;
  try {
    db = new sqlite.DatabaseSync(path);
    db.exec('PRAGMA busy_timeout = 10000; PRAGMA secure_delete = ON; PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
    result.cleaned.push(path);
  } catch (error) { result.skipped.push([path, String(error && error.message || error)]); }
  finally { try { db && db.close(); } catch {} }
}
parentPort.postMessage(result);`;

export async function codexDatabases(home: string): Promise<string[]> {
  const names = await readdir(home).catch(() => [] as string[]);
  return names.filter(name => CLEANED_DATABASES.test(name)).sort().map(name => join(home, name));
}
export async function cleanDeletedChatData(home: string): Promise<{ cleaned: string[]; skipped: [string, string][] }> {
  const files = await codexDatabases(home); if (!files.length) return { cleaned: [], skipped: [] };
  return new Promise((done, fail) => {
    const worker = new Worker(WORKER, { eval: true, workerData: files });
    worker.once('message', value => { done(value as { cleaned: string[]; skipped: [string, string][] }); void worker.terminate(); });
    worker.once('error', fail);
  });
}
