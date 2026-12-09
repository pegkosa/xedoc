import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { AppServerClient } from '../src/backend/rpc';
import { maxSubAgents, subAgentArgs, effectiveSubAgentLimit, offerSubAgentRestart, restartForSubAgents, RESTART_CODEX_NOW, type MaxSubAgents } from '../src/backend/subAgents';
import { accountContent } from '../src/ui/accountContent';

test('Max sub-agents accepts exactly Codex default or 1–12 and reaches the child process as a startup override', async () => {
  const setting = JSON.parse(readFileSync('package.json','utf8')).contributes.configuration.properties['xedoc.maxSubAgents'];
  assert.equal(setting.default,'Codex default'); assert.deepEqual(setting.enum,['Codex default',...Array.from({length:12},(_,i)=>i+1)]);
  for (const invalid of [null,'3','',0,13,1.5,true,{},NaN]) assert.throws(()=>maxSubAgents(invalid),/1 to 12/);
  for (const value of ['Codex default',1,3,12] as MaxSubAgents[]) {
    const client = new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'inspect-startup',...subAgentArgs(value)]});
    try {
      const args = JSON.parse((await client.start()).userAgent) as string[];
      assert.ok(args.includes('forced_login_method="api"'));
      const overrides=args.filter(value=>value.startsWith('agents.'));
      assert.deepEqual(overrides,value==='Codex default'?[]:[`agents.max_concurrent_threads_per_session=${value}`]);
      assert.ok(!args.some(value=>value.includes('max_depth')));
    } finally { await client.shutdown(); }
  }
});
test('effective limits come from the server, retaining its default and values outside the UI range', () => {
  assert.equal(effectiveSubAgentLimit({}),null);
  assert.equal(effectiveSubAgentLimit({agents:{max_concurrent_threads_per_session:3}}),3);
  assert.equal(effectiveSubAgentLimit({agents:{max_threads:4}}),4);
  assert.equal(effectiveSubAgentLimit({agents:{max_concurrent_threads_per_session:24}}),24);
  assert.throws(()=>effectiveSubAgentLimit({agents:{max_concurrent_threads_per_session:'3'}}));
});
test('changing the limit offers restart; dismissal keeps Codex running and accepting restarts an idle backend', async () => {
  const calls: string[]=[];
  const actions={running:()=>false,confirm:async()=>{calls.push('confirm');return true;},restart:async()=>{calls.push('restart');}};
  await offerSubAgentRestart({...actions,offer:async()=>{calls.push('offer');return undefined;}});
  assert.deepEqual(calls,['offer']); calls.length=0;
  await offerSubAgentRestart({...actions,offer:async()=>{calls.push('offer');return RESTART_CODEX_NOW;}});
  assert.deepEqual(calls,['offer','restart']);
});
test('restart checks running chats after the offer, requires confirmation, and cancelling preserves running turns', async () => {
  let running=false; let restarted=0; let confirmed=0; let accept=false;
  const actions={running:()=>running,confirm:async()=>{confirmed++;return accept;},restart:async()=>{restarted++;}};
  await offerSubAgentRestart({...actions,offer:async()=>{running=true;return RESTART_CODEX_NOW;}});
  assert.equal(confirmed,1); assert.equal(restarted,0);
  accept=true; await restartForSubAgents(actions); assert.equal(confirmed,2); assert.equal(restarted,1);
});
test('Account program card offers all limits, the cost/load note, effective value and a pending restart action', () => {
  const details={home:'/test',configured:0,running:0,maxSubAgents:3 as MaxSubAgents};
  const html=accountContent({subAgentLimit:6}, {...details,subAgentRestartRequired:true});
  assert.ok(html.includes('Sub-agents at the same time:'));
  assert.ok(html.includes('<option value="3" selected>3</option>'));
  assert.ok(html.includes('More sub-agents = faster on big tasks, but more cost and PC load'));
  assert.ok(html.includes('Effective now: 6 · Restart required'));
  assert.ok(html.includes('data-action="restartForSubAgents"'));
  const defaults=accountContent({subAgentLimit:null},{...details,maxSubAgents:'Codex default'});
  assert.ok(defaults.includes('<option value="Codex default" selected>Codex default</option>'));
  assert.ok(defaults.includes('Effective now: Codex default (numeric limit not reported)'));
  assert.ok(!defaults.includes('data-action="restartForSubAgents"'));
  assert.ok(accountContent({},details).includes('Unavailable until Codex connects'));
});
