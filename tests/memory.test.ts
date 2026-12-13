import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addRemembered, ensureMemoryFile, memoryFile, memoryNotesFile, memoryText, remember, xedocInstructions } from '../src/chat/memory';

test('"# text" is a memory line; headings and longer messages are normal messages', () => {
  assert.equal(memoryText('# explain in simple terms'), 'explain in simple terms');
  assert.equal(memoryText('#\tuse tabs  '), 'use tabs');
  assert.equal(memoryText('  # Answer in English'), 'Answer in English');
  for (const message of ['## Heading', '#', '#   ', '#123 fails on CI', '#use tabs', 'hello # not memory', '# first line\nsecond line']) assert.equal(memoryText(message), undefined, message);
});

test('a remembered line goes to the end of the "## Remembered" section, which is created when missing', () => {
  assert.equal(addRemembered('', 'simple English'), '## Remembered\n\n- simple English\n');
  assert.equal(addRemembered('# Rules\n\nBe kind.\n', 'simple English'), '# Rules\n\nBe kind.\n\n## Remembered\n\n- simple English\n');
  const existing = '# Rules\n\n## Remembered\n\n- one\n- two\n\n## Other\n\ntext\n';
  assert.equal(addRemembered(existing, 'three'), '# Rules\n\n## Remembered\n\n- one\n- two\n- three\n\n## Other\n\ntext\n');
  assert.equal(addRemembered('## Remembered\n', 'first'), '## Remembered\n\n- first\n');
  assert.equal(addRemembered('a\r\n', 'b'), 'a\r\n\r\n## Remembered\r\n\r\n- b\r\n', 'a Windows file stays CRLF');
  assert.equal(addRemembered('# R\r\n\r\n## Remembered\r\n\r\n- one\r\n', 'two'), '# R\r\n\r\n## Remembered\r\n\r\n- one\r\n- two\r\n', 'only the new line changes');
  assert.equal(addRemembered('', 'two\n  lines'), '## Remembered\n\n- two lines\n', 'one line only');
});

test('remember() writes the global or project AGENTS.md, keeping what is there', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xedoc-memory-'));
  try {
    const home = join(root, 'home'), project = join(root, 'project');
    const global = memoryFile('global', home, project), local = memoryFile('project', home, project);
    assert.equal(global, join(home, 'AGENTS.md')); assert.equal(local, join(project, 'AGENTS.md'));
    await remember(global, 'explain in simple terms', 'global');
    assert.match(await readFile(global, 'utf8'), /^# Rules for every chat[\s\S]*## Remembered\n\n- explain in simple terms\n$/);
    await mkdir(project); await writeFile(local, '# Project\n\nUse C99.\n'); await remember(local, 'the build uses CMake', 'project');
    assert.equal(await readFile(local, 'utf8'), '# Project\n\nUse C99.\n\n## Remembered\n\n- the build uses CMake\n');
    await assert.rejects(remember(local, 'x'.repeat(1001), 'project'), /at most 1,000 characters/);
    await ensureMemoryFile(local, 'project'); assert.match(await readFile(local, 'utf8'), /Use C99/, 'opening never overwrites');
    const fresh = join(root, 'other', 'AGENTS.md'); await ensureMemoryFile(fresh, 'project'); assert.match(await readFile(fresh, 'utf8'), /^# Project rules/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('new chats are told where memory and skills live', () => {
  const text = xedocInstructions('/home/user/.xedoc');
  assert.match(text, /You are Xedoc/); assert.match(text, /\/home\/user\/\.xedoc\/AGENTS\.md for all projects/);
  assert.match(text, /## Remembered/); assert.match(text, /skill-creator/); assert.match(text, /\/home\/user\/\.xedoc\/skills/);
  assert.match(text, /File references: .*path from the working directory.*\[validation\.ts:12\]\(packages\/api\/src\/validation\.ts:12\).*\[validation\.ts:60-80\]\(packages\/api\/src\/validation\.ts:60-80\).*Never shorten the path/);
});

test('0.8.0: automatic memory notes are found for Codex memory v2 and for the older memory folder', () => {
  const only = (...names: string[]) => (path: string) => names.some(name => path.endsWith(name));
  assert.equal(memoryNotesFile('/h', only('memories_v2/memory_summary.md', 'memories/MEMORY.md')), join('/h', 'memories_v2', 'memory_summary.md'));
  assert.equal(memoryNotesFile('/h', only('memories_v2/MEMORY.md', 'memories_v2/memory_summary.md')), join('/h', 'memories_v2', 'MEMORY.md'));
  assert.equal(memoryNotesFile('/h', only('memories/MEMORY.md')), join('/h', 'memories', 'MEMORY.md'));
  assert.equal(memoryNotesFile('/h', () => false), undefined);
});
