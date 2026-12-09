import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportChatCommand, exportChatMarkdown, suggestExportFileName, type ExportChat } from '../src/engine/export';
import type { ThreadItem } from '../src/protocol/v2/ThreadItem';

function chat(items: ThreadItem[], title = 'Example chat'): ExportChat { return { title, turns: [{ items }] }; }
function answer(text: string): ThreadItem { return { type: 'agentMessage', id: 'a', text, moderation: null, phase: null, memoryCitation: null, delivery: null, questions: null }; }
function command(command: string, output: string): ThreadItem {
  return { type: 'commandExecution', id: 'c', command, aggregatedOutput: output, status: 'completed', cwd: '/work', pluginId: null, scriptPath: null, processId: null, source: 'agent', commandActions: [], exitCode: 0, durationMs: 10 };
}

test('Markdown export preserves message order, code fences and full history without changing source', () => {
  const code = 'Here is code:\n\n```ts\nconst value = 42;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |';
  const source = chat([
    { type: 'userMessage', id: 'u', clientId: null, content: [{ type: 'text', text: 'Please explain', text_elements: [] }] },
    { type: 'reasoning', id: 'r', summary: ['Consider options'], content: ['More reasoning'] },
    command('printf test', 'test\n```md\nfenced output\n```'),
    answer(code),
  ]);
  const before = JSON.stringify(source);
  const markdown = exportChatMarkdown(source);
  assert.ok(markdown.startsWith('# Example chat\n\n## You\n\nPlease explain'));
  assert.ok(markdown.includes('<details>\n<summary>Reasoning</summary>'));
  assert.ok(markdown.includes('````text\ntest') === false);
  assert.ok(markdown.includes('````text\nprintf test\n\ntest\n```md\nfenced output\n```'));
  assert.ok(markdown.endsWith(`## Xedoc\n\n${code}\n`));
  assert.equal(JSON.stringify(source), before);
});

test('mentions and local/remote attachments export names, never paths, URLs, ids or binary data', () => {
  const source = chat([{ type: 'userMessage', id: 'u', clientId: null, content: [
    { type: 'mention', name: 'src/main.ts', path: '/secret/project/src/main.ts' },
    { type: 'skill', name: 'review', path: '/private/skills/review/SKILL.md' },
    { type: 'localImage', path: 'C:\\Users\\private\\photo.png' },
    { type: 'image', url: 'https://private.example/images/chart.png?token=secret' },
    { type: 'image', url: 'data:image/png;base64,NEVER_EXPORT_ME' },
    { type: 'image', fileId: 'private-image-id' },
    { type: 'localAudio', path: '/private/recording.wav' },
    { type: 'audio', url: 'https://private.example/voice.ogg?signature=secret' },
  ] }]);
  const markdown = exportChatMarkdown(source);
  for (const name of ['main.ts', 'review', 'photo.png', 'chart.png', 'recording.wav', 'voice.ogg']) assert.ok(markdown.includes(name));
  for (const sensitive of ['/secret', '/private', 'C:', 'private.example', 'token=', 'NEVER_EXPORT_ME', 'private-image-id', 'signature=']) assert.ok(!markdown.includes(sensitive), sensitive);
});

test('every exported surface is redacted before escaping; steps support details, list and omission', () => {
  const source = chat([
    { type: 'userMessage', id: 'u', clientId: null, content: [{ type: 'mention', name: 'sk-proj-secret_1234567890.txt', path: '/private' }] },
    command('echo password="hidden secret" <unsafe>', 'password=output-secret'),
    answer('```env\nSECRET=sk-1234567890abcdefghij\n```\nINTERNAL-123'),
  ], 'Title password=title-secret');
  const markdown = exportChatMarkdown(source, { secretPatterns: ['INTERNAL-\\d+'] });
  for (const secret of ['hidden secret', 'output-secret', 'title-secret', 'secret_1234567890', '1234567890abcdefghij', 'INTERNAL-123']) assert.ok(!markdown.includes(secret), secret);
  assert.ok(markdown.includes('&lt;unsafe&gt;'));
  assert.ok(markdown.includes('```env\nSECRET=[REDACTED]\n```'));
  const list = exportChatMarkdown(source, { steps: 'list' });
  assert.ok(list.includes('- Command (completed): echo password='));
  assert.ok(!list.includes('<details>'));
  assert.ok(!list.includes('output-secret'));
  const omitted = exportChatMarkdown(source, { steps: 'omit' });
  assert.ok(!omitted.includes('echo '));
});

test('opaque/binary/internal tool payloads are excluded while textual results remain', () => {
  const source = chat([
    { type: 'hookPrompt', id: 'h', fragments: [{ text: 'INTERNAL SECRET', hookRunId: 'hook' }] },
    { type: 'functionCallOutput', id: 'f', name: 'read', namespace: null, output: [{ type: 'input_text', text: 'Visible text' }, { type: 'input_image', image_url: 'data:image/png;base64,BINARY_SECRET' }, { type: 'encrypted_content', encrypted_content: 'ENCRYPTED_SECRET' }] },
    { type: 'dynamicToolCall', id: 'd', namespace: null, tool: 'render', arguments: {}, status: 'completed', contentItems: [{ type: 'inputText', text: 'Rendered text' }, { type: 'inputImage', imageUrl: 'data:image/png;base64,OTHER_BINARY' }], success: true, durationMs: 2 },
  ]);
  const markdown = exportChatMarkdown(source);
  assert.ok(markdown.includes('Visible text'));
  assert.ok(markdown.includes('Rendered text'));
  for (const value of ['INTERNAL SECRET', 'BINARY_SECRET', 'ENCRYPTED_SECRET', 'OTHER_BINARY']) assert.ok(!markdown.includes(value));
});

test('filename suggestions are portable, bounded and masked', () => {
  assert.equal(suggestExportFileName('  .  '), 'chat.md');
  assert.equal(suggestExportFileName('CON'), 'chat-CON.md');
  assert.equal(suggestExportFileName('chat.md'), 'chat.md');
  assert.equal(suggestExportFileName('a/b\\c:d*e?f"g<h>i|j\n'), 'a-b-c-d-e-f-g-h-i-j-.md');
  assert.ok(!suggestExportFileName('key sk-proj-secret_1234567890').includes('secret_1234567890'));
  assert.ok(!suggestExportFileName('ｓｋ－１２３４５６７８９０ａｂｃｄｅｆｇｈｉｊ').includes('1234567890abcdefghij'));
  assert.ok(!suggestExportFileName('CUSTOM-123', ['CUSTOM-\\d+']).includes('CUSTOM'));
  assert.ok(Array.from(suggestExportFileName('x'.repeat(200))).length <= 103);
});

test('thin export command gates policy before opening and writing, supports cancellation and propagates write failures', async () => {
  const source = chat([answer('answer')]);
  const picked: string[] = []; const writes: [string, string][] = [];
  let allowed = false;
  const actions = { canExport: () => allowed, pickDestination: async (name: string) => { picked.push(name); return '/chosen/chat.md' as string | undefined; }, write: async (path: string, markdown: string) => { writes.push([path, markdown]); } };
  assert.equal(await exportChatCommand(source, actions), 'disabled'); assert.equal(picked.length, 0);
  allowed = true;
  assert.equal(await exportChatCommand(source, { ...actions, pickDestination: async () => undefined }), 'cancelled'); assert.equal(writes.length, 0);
  assert.equal(await exportChatCommand(source, { ...actions, pickDestination: async () => { allowed = false; return '/chosen'; } }), 'disabled'); assert.equal(writes.length, 0);
  allowed = true;
  assert.equal(await exportChatCommand(source, actions), 'saved');
  assert.deepEqual(writes, [['/chosen/chat.md', exportChatMarkdown(source)]]);
  assert.deepEqual(picked, ['Example chat.md']);
  await assert.rejects(exportChatCommand(source, { ...actions, write: async () => { throw new Error('disk full'); } }), /disk full/);
});
