import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { voiceKey, saveVoiceKey, transcribe, VOICE_MODELS } from '../src/chat/voice';

test('0.7.7 voice: the key is the Codex API key of Xedoc\'s home, else the separate voice key', async () => {
  const home = await mkdtemp(join(tmpdir(), 'xedoc-voice-'));
  try {
    assert.equal(await voiceKey(home), undefined, 'no key at all');
    await saveVoiceKey(home, '  sk-demo-voice  ');
    assert.equal(await voiceKey(home), 'sk-demo-voice', 'ChatGPT sign-in: the separate voice key');
    assert.equal((await stat(join(home, 'voice.json'))).mode & 0o777, 0o600, 'only the user can read the voice key');
    assert.deepEqual(JSON.parse(await readFile(join(home, 'voice.json'), 'utf8')), { apiKey: 'sk-demo-voice' });
    await writeFile(join(home, 'auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'sk-demo-codex' }));
    assert.equal(await voiceKey(home), 'sk-demo-codex', 'API-key sign-in: the same key as Codex');
    await writeFile(join(home, 'auth.json'), '{broken');
    assert.equal(await voiceKey(home), 'sk-demo-voice', 'a broken auth file falls back to the voice key');
  } finally { await rm(home, { recursive: true, force: true }); }
});

const reply = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('0.7.7 voice: the recording goes to the speech-to-text endpoint with the key, and the text comes back', async () => {
  const calls: { url: string; auth: string | null; model: unknown; file: unknown }[] = [];
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    const form = init?.body as FormData;
    calls.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), model: form.get('model'), file: form.get('file') });
    return reply(200, { text: '  Δες γιατί αποτυγχάνει το build  ' });
  }) as typeof fetch;
  const text = await transcribe(Buffer.from('RIFF....WAVE').toString('base64'), 'sk-demo-key', { endpoint: 'http://127.0.0.1:9/v1/', fetch: fake });
  assert.equal(text, 'Δες γιατί αποτυγχάνει το build');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, 'http://127.0.0.1:9/v1/audio/transcriptions');
  assert.equal(calls[0]!.auth, 'Bearer sk-demo-key');
  assert.equal(calls[0]!.model, VOICE_MODELS[0]);
  assert.ok(calls[0]!.file instanceof Blob && (calls[0]!.file as Blob).type === 'audio/wav');
});

test('0.7.7 voice: a model the key cannot use is skipped; other errors give a short message', async () => {
  const models: unknown[] = [];
  const fallback = (async (_url: string | URL | Request, init?: RequestInit) => {
    const model = (init?.body as FormData).get('model'); models.push(model);
    return model === 'whisper-1' ? reply(200, { text: 'ok' }) : reply(404, { error: { message: `The model ${String(model)} does not exist` } });
  }) as typeof fetch;
  assert.equal(await transcribe('AA==', 'k', { fetch: fallback }), 'ok');
  assert.deepEqual(models, [...VOICE_MODELS]);
  await assert.rejects(transcribe('AA==', 'k', { fetch: (async () => reply(401, { error: { message: 'Incorrect API key' } })) as typeof fetch }), /did not accept the key/);
  await assert.rejects(transcribe('AA==', 'k', { fetch: (async () => reply(429, { error: { message: 'quota' } })) as typeof fetch }), /no credit left/);
  await assert.rejects(transcribe('AA==', 'k', { fetch: (async () => reply(500, { error: { message: 'server error' } })) as typeof fetch }), /Speech to text failed: server error/);
  await assert.rejects(transcribe('AA==', 'k', { fetch: (async () => { throw new Error('offline'); }) as typeof fetch }), /could not reach OpenAI: offline/);
  await assert.rejects(transcribe('AA==', 'k', { models: ['a'], fetch: (async () => reply(404, { error: { message: 'model a not found' } })) as typeof fetch }), /model a not found/);
});
