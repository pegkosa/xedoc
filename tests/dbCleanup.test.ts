import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanDeletedChatData, codexDatabases } from '../src/backend/dbCleanup';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

test('0.8.0: after Delete Chat the deleted text is gone from the database file and its log; the other chat stays', async () => {
  const home = await mkdtemp(resolve('.test-build/db-clean-'));
  try {
    const path = join(home, 'thread_history_1.sqlite');
    const db = new DatabaseSync(path); db.exec('PRAGMA journal_mode = WAL; CREATE TABLE turns (thread TEXT, text TEXT)');
    const insert = db.prepare('INSERT INTO turns VALUES (?, ?)');
    for (let i = 0; i < 7; i++) { insert.run('deleted', `SECRET-DELETED-TEXT-${i} ` + 'x'.repeat(2000)); insert.run('kept', `KEPT-TEXT-${i}`); }
    db.exec("PRAGMA wal_checkpoint(TRUNCATE); DELETE FROM turns WHERE thread = 'deleted'");
    const raw = async (): Promise<string> => (await readFile(path)).toString('latin1') + (existsSync(path + '-wal') ? (await readFile(path + '-wal')).toString('latin1') : '');
    assert.match(await raw(), /SECRET-DELETED-TEXT/, 'before: SQLite still keeps the deleted text');
    const reader = new DatabaseSync(path); // Codex keeps its connection open
    await writeFile(join(home, 'other.sqlite'), 'not a Codex database');
    assert.deepEqual((await codexDatabases(home)).map(file => file.slice(home.length + 1)), ['thread_history_1.sqlite']);
    const outcome = await cleanDeletedChatData(home);
    assert.deepEqual(outcome.skipped, []); assert.equal(outcome.cleaned.length, 1);
    assert.doesNotMatch(await raw(), /SECRET-DELETED-TEXT/, 'after: the deleted text is gone');
    assert.equal((reader.prepare("SELECT count(*) AS n FROM turns WHERE thread = 'kept'").get() as { n: number }).n, 7, 'the other chat still reads');
    reader.close(); db.close();
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('0.8.0: a folder without Codex databases needs no clean-up', async () => {
  const home = await mkdtemp(resolve('.test-build/db-clean-'));
  try { assert.deepEqual(await cleanDeletedChatData(home), { cleaned: [], skipped: [] }); } finally { await rm(home, { recursive: true, force: true }); }
});
