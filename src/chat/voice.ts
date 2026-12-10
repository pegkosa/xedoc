import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';

/** 0.7.7: the microphone button. Xedoc Voice (a separate extension on the computer with the microphone) only records;
 *  Xedoc sends the recording to OpenAI's speech-to-text service with the user's OpenAI key and puts the text in the box. */
export const VOICE_COMMANDS = { status: 'xedocVoice.status', start: 'xedocVoice.start', stop: 'xedocVoice.stop', cancel: 'xedocVoice.cancel', level: 'xedocVoice.level' } as const;
export const VOICE_KEY_FILE = 'voice.json';
/** Newest first; when a model is not available for the key, the next one is tried. */
export const VOICE_MODELS = ['gpt-transcribe', 'gpt-4o-transcribe', 'whisper-1'] as const;

/** The key for speech to text: the Codex API key of Xedoc's home, else the separate voice key (ChatGPT sign-in). */
export async function voiceKey(home: string): Promise<string | undefined> {
  const read = async (file: string): Promise<Record<string, unknown> | undefined> => {
    try { const value: unknown = JSON.parse(await readFile(join(home, file), 'utf8')); return value && typeof value === 'object' ? value as Record<string, unknown> : undefined; } catch { return undefined; }
  };
  const auth = await read('auth.json');
  if (typeof auth?.OPENAI_API_KEY === 'string' && auth.OPENAI_API_KEY.trim()) return auth.OPENAI_API_KEY.trim();
  const voice = await read(VOICE_KEY_FILE);
  return typeof voice?.apiKey === 'string' && voice.apiKey.trim() ? voice.apiKey.trim() : undefined;
}

/** Saves the separate voice key in Xedoc's home, readable only by the user. */
export async function saveVoiceKey(home: string, key: string): Promise<void> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const file = join(home, VOICE_KEY_FILE);
  await writeFile(file, `${JSON.stringify({ apiKey: key.trim() }, null, 2)}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
}

export interface TranscribeOptions { endpoint?: string; models?: readonly string[]; fetch?: typeof fetch; signal?: AbortSignal }

/** Speech to text. Returns the text; throws a short, plain error. The key is sent only to the endpoint. */
export async function transcribe(wavBase64: string, key: string, options: TranscribeOptions = {}): Promise<string> {
  const endpoint = (options.endpoint ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const send = options.fetch ?? fetch;
  const audio = Buffer.from(wavBase64, 'base64');
  let last = 'No speech-to-text model is available for this key.';
  for (const model of options.models ?? VOICE_MODELS) {
    const form = new FormData();
    form.append('file', new Blob([audio], { type: 'audio/wav' }), 'voice.wav');
    form.append('model', model);
    form.append('response_format', 'json');
    let response: Response;
    try { response = await send(`${endpoint}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: options.signal ?? AbortSignal.timeout(120_000) }); }
    catch (error) { throw new Error(`Speech to text could not reach OpenAI: ${error instanceof Error ? error.message : String(error)}`); }
    const body: unknown = await response.json().catch(() => undefined);
    if (response.ok) {
      const text = body && typeof body === 'object' && typeof (body as { text?: unknown }).text === 'string' ? (body as { text: string }).text : undefined;
      if (text === undefined) throw new Error('Speech to text gave no text.');
      return text.trim();
    }
    const message = body && typeof body === 'object' && typeof (body as { error?: { message?: unknown } }).error?.message === 'string' ? (body as { error: { message: string } }).error.message : response.statusText;
    // A model this key cannot use: try the next one. Any other problem stops at once.
    if ((response.status === 404 || response.status === 400 || response.status === 403) && /model/i.test(message)) { last = message; continue; }
    if (response.status === 401) throw new Error('OpenAI did not accept the key for speech to text.');
    if (response.status === 429) throw new Error('OpenAI refused the request: too many requests or no credit left.');
    throw new Error(`Speech to text failed: ${message || `HTTP ${response.status}`}`);
  }
  throw new Error(last);
}
