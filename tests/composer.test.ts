import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextInfo, composerAction } from '../src/chat/composer';

test('context ring reports real tokens/window and full folder, clamps drawing, and handles unavailable limits', () => {
  const base = { title: 'Chat', cwd: '/long/full/folder', recordedTokens: 1234 };
  assert.equal(contextInfo(base).percent, null); assert.match(contextInfo(base).tooltip, /context size unavailable.*1,234 tokens used in this chat/);
  const usage = { total: { totalTokens: 1800, inputTokens: 1600, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 200, reasoningOutputTokens: 0 }, last: { totalTokens: 800, inputTokens: 700, cachedInputTokens: 500, cacheWriteInputTokens: 0, outputTokens: 100, reasoningOutputTokens: 20 }, modelContextWindow: 1000 };
  assert.equal(contextInfo({ ...base, tokenUsage: usage }).percent, 80); assert.match(contextInfo({ ...base, tokenUsage: usage }).tooltip, /800 \/ 1,000 tokens in context \(80 %\) · 1,800 tokens used in this chat\nWorking folder: \/long\/full\/folder/);
  assert.equal(contextInfo({ ...base, tokenUsage: { ...usage, modelContextWindow: 100 } }).percent, 100);
  assert.equal(contextInfo({ ...base, tokenUsage: { ...usage, modelContextWindow: 0 } }).percent, null);
});
test('multi-turn cumulative usage above the window leaves the current context at 40%, counting cached input/output exactly once', () => {
  const last={totalTokens:40000,inputTokens:36000,cachedInputTokens:30000,cacheWriteInputTokens:2000,outputTokens:4000,reasoningOutputTokens:1000};
  const total={...last,totalTokens:360000,inputTokens:330000,outputTokens:30000};
  const info=contextInfo({title:'Multi-turn',cwd:'/workspace',tokenUsage:{total,last,modelContextWindow:100000}});
  assert.equal(info.percent,40);
  assert.match(info.tooltip,/40,000 \/ 100,000 tokens in context \(40 %\) · 360,000 tokens used in this chat/);
  assert.equal(contextInfo({title:'Before first response',cwd:'/workspace',tokenUsage:{total,last:{...last,totalTokens:0,inputTokens:0,outputTokens:0},modelContextWindow:100000}}).percent,0);
});
test('one primary button stops a running turn while Enter continues to queue text', () => {
  assert.equal(composerAction(true, false), 'stop'); assert.equal(composerAction(true, true), 'send'); assert.equal(composerAction(false, false), 'send');
});
