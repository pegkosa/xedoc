import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountContent } from '../src/ui/accountContent';
import { chatContent } from '../src/ui/chatContent';
import { UsageLedger } from '../src/chat/usage';
import { designAccount, designDetails } from './designFixtures';

test('composer v3 has a one-line input, add/commands buttons, context, model and mode and restored steps switch', () => {
  const html = chatContent();
  for (const text of ['rows="1"','id="modelEffortLabel"','id="modeLabel"','id="addContext"','id="commands"','id="contextPercent"','id="attachmentChips"','id="send"']) assert.ok(html.includes(text), text);
  assert.ok(html.includes('id="stepsView"'));assert.ok(html.indexOf('id="stepsView"')>html.indexOf('id="modelEffort"'));assert.ok(!html.includes('id="moreActions"'));assert.ok(html.includes('(/ for commands, @ for files)')); assert.ok(!html.includes('Selection')); assert.ok(!html.includes('Enter to send'));
});
test('Xedoc Settings without left navigation and eight cards show actual values, safe text, policy switches and no money/limit bars', () => {
  const html = accountContent(designAccount, designDetails);
  for (const id of ['key','program','mcp','usage','sounds','chat-defaults']) assert.ok(html.includes(`id="section-${id}"`), id);
  for (const text of ['Xedoc Settings','connection-state','Connected with API key','tested','Plans','21 tools','18,420','92,010','315,060','value="60"','data-action="testSound"','role="switch"']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('class="account-nav"'));assert.ok(!/progress|<meter|usage-bar/.test(html));assert.ok(!/\$\d/.test(html),'no money amounts');
  const empty = accountContent({}, {home:'/profile',configured:0,running:0});
  assert.ok(empty.includes('Not signed in')); assert.ok(empty.includes('No MCP servers configured')); assert.ok(empty.includes('Unavailable'));
  assert.ok(!empty.includes('Plans'));
});
test('Account week/month counters aggregate observed UTC days and exclude future or previous-period values', () => {
  const ledger = new UsageLedger({ days: {'2026-11-30':100,'2026-12-01':20,'2026-12-03':3,'2026-12-04':99,'2026-11-29':1000} });
  assert.deepEqual(ledger.periods(new Date('2026-12-03T23:59:00Z')), {today:3,week:123,month:23});
});

test('empty Xedoc chats use only their own E icon and deterministic rotating tips',async()=>{
 const {emptyChatTip,EMPTY_CHAT_TIPS}=await import('../src/chat/empty');const html=chatContent();for(const marker of ['empty-e','emptyTip','chatKeyPrompt','Add your API key','What should we work on?','Enter API key'])assert.ok(html.includes(marker),marker);assert.ok(!html.includes('data-starter'));assert.equal(new Set(EMPTY_CHAT_TIPS).size,3);assert.equal(emptyChatTip(0),emptyChatTip(3));assert.notEqual(emptyChatTip(0),emptyChatTip(1));
});
