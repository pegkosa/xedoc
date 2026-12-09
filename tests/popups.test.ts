import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { designChat, designModels } from './designFixtures';
import { popupContent } from '../src/ui/chatPopups';
import { stepTitle, presentChat } from '../src/chat/presentation';
import { designFailedChat } from './designFixtures';

test('model popup checks the current model and limits effort segments to catalog-supported values', () => {
  const state=designChat();
  let html=popupContent('model',{state,models:designModels,stepsView:'brief'});
  assert.ok(html.includes('role="menuitemradio"')); assert.ok(html.includes('data-value="medium"'));
  assert.ok(html.includes('aria-checked="true" tabindex="-1" data-popup-choice="model" data-value="gpt-6.2-sol"'));
  state.settings.model='gpt-6.2-astra';
  html=popupContent('model',{state,models:designModels,stepsView:'brief'});
  assert.ok(!html.includes('data-popup-choice="effort" data-value="medium"'));
  assert.ok(html.includes('data-popup-choice="effort" data-value="high"'));
  assert.ok(popupContent('mode',{state,models:designModels,stepsView:'brief'}).includes('Unrestricted filesystem'));
  assert.ok(popupContent('commands',{state,models:designModels,stepsView:'brief'}).includes('data-value="detailed"'));
});
test('failed steps fold into Brief with a count, and Detailed uses a short title with untouched full output', () => {
  const state=designFailedChat(); const group=presentChat(state,{}).find(entry=>entry.kind==='steps');
  assert.ok(group?.kind==='steps'); assert.equal(group.failed,1); assert.equal(group.summary,'Worked for 8 s · 2 steps · 1 failed');
  const row=state.rows.find(row=>row.status==='failed')!;
  assert.ok(stepTitle(row).startsWith('Command failed · ')); assert.ok(stepTitle(row).length<=80);
  assert.ok(row.text.includes('Permission denied')); assert.ok(presentChat(state,{stepsView:'detailed'}).some(entry=>entry.kind==='row'&&entry.row===row));
});
test('view ids are stable, MCP uses native hidden visibility, and its title actions stay available', () => {
  const pkg=JSON.parse(readFileSync('package.json','utf8'));
  assert.deepEqual(pkg.contributes.views.xedoc.map((view:{id:string})=>view.id),['xedoc.chats','xedoc.mcp']);
  assert.equal(pkg.contributes.views.xedoc[1].visibility,'hidden'); assert.ok(!pkg.contributes.views.xedoc[1].when);
  for(const command of ['xedoc.mcpRefresh','xedoc.mcpOpenPanel']) assert.ok(pkg.contributes.menus['view/title'].some((row:{command:string;when:string})=>row.command===command&&row.when==='view == xedoc.mcp'));
  assert.equal(pkg.contributes.configuration.properties['xedoc.defaultReasoningEffort'].default,'medium');
  assert.equal(pkg.contributes.configuration.properties['xedoc.defaultMode'].default,'read-only');
});

test('restored steps popup offers two descriptive choices and checks the effective view',()=>{
 const html=popupContent('steps',{state:designChat(),models:designModels,stepsView:'detailed'});
 assert.equal((html.match(/data-popup-choice="steps"/g)??[]).length,2);assert.ok(html.includes('Brief'));assert.ok(html.includes('Detailed'));assert.match(html,/aria-checked="true"[^>]*data-popup-choice="steps" data-value="detailed"/);
});
