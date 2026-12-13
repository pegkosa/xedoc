import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';

/**
 * Memory: Codex reads AGENTS.md files at the start of every chat (checked with codex 0.173.0): the global one in the
 * Xedoc home (all projects) and the ones in the project folder. "# text" in the message box and "remember this" in a
 * message add one line under "## Remembered".
 */
export type MemoryScope = 'global' | 'project';
export const REMEMBERED_HEADING = '## Remembered';
export function memoryFile(scope: MemoryScope, home: string, cwd: string): string { return join(scope === 'global' ? home : cwd, 'AGENTS.md'); }
export function memoryTemplate(scope: MemoryScope): string {
  return scope === 'global'
    ? '# Rules for every chat\n\nCodex reads this file at the start of every chat, in every project.\n'
    : '# Project rules\n\nCodex reads this file at the start of every chat in this project.\n';
}

import { MEMORY_TEXT_LIMIT } from './memoryText';
export { memoryText, MEMORY_TEXT_LIMIT } from './memoryText';

/** The file content with the new line at the end of the "## Remembered" section (created when missing).
 *  The file keeps its own line endings (Windows files stay CRLF). */
export function addRemembered(content: string, text: string): string {
  const eol = /\r\n/.test(content) ? '\r\n' : '\n';
  return addRememberedLf(content.replace(/\r\n/g, '\n'), text).replace(/\n/g, eol);
}
function addRememberedLf(content: string, text: string): string {
  const line = `- ${text.replace(/\s+/g, ' ').trim()}`;
  const lines = content.split('\n');
  const start = lines.findIndex(item => item.trim().toLowerCase() === REMEMBERED_HEADING.toLowerCase());
  if (start < 0) {
    const body = content.replace(/\s+$/, '');
    return `${body ? body + '\n\n' : ''}${REMEMBERED_HEADING}\n\n${line}\n`;
  }
  let end = lines.findIndex((item, index) => index > start && /^#{1,2}\s/.test(item)); if (end < 0) end = lines.length;
  let insert = end; while (insert > start + 1 && !lines[insert - 1]!.trim()) insert--;
  const before = lines.slice(0, insert), after = lines.slice(insert);
  if (before.length === start + 1) before.push('');
  const result = [...before, line, ...after].join('\n');
  return result.endsWith('\n') ? result : result + '\n';
}

export async function remember(file: string, text: string, scope: MemoryScope): Promise<void> {
  if (text.length > MEMORY_TEXT_LIMIT) throw new Error(`A rule can be at most ${MEMORY_TEXT_LIMIT.toLocaleString('en-US')} characters. Put longer rules into the file with /memory.`);
  const current = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return memoryTemplate(scope); throw error; });
  await mkdir(dirname(file), { recursive: true }); await writeFile(file, addRemembered(current, text));
}
export async function ensureMemoryFile(file: string, scope: MemoryScope): Promise<void> {
  await readFile(file).catch(async (error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; await mkdir(dirname(file), { recursive: true }); await writeFile(file, memoryTemplate(scope)); });
}

/** Developer instructions for every new chat: who Xedoc is, and where memory and skills live. */
export function xedocInstructions(home: string): string {
  return [
    'You are Xedoc, an AI assistant inside VS Code. You run on OpenAI models through the Codex CLI. When the user asks who you are, say that you are Xedoc.',
    `Memory: rules for every chat are in AGENTS.md files: ${join(home, 'AGENTS.md')} for all projects, and AGENTS.md in the project folder for this project. When the user asks you to remember something for future chats, add it as one short line under a "${REMEMBERED_HEADING}" heading: in the global file for personal preferences (for example how to answer), in the project file for facts about this project. If you cannot write the file in the current mode, ask for permission to write it. Then tell the user which file you changed. New chats read these files.`,
    `Skills: when the user asks for a new skill, create it with the skill-creator skill, in ${join(home, 'skills')}/<skill-name>/ for all projects, or in .agents/skills/<skill-name>/ in the project for this project only.`,
    // 0.7.5: the chat opens a file directly from its full path, so it never has to search the folder.
    'File references: the chat turns file references into links that open the file. Write each file you mention as a Markdown link. Its target is the path from the working directory of this chat, or an absolute path, with a line or a line range when it helps; its text is the file name with the same line part, for example [validation.ts:12](packages/api/src/validation.ts:12) or [validation.ts:60-80](packages/api/src/validation.ts:60-80). Never shorten the path to a part of it, even when you ran commands inside a subfolder or another repository. Do not use file:// or vscode:// links.',
  ].join('\n\n');
}

/** hooks.json (Codex hooks file): created empty when the user opens it from /hooks. */
export async function ensureHooksFile(file: string): Promise<void> {
  await readFile(file).catch(async (error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; await mkdir(dirname(file), { recursive: true }); await writeFile(file, '{\n  "hooks": {}\n}\n'); });
}

/** 0.8.0: the notes of automatic memory. Codex memory v2 keeps them in memories_v2 (memory_summary.md, later MEMORY.md);
 *  older Codex versions in memories/MEMORY.md. The first file that exists, or undefined. */
export function memoryNotesFile(home: string, exists: (path: string) => boolean = existsSync): string | undefined {
  return [join(home, 'memories_v2', 'MEMORY.md'), join(home, 'memories_v2', 'memory_summary.md'), join(home, 'memories', 'MEMORY.md'), join(home, 'memories', 'memory_summary.md')].find(path => exists(path));
}
