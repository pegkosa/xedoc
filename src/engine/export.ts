import type { ThreadItem } from '../protocol/v2/ThreadItem';
import type { Turn } from '../protocol/v2/Turn';
import type { UserInput } from '../protocol/v2/UserInput';
import { createSecretMasker, type SecretMasker } from './secrets';

/** Supply all history pages, including rows hidden by Clear screen. No storage is changed. */
export interface ExportChat {
  title: string;
  turns: readonly Pick<Turn, 'items'>[];
}
export interface ExportOptions {
  steps?: 'details' | 'list' | 'omit';
  secretPatterns?: readonly string[];
}

/** Pure, text-only Markdown. Binary attachments and their locations are never serialized. */
export function exportChatMarkdown(chat: ExportChat, options: ExportOptions = {}): string {
  const masker = createSecretMasker(options.secretPatterns);
  const blocks = [`# ${oneLine(masker.mask(chat.title || 'Chat'))}`];
  for (const turn of chat.turns) {
    for (const item of turn.items) {
      if (item.type === 'userMessage') {
        blocks.push(`## You\n\n${item.content.map(input => inputText(input, masker)).filter(Boolean).join('\n\n')}`);
      } else if ((item.type === 'agentMessage'||item.type==='plan')) {
        blocks.push(`## Xedoc\n\n${masker.mask(item.text)}`);
      } else if (options.steps !== 'omit') {
        const step = stepText(item);
        if (!step) continue;
        const title = oneLine(masker.mask(step.title));
        blocks.push(options.steps === 'list' ? `- ${markdownLabel(title)}`
          : `<details>\n<summary>${htmlLabel(title)}</summary>\n\n${fenced(masker.mask(step.text))}\n\n</details>`);
      }
    }
  }
  return masker.mask(`${blocks.join('\n\n')}\n`);
}

/** Windows/macOS/Linux-safe basename; title redaction applies to the save dialog too. */
export function suggestExportFileName(title: string, secretPatterns: readonly string[] = []): string {
  return fileName(title, createSecretMasker(secretPatterns));
}

function fileName(title: string, masker: SecretMasker): string {
  let name = masker.mask(title.normalize('NFKC')).replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-')
    .replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').replace(/\.md$/i, '');
  name = Array.from(name).slice(0, 100).join('').replace(/[. ]+$/g, '') || 'chat';
  if (/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name)) name = `chat-${name}`;
  return `${name}.md`;
}

export interface ExportCommandActions<Destination> {
  /** Resolve current IT policy here. It is checked again after the save dialog. */
  canExport(): boolean;
  pickDestination(suggestedFileName: string): Promise<Destination | undefined>;
  write(destination: Destination, markdown: string): Promise<void>;
}

/** Called by the /export command and the export menu item. */
export async function exportChatCommand<Destination>(chat: ExportChat, actions: ExportCommandActions<Destination>, options: ExportOptions = {}): Promise<'saved' | 'cancelled' | 'disabled'> {
  if (!actions.canExport()) return 'disabled';
  const destination = await actions.pickDestination(suggestExportFileName(chat.title, options.secretPatterns));
  if (destination === undefined) return 'cancelled';
  if (!actions.canExport()) return 'disabled';
  await actions.write(destination, exportChatMarkdown(chat, options));
  return 'saved';
}

function inputText(input: UserInput, masker: SecretMasker): string {
  const name = (path: string) => markdownLabel(masker.mask(attachmentName(path)));
  switch (input.type) {
    case 'text': return input.text_elements.some(element=>element.placeholder==='File references')?'':masker.mask(input.text);
    case 'mention': return `[Mention: ${name(input.name || input.path)}]`;
    case 'skill': return `[Skill: ${name(input.name || input.path)}]`;
    case 'localImage': return `[Image: ${name(input.path)}]`;
    case 'localAudio': return `[Audio: ${name(input.path)}]`;
    case 'image': return `[Image: ${'url' in input ? name(remoteName(input.url, 'image')) : 'image'}]`;
    case 'audio': return `[Audio: ${'url' in input ? name(remoteName(input.url, 'audio')) : 'audio'}]`;
  }
}

function remoteName(url: string, fallback: string): string {
  try { const parsed = new URL(url); return ['http:', 'https:'].includes(parsed.protocol) ? attachmentName(decodeURIComponent(parsed.pathname)) : fallback; }
  catch { return fallback; }
}
function attachmentName(path: string): string {
  return oneLine(path.replace(/\\/g, '/').replace(/\/+$/, '').split('/').at(-1) || 'attachment');
}

function stepText(item: Exclude<ThreadItem, { type: 'userMessage' | 'agentMessage' }>): { title: string; text: string } | undefined {
  switch (item.type) {
    case 'reasoning': return { title: 'Reasoning', text: [...item.summary, ...item.content].join('\n\n') };
    case 'commandExecution': return { title: `Command (${item.status}): ${item.command}`, text: [item.command, item.aggregatedOutput, item.exitCode === null ? '' : `Exit code: ${item.exitCode}`].filter(value => value != null && value !== '').join('\n\n') };
    case 'fileChange': return { title: `File changes (${item.status})`, text: item.changes.map(change => `${change.path}\n${change.diff}`).join('\n\n') };
    case 'plan': return { title: 'Plan', text: item.text };
    case 'mcpToolCall': return { title: `Tool (${item.status}): ${item.server} / ${item.tool}`, text: [item.error?.message, ...(item.result?.content ?? []).flatMap(value => value && typeof value === 'object' && !Array.isArray(value) && value.type === 'text' && typeof value.text === 'string' ? [value.text] : [])].filter(Boolean).join('\n\n') };
    case 'dynamicToolCall': return { title: `Tool (${item.status}): ${item.tool}`, text: (item.contentItems ?? []).flatMap(value => value.type === 'inputText' ? [value.text] : []).join('\n\n') };
    case 'webSearch': return { title: 'Web search', text: item.query };
    case 'functionCallOutput': return { title: `Tool: ${item.name}`, text: typeof item.output === 'string' ? item.output : item.output.flatMap(value => value.type === 'input_text' ? [value.text] : []).join('\n\n') };
    // Skip internal hook prompts and avoid serializing opaque objects or media payloads.
    case 'hookPrompt': return undefined;
    default: return { title: item.type.replace(/([A-Z])/g, ' $1').replace(/^./, value => value.toUpperCase()), text: '' };
  }
}

function oneLine(text: string): string { return text.replace(/[\r\n\u2028\u2029]+/g, ' ').trim(); }
function markdownLabel(text: string): string { return text.replace(/[\\`*_[\]<>]/g, '\\$&'); }
function htmlLabel(text: string): string { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function fenced(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(value => value.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}
