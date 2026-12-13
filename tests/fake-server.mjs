import { createInterface } from 'node:readline';
import {readFileSync,writeFileSync,renameSync,existsSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';

const mode = process.argv[2] ?? 'normal';
let initialized = false;
let nextFrameAt = 0;
const send = value => {
  const frame = JSON.stringify(value) + '\n';
  if (mode !== 'workflow-ui') { process.stdout.write(frame); return; }
  nextFrameAt = Math.max(Date.now(), nextFrameAt) + Number(process.env.XEDOC_FIXTURE_FRAME_MS??80);
  setTimeout(() => process.stdout.write(frame), nextFrameAt - Date.now());
};
createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if(mode==='workflow-ui'&&process.env.CODEX_HOME?.startsWith('/tmp/xedoc-interaction-')){let overrides={};try{overrides=JSON.parse(readFileSync(join(process.env.CODEX_HOME,'fixture-overrides.json'),'utf8'));}catch{/* No scenario override. */}const once=overrides.errorsOnce?.[request.method],failure=overrides.errors?.[request.method]??once;if(failure){if(once){delete overrides.errorsOnce[request.method];writeFileSync(join(process.env.CODEX_HOME,'fixture-overrides.json'),JSON.stringify(overrides));}send({id:request.id,error:{code:-32000,message:failure}});return;}}
  if (request.method === 'initialize') {
    if (mode === 'startup-hang') return;
    if (mode === 'malformed') { process.stdout.write('not-json\n'); return; }
    send({ id: request.id, result: { userAgent: mode === 'inspect-startup' ? JSON.stringify(process.argv.slice(2)) : 'fake', codexHome: process.env.CODEX_HOME ?? '/fake', platformFamily: 'unix', platformOs: 'linux' } });
  } else if (request.method === 'initialized') initialized = true;
  else if (mode.startsWith('workflow') && workflow(request)) {persistFixture();return;}
  else if (request.method === 'thread/list') {
    if (!initialized) { send({ id: request.id, error: { code: -32000, message: 'Missing initialized' } }); return; }
    if (mode === 'hang') return;
    if (mode === 'crash') { process.exit(7); return; }
    if (mode === 'malformed-tail') { process.stdout.write('not-json\n' + JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 'turn', itemId: 'answer', delta: 'stale' } }) + '\n'); return; }
    if (mode === 'rpc-error') { send({ id: request.id, error: { code: -32602, message: 'Bad params', data: { field: 'limit' } } }); return; }
    if (mode === 'reverse') {
      setTimeout(() => send({ id: request.id, result: { data: [], nextCursor: String(request.params.limit), backwardsCursor: null } }), request.params.limit === 1 ? 40 : 0);
      return;
    }
    send({ id: request.id, result: { data: [], nextCursor: null, backwardsCursor: null } });
    if (mode === 'approval') send({ id: 'approval-1', method: 'item/fileChange/requestApproval', params: { threadId: 'thread', turnId: 'turn', itemId: 'patch', startedAtMs: 1, reason: 'Please review' } });
    if (mode === 'unsupported') send({ id: 77, method: 'future/request', params: {} });
    if (mode === 'unicode') {
      const frame = Buffer.from(JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 'turn', itemId: 'message', delta: 'hello 🌍' } }) + '\n');
      const offset = frame.indexOf(Buffer.from('🌍')) + 2;
      process.stdout.write(frame.subarray(0, offset));
      setTimeout(() => process.stdout.write(frame.subarray(offset)), 10);
    }
  } else if ('result' in request || 'error' in request) {
    send({ method: 'fake/reply', params: request });
    const pending = pendingElicitations.get(request.id);
    if (pending) { pendingElicitations.delete(request.id); currentThread = pending.threadId; notify('turn/completed', { turn: turn(pending.turnId, 'completed') }); }
  }
});

const thread = { id: 'thread', sessionId: 'thread', forkedFromId: null, parentThreadId: null, preview: 'Saved request', ephemeral: false, section: null, sectionEnteredAt: null, projectId: null, historyMode: 'legacy', modelProvider: 'fake', model: 'fake-model', reasoningEffort: 'low', createdAt: 1, updatedAt: 2, recencyAt: null, status: { type: 'idle' }, path: null, cwd: '/workspace', cliVersion: 'fake', originator: 'xedoc', source: 'appServer', threadSource: null, agentNickname: null, agentRole: null, gitInfo: null, name: null, turns: [] };
const turn = (id, status = 'inProgress', items = []) => ({ id, rootTurnId: null, items, itemsView: 'full', status, error: null, startedAt: 1, completedAt: status === 'inProgress' ? null : 2, durationMs: null });
const assistant = (id, text) => ({ type: 'agentMessage', id, text, moderation: null, phase: null, memoryCitation: null, delivery: null, questions: null });
let currentThread = 'thread';
const histories=new Map();
const notify = (method, params) => {
 if((mode==='workflow-m3'||mode==='workflow-ui')){const list=histories.get(currentThread)??[];const id=params.turnId??params.turn?.id;let entry=list.find(turn=>turn.id===id);if(method==='turn/started'){entry={...params.turn,items:[]};list.push(entry);}if(entry&&(method==='item/started'||method==='item/completed')){const index=entry.items.findIndex(item=>item.id===params.item.id);if(index<0)entry.items.push(params.item);else entry.items[index]=params.item;}if(entry&&method==='turn/completed')Object.assign(entry,{...params.turn,items:entry.items});histories.set(currentThread,list);}
 send({ method, params: { threadId: currentThread, ...(method === 'item/started' ? { startedAtMs: 1 } : method === 'item/completed' ? { completedAtMs: 2 } : {}), ...params } });};
const effective = { thread, model: 'fake-model', modelProvider: 'fake', serviceTier: null, disabledPluginIds: [], cwd: '/workspace', instructionSources: [], approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: { type: 'readOnly', networkAccess: false }, reasoningEffort: 'low' };
let turnCount = 0;
let lastReviewer = 'user';
let threadCount = 0;
const activeTurns = new Map();
// Turns that are still running (wait / slow) accept turn/steer, like codex 0.173.0.
const steerableTurns = new Set();let steerCount = 0;
const sessions = new Map();
let signedIn = mode !== 'workflow-no-account';
const codexPinnedId = '01984de2-8f74-7c91-a3b2-5c5e937cf318';
const sections = new Map([[codexPinnedId, { id: codexPinnedId, name: 'Pinned', appearance: null }]]); const archivedIds = new Set(); const deletedIds = new Set(); const sectionOrder = new Map();
let nextSection = 0; let nextFork = 0;
let mcpSignedIn = false;
const pendingElicitations = new Map();
const backgroundTerminals = new Map();
// Only the isolated browser harness enables persistence; never use a user's home.
const FIXTURE_SKILLS = [
  { name: 'release-notes', description: 'Write release notes from the git log', shortDescription: 'Write release notes', path: '/fake/home/skills/release-notes/SKILL.md', scope: 'user', enabled: true, pluginId: null },
  { name: 'skill-creator', description: 'Create or update a skill', path: '/fake/home/skills/.system/skill-creator/SKILL.md', scope: 'system', enabled: true, pluginId: null },
];
const trustedHooks = new Map();
function fixtureHooks() {
  let wanted = false; try { wanted = JSON.parse(readFileSync(join(process.env.CODEX_HOME ?? '/nonexistent', 'fixture-overrides.json'), 'utf8')).hooks === true; } catch { /* no hooks */ }
  if (!wanted) return [];
  return [['stop', 'echo answer finished >> hooks.log'], ['preToolUse', 'python3 check_tool.py']].map(([eventName, command], index) => {
    const key = `${process.env.CODEX_HOME ?? '/fake'}/hooks.json:${eventName}:0:0`, currentHash = `sha256:fixture-${index}`;
    return { key, eventName, handlerType: 'command', command, async: false, matcher: null, timeoutSec: 600, statusMessage: null, additionalContextLimit: null, sourcePath: `${process.env.CODEX_HOME ?? '/fake'}/hooks.json`, source: 'user', pluginId: null, environmentId: null, displayOrder: index, enabled: true, isManaged: false, currentHash, trustStatus: trustedHooks.get(key) === currentHash ? 'trusted' : 'untrusted' };
  });
}
/** A trusted "stop" hook runs at the end of every answer, like codex 0.173.0 (hook/started + hook/completed with the turn id). */
function fixtureHookRun(turnId) {
  for (const hook of fixtureHooks().filter(item => item.trustStatus === 'trusted' && item.eventName === 'stop')) {
    const run = status => ({ id: `hook-${turnId}`, eventName: 'stop', handlerType: 'command', executionMode: 'sync', scope: 'turn', sourcePath: hook.sourcePath, source: 'user', displayOrder: 0, status, statusMessage: null, startedAt: 1, completedAt: status === 'running' ? null : 2, durationMs: status === 'running' ? null : 5, entries: [] });
    notify('hook/started', { turnId, run: run('running') }); notify('hook/completed', { turnId, run: run('completed') });
  }
}
const fixturePath=process.env.XEDOC_FIXTURE_PERSIST==='true'&&process.env.CODEX_HOME?.startsWith('/tmp/xedoc-interaction-')?join(process.env.CODEX_HOME,'fixture-state.json'):undefined;
if(fixturePath){try{const saved=JSON.parse(readFileSync(fixturePath,'utf8'));for(const [target,source]of [[sessions,saved.sessions],[histories,saved.histories],[sections,saved.sections],[sectionOrder,saved.sectionOrder]]){target.clear();for(const [key,value]of source)target.set(key,value);}for(const id of saved.archivedIds)archivedIds.add(id);for(const id of saved.deletedIds)deletedIds.add(id);threadCount=saved.threadCount;turnCount=saved.turnCount;nextSection=saved.nextSection;nextFork=saved.nextFork;signedIn=saved.signedIn;mcpSignedIn=saved.mcpSignedIn??false;}catch{/* First process in an isolated profile. */}}
function persistFixture(){if(fixturePath){writeFileSync(fixturePath+'.tmp',JSON.stringify({sessions:[...sessions],histories:[...histories],sections:[...sections],sectionOrder:[...sectionOrder],archivedIds:[...archivedIds],deletedIds:[...deletedIds],threadCount,turnCount,nextSection,nextFork,signedIn,mcpSignedIn}));renameSync(fixturePath+'.tmp',fixturePath);}}
// CLI 0.173.0 restores a turn abandoned by process shutdown as interrupted.
// Verified by test:restart with the real server and a held loopback stream.
if(fixturePath)for(const turns of histories.values())for(const turn of turns)if(turn.status==='inProgress'){turn.status='interrupted';turn.completedAt=2;}
// Demo chats for screenshots (fixture-overrides.json "demo"): current times and an optional model name ("demoModel").
const fixtureOverrides = () => { try { return JSON.parse(readFileSync(join(process.env.CODEX_HOME ?? '/nonexistent', 'fixture-overrides.json'), 'utf8')); } catch { return {}; } };
const demoTimes = () => { if (!fixtureOverrides().demo) return {}; const now = Math.floor(Date.now() / 1000); return { createdAt: now, updatedAt: now }; };
function record(id) {
  if (!sessions.has(id)) sessions.set(id, { ...effective, cwd: id === 'other' ? '/elsewhere' : '/workspace', thread: { ...thread, id, cwd: id === 'other' ? '/elsewhere' : '/workspace' } });
  return sessions.get(id);
}
function allRecords() {
  const values = new Map([['thread', sessions.get('thread')?.thread ?? thread], ['other', sessions.get('other')?.thread ?? { ...thread, id: 'other', cwd: '/elsewhere' }]]);
  for (const [id, session] of sessions) values.set(id, session.thread);
  return [...values.values()].filter(thread => !deletedIds.has(thread.id));
}

function workflow(request) {
  const reply = result => send({ id: request.id, result });
  if (!request.method) return false;
  if (mode === 'workflow-mcp-global' && request.method.startsWith('mcpServer') && request.params?.threadId) { send({id:request.id,error:{code:-32602,message:'thread not found: closed-chat'}}); return true; }
  currentThread = request.params?.threadId ?? 'thread';
  if (request.method === 'configRequirements/read') { reply({ requirements: null, supportsIndependentSpeedModes: null }); }
  // 0.7.1: skills, hooks and hook trust like codex 0.173.0 (shapes from its generated protocol). Hooks exist only when a test asks for them.
  else if (request.method === 'skills/list') reply({ data: (request.params?.cwds?.length ? request.params.cwds : ['/fake']).map(cwd => ({ cwd, skills: FIXTURE_SKILLS, errors: [] })) });
  else if (request.method === 'hooks/list') reply({ data: (request.params?.cwds?.length ? request.params.cwds : ['/fake']).map(cwd => ({ cwd, hooks: fixtureHooks(), warnings: [], errors: [] })) });
  else if (request.method === 'config/batchWrite') { for (const edit of request.params?.edits ?? []) if (edit.keyPath === 'hooks.state' && edit.value && typeof edit.value === 'object') for (const [key, value] of Object.entries(edit.value)) trustedHooks.set(key, value?.trusted_hash); reply({ status: 'ok', version: String(trustedHooks.size), filePath: (process.env.CODEX_HOME ?? '/fake') + '/config.toml', overriddenMetadata: null }); }
  else if (request.method === 'config/read') { let mcp_servers; try { mcp_servers = JSON.parse(readFileSync(join(process.env.CODEX_HOME ?? '/nonexistent', 'fixture-overrides.json'), 'utf8')).mcpConfig; } catch { /* no MCP settings */ } reply({ config: { agents: { max_concurrent_threads_per_session: Number(process.argv.find(value=>value.startsWith('agents.max_concurrent_threads_per_session='))?.split('=')[1]??4) }, ...(mcp_servers ? { mcp_servers } : {}) }, origins: {}, layers: null }); }
  else if (request.method === 'account/read') {
    reply({ account: signedIn ? { type: 'apiKey' } : null, userId: null, requiresOpenaiAuth: true });
  } else if (request.method === 'account/login/start') {
    if (request.params.type !== 'apiKey') throw new Error('Only API-key login is supported');
    if (mode === 'workflow-account-error') {
      process.stderr.write(request.params.apiKey + '\n');
      send({ id: request.id, error: { code: -32602, message: 'Invalid key ' + request.params.apiKey } });
    } else { signedIn = true; reply({ type: 'apiKey' }); }
  } else if (request.method === 'account/logout') { signedIn = false; reply({}); }
  else if (request.method === 'account/usage/read') reply({ summary: { lifetimeTokens: 42, peakDailyTokens: 42, longestRunningTurnSec: null, currentStreakDays: null, longestStreakDays: null }, dailyUsageBuckets: [{ startDate: new Date().toISOString().slice(0, 10), tokens: 42 }] });
  else if (request.method === 'account/rateLimits/read') send({ id: request.id, error: { code: -32000, message: 'API-key plan limits unavailable' } });
  else if (request.method === 'mcpServerStatus/list') {const respond=value=>{let lateNoise=[];if(mode==='workflow-ui'&&process.env.CODEX_HOME?.startsWith('/tmp/xedoc-interaction-')){let scenario={};try{scenario=JSON.parse(readFileSync(join(process.env.CODEX_HOME,'fixture-overrides.json'),'utf8'));}catch{/* Default catalog. */}if(scenario.mcpEmpty)value.data=[];else {if(scenario.mcpServers)value.data=scenario.mcpServers.map(item=>({...value.data[0],...item}));for(const item of value.data){Object.assign(item,scenario.mcp??{});if(request.params?.serverName&&scenario.mcpTestError)item.toolsError=scenario.mcpTestError;}if(request.params?.serverName){if(scenario.mcpLiveFailure)notify('mcpServer/startupStatus/updated',{threadId:'thread',name:request.params.serverName,environmentId:null,status:'failed',error:scenario.mcpLiveFailure,failureReason:null});if(scenario.mcpLateProbeNoise)lateNoise=value.data.map(item=>item.name);if(scenario.mcpProbeNoise)for(const status of ['starting','ready'])for(const item of value.data)notify('mcpServer/startupStatus/updated',{threadId:null,name:item.name,environmentId:null,status,error:null,failureReason:null});value.data=value.data.filter(item=>item.name===request.params.serverName);for(const item of value.data)item.runtimeStatus=null;}}}if(mode==='workflow-mcp-test-delay')setTimeout(()=>reply(value),40);else reply(value);for(const status of ['starting','ready'])for(const name of lateNoise)notify('mcpServer/startupStatus/updated',{threadId:null,name,environmentId:null,status,error:null,failureReason:null});};respond({ data: [{ name: 'fake-server', environmentId: null, runtimeStatus: null, pluginId: null, httpOrigin: 'https://example.test', serverInfo: {name:'fake-server',version:'1.0.0',title:null,description:null,icons:null,websiteUrl:null}, serverCapabilities: null, toolListMeta: null, tools: { read: { name: 'read', title: 'Read resource', description: 'Simulated resource reader', inputSchema: { type: 'object', properties: {} } } }, toolsError: mode==='workflow-mcp-test-error'&&request.params?.serverName?'Simulated startup failure':null, resources: request.params?.detail==='toolsAndAuthOnly'?[]:[{ name: 'README', uri: 'fake://readme' }], resourceTemplates: [{ name: 'Entry', uriTemplate: 'fake://entry/{id}' }], authStatus: mcpSignedIn ? 'oAuth' : 'notLoggedIn' }], nextCursor: null }); }
  else if (request.method === 'config/mcpServer/reload') { notify('mcpServer/startupStatus/updated', { threadId: null, name: 'fake-server', environmentId: null, status: 'starting', error: null, failureReason: null }); reply({}); notify('mcpServer/startupStatus/updated', { threadId: null, name: 'fake-server', environmentId: null, status: 'ready', error: null, failureReason: null }); }
  else if (request.method === 'mcpServer/oauth/login') {
    mcpSignedIn = mode !== 'workflow-mcp-oauth-error';
    notify('mcpServer/oauthLogin/completed', { name: 'fake-server', threadId: request.params.threadId ?? null, loginId: 'fake-login', success: mcpSignedIn, ...(mcpSignedIn ? {} : { error: 'Simulated sign-in failure' }) });
    reply({ authorizationUrl: 'https://example.test/mcp-oauth', loginId: 'fake-login' });
  } else if (request.method === 'mcpServer/resource/read') reply({ contents: [{ uri: request.params.uri, mimeType: 'text/plain', text: 'Simulated MCP resource' }], originCallId: null });
  else if (request.method === 'threadSection/list') reply({ data: [...sections.values()], nextCursor: null });
  else if (request.method === 'threadSection/create') { const section = { id: `section-${++nextSection}`, name: request.params.name, appearance: request.params.appearance ?? null }; sections.set(section.id, section); reply({ section }); }
  else if (request.method === 'threadSection/update') {
    if (request.params.sectionId === codexPinnedId) { send({ id: request.id, error: { code: -32602, message: 'the built-in pinned section cannot be renamed' } }); return true; }
    const section = { ...sections.get(request.params.sectionId), name: request.params.name, ...(request.params.appearance === undefined ? {} : { appearance: request.params.appearance }) }; sections.set(section.id, section); for (const session of sessions.values()) if (session.thread.section?.id === section.id) session.thread.section = section; reply({ section });
  } else if (request.method === 'threadSection/delete') {
    if (request.params.sectionId === codexPinnedId) { send({ id: request.id, error: { code: -32602, message: 'the built-in pinned section cannot be deleted' } }); return true; }
    if (!sections.has(request.params.sectionId)) { send({ id: request.id, error: { code: -32602, message: 'thread section not found: ' + request.params.sectionId } }); return true; }
    sections.delete(request.params.sectionId); for (const session of sessions.values()) if (session.thread.section?.id === request.params.sectionId) session.thread.section = null; reply({});
  }
  else if (request.method === 'thread/section/move') {
    const { threadId, sectionId, beforeThreadId } = request.params;
    for (const [id, values] of sectionOrder) sectionOrder.set(id, values.filter(value => value !== threadId));
    record(threadId).thread.section = sections.get(sectionId) ?? null;
    if (sectionId) { const values = sectionOrder.get(sectionId) ?? []; const before = values.indexOf(beforeThreadId); values.splice(before < 0 ? values.length : before, 0, threadId); sectionOrder.set(sectionId, values); }
    notify('thread/section/changed', { threadId, sectionId }); reply({});
  } else if (request.method === 'thread/name/set') { record(currentThread).thread.name = request.params.name; notify('thread/name/updated', { threadName: request.params.name }); reply({}); }
  else if (request.method === 'thread/archive') { archivedIds.add(currentThread); notify('thread/archived', {}); reply({}); }
  else if (request.method === 'thread/unarchive') { archivedIds.delete(currentThread); notify('thread/unarchived', {}); reply({ thread: record(currentThread).thread }); }
  else if (request.method === 'thread/delete') {
    // Like codex 0.173.0: a chat cannot be deleted while a fork still uses its history.
    if ([...sessions.entries()].some(([id, session]) => !deletedIds.has(id) && session.thread?.forkedFromId === currentThread)) { send({ id: request.id, error: { code: -32600, message: `cannot delete thread ${currentThread}: forked history still references it` } }); return true; }
    deletedIds.add(currentThread); notify('thread/deleted', {}); reply({});
  }
  else if (request.method === 'thread/fork') { const id = `fork-${++nextFork}`; const session = { ...record(currentThread), thread: { ...record(currentThread).thread, id, forkedFromId: currentThread } }; sessions.set(id, session);if((mode==='workflow-m3'||mode==='workflow-ui')){const turns=histories.get(currentThread)??[];const end=request.params.lastTurnId?turns.findIndex(turn=>turn.id===request.params.lastTurnId)+1:turns.length;histories.set(id,structuredClone(turns.slice(0,end)));}reply(session); }
  else if (request.method === 'thread/list') {
    const folders = request.params.cwd;
    let extra=[];if(fixturePath){try{extra=JSON.parse(readFileSync(join(process.env.CODEX_HOME,'fixture-overrides.json'),'utf8')).extraThreads??[];}catch{/* No additional fixture records. */}}
    let listed = [...allRecords(),...extra.map(value=>({...thread,...value}))].filter(thread => archivedIds.has(thread.id) === !!request.params.archived && (request.params.sectionId === undefined || (thread.section?.id ?? null) === request.params.sectionId) && (!folders || (Array.isArray(folders) ? folders.includes(thread.cwd) : folders === thread.cwd)) && (!request.params.searchTerm || (thread.name ?? thread.preview).toLowerCase().includes(request.params.searchTerm.toLowerCase())));
    if (request.params.sortKey === 'section_position') listed.sort((a, b) => (a.section?.id ?? '').localeCompare(b.section?.id ?? '') || ((sectionOrder.get(a.section?.id)?.indexOf(a.id) ?? 0) - (sectionOrder.get(b.section?.id)?.indexOf(b.id) ?? 0)));
    const offset = Number(request.params.cursor ?? 0);
    reply({ data: listed.slice(offset, offset + 1), nextCursor: offset + 1 < listed.length ? String(offset + 1) : null, backwardsCursor: null });
  } else if (request.method === 'model/list') {
    const demoModel = fixtureOverrides().demoModel;
    const baseModel = { id: 'fake', model: demoModel ?? 'fake-model', displayName: demoModel ?? 'Fake model', description: 'Test', upgrade: null, upgradeInfo: null, availabilityNux: null, modelSpecialty: null, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Low' }], defaultReasoningEffort: 'low', inputModalities: ['text'], supportsPersonality: false, multiAgentVersion: null, additionalSpeedTiers: [], serviceTiers: [], defaultServiceTier: null, availableAccessPrograms: null, isDefault: true };
    reply({ data: [baseModel, { ...baseModel, id: 'balanced', model: 'balanced', displayName: 'Balanced model', isDefault: false, supportedReasoningEfforts: ['low','medium','high','xhigh'].map(reasoningEffort => ({ reasoningEffort, description: reasoningEffort })), defaultReasoningEffort: 'xhigh' }, { ...baseModel, id: 'xhigh-only', model: 'xhigh-only', displayName: 'High effort model', isDefault: false, supportedReasoningEfforts: ['high','xhigh'].map(reasoningEffort => ({ reasoningEffort, description: reasoningEffort })), defaultReasoningEffort: 'xhigh' }], nextCursor: null });
  } else if (request.method === 'thread/compact/start') {
    const id=`compact-${++turnCount}`;notify('turn/started',{turn:turn(id)});
    notify('thread/compacted',{turnId:id});notify('turn/completed',{turn:turn(id,'completed')});reply({});
  } else if (request.method === 'review/start') {
    if(request.params.target.type!=='uncommittedChanges'||request.params.delivery!=='inline')throw new Error('Incorrect review target');
    const id=`review-${++turnCount}`;notify('turn/started',{turn:turn(id)});
    const result=turn(id,'completed',[assistant('review-answer','Review finished: no simulated issues.')]);
    notify('turn/completed',{turn:result});reply({turn:result,reviewThreadId:currentThread});
  } else if (request.method === 'thread/backgroundTerminals/list') { // 0.8.0
    reply({ data: backgroundTerminals.get(request.params.threadId) ?? [], nextCursor: null });
  } else if (request.method === 'thread/backgroundTerminals/terminate') {
    const list = backgroundTerminals.get(request.params.threadId) ?? []; const found = list.some(item => item.processId === request.params.processId);
    backgroundTerminals.set(request.params.threadId, list.filter(item => item.processId !== request.params.processId)); reply({ terminated: found });
  } else if (request.method === 'thread/start') {
    if (request.params.baseInstructions) throw new Error('Base instructions must stay intact');
    if (!request.params.developerInstructions?.startsWith('You are Xedoc, an AI assistant inside VS Code.')) throw new Error('Xedoc identity is missing');
    currentThread = ++threadCount === 1 ? 'thread' : `thread-${threadCount}`;
    const cwd = request.params.cwd ?? '/workspace';
    const sandbox = request.params.sandbox === 'danger-full-access' ? { type: 'dangerFullAccess' } : request.params.sandbox === 'workspace-write' ? { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false } : { type: 'readOnly', networkAccess: false };
    if(sandbox.type==='workspaceWrite'&&request.params.config?.sandbox_workspace_write){const config=request.params.config.sandbox_workspace_write;sandbox.writableRoots=config.writable_roots??sandbox.writableRoots;sandbox.networkAccess=config.network_access??sandbox.networkAccess;sandbox.excludeTmpdirEnvVar=config.exclude_tmpdir_env_var??sandbox.excludeTmpdirEnvVar;sandbox.excludeSlashTmp=config.exclude_slash_tmp??sandbox.excludeSlashTmp;}
    // Exercise the reported sticky reviewer when an incomplete config layer is reused.
    const reviewer = mode === 'workflow-reviewer-leak' && request.params.approvalsReviewer === 'user' ? request.params.config?.approvals_reviewer ?? lastReviewer : request.params.approvalsReviewer ?? 'user';
    lastReviewer = reviewer;
    const session = { ...effective, model: request.params.model ?? effective.model, reasoningEffort: request.params.config?.model_reasoning_effort ?? effective.reasoningEffort, cwd, thread: { ...thread, id: currentThread, cwd,preview:'',threadSource:request.params.threadSource??null, ...demoTimes() }, sandbox, approvalPolicy: request.params.approvalPolicy ?? 'on-request', approvalsReviewer: mode === 'workflow-bad-start-mode' ? 'auto_review' : reviewer };
    sessions.set(currentThread, session); reply(session);
  } else if(request.method==='thread/read'){
    let scenario={};if(fixturePath)try{scenario=JSON.parse(readFileSync(join(process.env.CODEX_HOME,'fixture-overrides.json'),'utf8'));}catch{/* Saved records only. */}
    reply({thread:{...(sessions.get(currentThread)?.thread??{...thread,id:currentThread}),...scenario.extraThreads?.find(thread=>thread.id===currentThread),turns:request.params.includeTurns?(histories.get(currentThread)??scenario.histories?.[currentThread]??[]):[]}});
  } else if (request.method === 'thread/resume') {
    const saved = sessions.get(currentThread) ?? { ...effective, thread: { ...thread, id: currentThread, cwd: currentThread === 'other' ? '/elsewhere' : '/workspace' }, cwd: currentThread === 'other' ? '/elsewhere' : '/workspace' };
    reply({ ...saved, approvalsReviewer: mode === 'workflow-custom-mode' ? 'auto_review' : saved.approvalsReviewer, reasoningEffort: mode === 'workflow-unset-effort' ? null : saved.reasoningEffort, collaborationMode: null, turnsBackwardsCursor: null, itemsBackwardsCursor: null });
    if(request.params.excludeTurns===false&&saved.tokenUsage)notify('thread/tokenUsage/updated',{turnId:(histories.get(currentThread)??[]).at(-1)?.id??'prior',tokenUsage:saved.tokenUsage});
  }
  else if(request.method==='thread/revert'){const turns=histories.get(currentThread)??[];histories.set(currentThread,turns.slice(0,turns.findIndex(turn=>turn.id===request.params.beforeTurnId)));reply({thread:record(currentThread).thread,turnsBackwardsCursor:null,itemsBackwardsCursor:null});}
  else if (request.method === 'thread/turns/list') {
    if((mode==='workflow-m3'||mode==='workflow-ui')){let scenario={};if(fixturePath)try{scenario=JSON.parse(readFileSync(join(process.env.CODEX_HOME,'fixture-overrides.json'),'utf8'));}catch{/* Saved records only. */}reply({data:scenario.histories?.[currentThread]??histories.get(currentThread)??[],nextCursor:null,backwardsCursor:null});return true;}
    if (mode === 'workflow-items') {
      reply({ data: [{ ...turn('history'), itemsView: 'summary' }], nextCursor: null, backwardsCursor: null });
    } else if (mode === 'workflow-history') {
      const p = { turnId: 'history', itemId: 'answer', delta: 'Before' };
      notify('item/agentMessage/delta', p);
      // One chunk intentionally contains a delta before the response and another
      // after it, so the snapshot response boundary must be observed synchronously.
      const snapshot = { id: request.id, result: { data: [turn('history', 'inProgress', [assistant('answer', 'Before')])], nextCursor: null, backwardsCursor: null } };
      const delta = { method: 'item/agentMessage/delta', params: { ...p, threadId: 'thread', delta: ' after' } };
      process.stdout.write(JSON.stringify(snapshot) + '\n' + JSON.stringify(delta) + '\n');
    } else reply({ data: [turn('past', 'completed', [assistant('past-answer', 'Saved history')])], nextCursor: null, backwardsCursor: null });
  } else if (request.method === 'thread/items/list') {
    const secondPage = !!request.params.cursor;
    reply({ data: [{ turnId: 'history', item: assistant(secondPage ? 'second' : 'answer', secondPage ? 'Second saved item' : 'Before'), startedAtMs: 1, completedAtMs: null }], nextCursor: secondPage ? null : 'items-next', backwardsCursor: null });
    if (!secondPage) notify('item/agentMessage/delta', { turnId: 'history', itemId: 'answer', delta: ' after' });
  } else if (request.method === 'turn/start') {
    if (!request.params.effort) throw new Error('Every Xedoc turn must send an explicit reasoning effort');
    const saved = record(currentThread);
    Object.assign(saved, { sandbox: request.params.sandboxPolicy ?? saved.sandbox, approvalPolicy: request.params.approvalPolicy ?? saved.approvalPolicy, approvalsReviewer: request.params.approvalsReviewer ?? saved.approvalsReviewer, model: request.params.model ?? saved.model, reasoningEffort: request.params.effort });
    const text = request.params.input.find(item=>item.type==='text')?.text??'';
    // Demo chats for screenshots: fixture-overrides.json "demo" = { "<message>": { answer, commands: [{command, output}], files: [{path, diff}] } }.
    let demo; try { demo = JSON.parse(readFileSync(join(process.env.CODEX_HOME ?? '/nonexistent', 'fixture-overrides.json'), 'utf8')).demo?.[text]; } catch { /* no demo chats */ }
    if (text.startsWith('mode:')) {
      const mode = text.slice(5);
      const expected = mode === 'full-access' ? ['dangerFullAccess', 'never', 'user'] : mode === 'auto' ? ['workspaceWrite', 'on-request', 'auto_review'] : mode === 'write' ? ['workspaceWrite', 'on-request', 'user'] : ['readOnly', 'on-request', 'user'];
      if (request.params.sandboxPolicy.type !== expected[0] || request.params.approvalPolicy !== expected[1] || request.params.approvalsReviewer !== expected[2]) { send({ id: request.id, error: { code: -32602, message: 'Incorrect mode parameters' } }); return true; }
    }
    if(!saved.thread.preview)saved.thread.preview=request.params.input.map(input=>input.text??input.name??'[Image]').join(' ');
    const id = `turn-${++turnCount}`;
    activeTurns.set(currentThread, id);
    notify('turn/started', { turn: turn(id) });
    notify('item/started', { turnId: id, item: { type: 'userMessage', id: 'user', clientId: null, content: request.params.input } });
    if (text === 'crash') { process.exit(8); return true; }
    if (text === 'mcp-hold') {
      // An MCP tool call that runs for about a second (0.5.6 "In use").
      const threadId = currentThread; reply({ turn: turn(id) });
      const item = { type: 'mcpToolCall', id: 'mcp-hold', server: 'fake-server', environmentId: null, tool: 'read', status: 'inProgress', arguments: { path: 'README.md' }, appContext: null, mcpAppUi: null, pluginId: null, readOnlyHint: true, result: null, error: null, durationMs: null };
      notify('item/started', { turnId: id, item });
      setTimeout(() => { const previous = currentThread; currentThread = threadId; notify('item/completed', { turnId: id, item: { ...item, status: 'completed', result: { content: [{ type: 'text', text: 'Simulated result' }], structuredContent: null, _meta: null } } }); notify('item/completed', { turnId: id, item: assistant('answer', 'Read it') }); notify('turn/completed', { turn: turn(id, 'completed') }); currentThread = previous; }, 1200);
      return true;
    }
    if (text === 'background-command') { // 0.8.0: Codex moves a long command into the background; the answer ends, the command runs on
      const item = { type: 'commandExecution', id: 'bg', command: 'npm run watch', cwd: request.params.cwd ?? '/workspace', pluginId: null, scriptPath: null, processId: '7', source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
      backgroundTerminals.set(currentThread, [{ itemId: 'bg', processId: '7', command: 'npm run watch', cwd: item.cwd, osPid: null, cpuPercent: null, rssKb: null }]);
      notify('item/started', { turnId: id, item });
      notify('item/completed', { turnId: id, item: { ...item, status: 'completed', aggregatedOutput: 'Process running with session ID 7\n', exitCode: null, durationMs: 1000 } });
    }
    if (text === 'agents-run' || demo?.agentsRun) { // 0.8.0: two agents that run for a while (Agents pill and list)
      const threadId = currentThread; reply({ turn: turn(id) });
      const agent = (n, kind) => ({ type: 'subAgentActivity', id: `agent-${n}-${kind}`, kind, agentThreadId: `agent-thread-${n}`, agentPath: `/root/${n === 1 ? 'explorer' : 'reviewer'}`, model: 'fake-model', reasoningEffort: null });
      for (const n of [1, 2]) notify('item/completed', { turnId: id, item: { type: 'collabAgentToolCall', id: `spawn-${n}`, tool: 'spawnAgent', status: 'completed', senderThreadId: threadId, receiverThreadIds: [`agent-thread-${n}`], prompt: n === 1 ? 'Review the routes in src/routes and list risky handlers.' : 'Check the validation rules against the README.', model: 'fake-model', reasoningEffort: null, agentsStates: {} } });
      for (const n of [1, 2]) notify('item/completed', { turnId: id, item: agent(n, 'started') });
      if (demo?.longCommand) notify('item/started', { turnId: id, item: { type: 'commandExecution', id: 'tests', command: 'npm test', cwd: request.params.cwd ?? '/workspace', pluginId: null, scriptPath: null, processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null } });
      setTimeout(() => { const previous = currentThread; currentThread = threadId; for (const n of [1, 2]) notify('item/completed', { turnId: id, item: agent(n, 'completed') }); currentThread = previous; send({ method: 'turn/completed', params: { threadId, turn: turn(id, 'completed') } }); }, demo?.agentsRun ? 60000 : 2500);
      return true;
    }
    if (text === 'long-command' || demo?.longCommand) { // 0.8.0: a command that runs for a while (Tasks badge and list)
      const threadId = currentThread; reply({ turn: turn(id) });
      const item = { type: 'commandExecution', id: 'long', command: 'npm test', cwd: request.params.cwd ?? '/workspace', pluginId: null, scriptPath: null, processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
      notify('item/started', { turnId: id, item });
      setTimeout(() => { const previous = currentThread; currentThread = threadId; notify('item/completed', { turnId: id, item: { ...item, status: 'completed', aggregatedOutput: '296 passed\n', exitCode: 0, durationMs: 2500 } }); currentThread = previous; send({ method: 'turn/completed', params: { threadId, turn: turn(id, 'completed') } }); }, demo?.longCommand ? 60000 : 2500);
      return true;
    }
    if (text === 'wait' || text === 'slow' || text === 'nosteer' || text === 'slow-nosteer') {
      // *-nosteer = a run Codex cannot steer (review / compact): messages sent during it are queued.
      const threadId = currentThread; if (!text.includes('nosteer')) steerableTurns.add(id); reply({ turn: turn(id) });
      if (text === 'slow' || text === 'slow-nosteer') {
        const complete=()=>{steerableTurns.delete(id);
          { const previous = currentThread; currentThread = threadId; fixtureHookRun(id); currentThread = previous; }
          send({ method: 'turn/completed', params: { threadId, turn: turn(id, 'completed') } });};
        let hold=false;if(fixturePath){try{hold=JSON.parse(readFileSync(join(process.env.CODEX_HOME,'fixture-overrides.json'),'utf8')).holdSlow===true;}catch{/* Default completion timing. */}}
        if(hold){const release=join(process.env.CODEX_HOME,'complete-slow.fixture');const timer=setInterval(()=>{if(existsSync(release)){clearInterval(timer);unlinkSync(release);complete();}},5);}else setTimeout(complete,50);
      }
      return true;
    }
    const answer = demo?.answer ?? (text==='tasks'?'Choose the next steps:\n\n- [ ] Add tests\n- [ ] Release':text==='secrets'?'PRIVATE_SECRET password=fixture-password sk-fixture12345678901234567890':request.params.collaborationMode?.mode==='plan'?'## Fixture plan\n\n1. Inspect the files.\n2. Make the approved change.':text === 'markdown' ? '# Markdown preview\n\n| One | Two |\n|---|---|\n| A | B |\n\n- List item\n\n```ts\nconst greeting = "hello";\n```\n\n<img src=x onerror=alert(1)>\n\n[file](README.md:1)' : 'Hello world');
    notify('item/agentMessage/delta', { turnId: id, itemId: 'answer', delta: answer.slice(0, 6) });
    notify('item/agentMessage/delta', { turnId: id, itemId: 'answer', delta: answer.slice(6) });
    notify('item/reasoning/summaryTextDelta', { turnId: id, itemId: 'reason', summaryIndex: 0, delta: 'A short summary' });
    const tokens = { totalTokens: turnCount * 100, inputTokens: turnCount * 80, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: turnCount * 20, reasoningOutputTokens: 0 };
    saved.tokenUsage={total:tokens,last:{...tokens,totalTokens:100,inputTokens:80,outputTokens:20},modelContextWindow:10000};notify('thread/tokenUsage/updated',{turnId:id,tokenUsage:saved.tokenUsage});
    if(mode==='workflow-ui'&&text==='patch'&&saved.cwd.startsWith('/tmp/xedoc-interaction-'))writeFileSync(join(saved.cwd,'example.txt'),'after\n');
    if (text === 'patch') notify('item/completed', { turnId: id, item: { type: 'fileChange', id: 'patch', status: 'completed', changes: [{ path: saved.cwd ? join(saved.cwd, 'example.txt') : 'example.txt', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-before\n+after\n' }] } });
    if (text === 'mcp') {
      const item = { type: 'mcpToolCall', id: 'mcp', server: 'fake-server', environmentId: null, tool: 'read', status: 'inProgress', arguments: { path: 'README.md' }, appContext: null, mcpAppUi: null, pluginId: null, readOnlyHint: true, result: null, error: null, durationMs: null };
      notify('item/started', { turnId: id, item });
      notify('item/mcpToolCall/progress', { turnId: id, itemId: 'mcp', message: 'Reading simulated resource' });
      notify('item/completed', { turnId: id, item: { ...item, status: 'completed', result: { content: [{ type: 'text', text: 'Simulated result' }], structuredContent: null, _meta: null } } });
    }
    for (const [index, step] of (demo?.commands ?? []).entries()) {
      const item = { type: 'commandExecution', id: `demo-cmd-${index}`, command: step.command, cwd: request.params.cwd ?? '/workspace', pluginId: null, scriptPath: null, processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
      notify('item/started', { turnId: id, item });
      notify('item/completed', { turnId: id, item: { ...item, status: 'completed', aggregatedOutput: step.output ?? '', exitCode: 0, durationMs: step.ms ?? 800 } });
    }
    for (const [index, file] of (demo?.files ?? []).entries()) notify('item/completed', { turnId: id, item: { type: 'fileChange', id: `demo-patch-${index}`, status: 'completed', changes: [{ path: saved.cwd ? join(saved.cwd, file.path) : file.path, kind: { type: 'update', move_path: null }, diff: file.diff }] } });
    if (!demo) {
    const command = { type: 'commandExecution', id: 'cmd', command: 'pwd', cwd: request.params.cwd ?? '/workspace', pluginId: null, scriptPath: null, processId: null, source: 'agent', status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
    notify('item/started', { turnId: id, item: command });
    notify('item/commandExecution/outputDelta', { turnId: id, itemId: 'cmd', delta: '/workspace\n' });
    notify('item/completed', { turnId: id, item: { ...command, status: text==='failed'?'failed':'completed', aggregatedOutput: text==='failed'?'Fixture command failure output':'/workspace\n', exitCode: text==='failed'?1:0 } });
    }
    notify('item/completed', { turnId: id, item: request.params.collaborationMode?.mode==='plan'?{type:'plan',id:'answer',text:answer}:assistant('answer', answer) });
    if (request.params.approvalsReviewer === 'auto_review') {
      const review = { reviewId: `review-${id}`, turnId: id, targetItemId: 'cmd', startedAtMs: 1, action: { type: 'command', source: 'shell', command: 'pwd', cwd: '/workspace' } };
      notify('item/autoApprovalReview/started', { ...review, review: { status: 'inProgress', riskLevel: null, userAuthorization: null, rationale: null } });
      notify('item/autoApprovalReview/completed', { ...review, completedAtMs: 2, decisionSource: 'agent', review: { status: 'approved', riskLevel: 'low', userAuthorization: 'high', rationale: 'Simulated low-risk command; no real review ran.' } });
    }
    if (['elicitation','elicitation-url','elicitation-rich','elicitation-unsupported'].includes(text)) {
      const requestId = `elicit-${id}`;
      const common = { threadId: currentThread, turnId: id, serverName: 'fake-server', environmentId: null, _meta: null, message: 'Confirm the simulated resource request.' };
      const params = text === 'elicitation-url' ? { ...common, mode: 'url', url: 'https://example.test/request', elicitationId: 'url-1' } : { ...common, mode: 'form', requestedSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name', minLength: 1 }, count: { type: 'integer', minimum: 1, maximum: 5, default: 1 }, allow: { type: 'boolean', default: false }, choice: { type: 'string', enum: ['one', 'two'], default: 'one' } }, required: ['name'] } };
      if(text==='elicitation-rich')params.requestedSchema={type:'object',properties:{name:{type:'string',title:'Name',minLength:1,maxLength:20},count:{type:'integer',minimum:1,maximum:5},allow:{type:'boolean'},choice:{type:'string',enum:['one','two']},tags:{type:'array',items:{type:'string',enum:['red','green','blue']},minItems:1,maxItems:2},ratio:{type:'number',minimum:0,maximum:2},email:{type:'string',format:'email'},url:{type:'string',format:'uri'},password:{type:'string'}},required:['name','count','tags']};
      if(text==='elicitation-unsupported')params.requestedSchema={type:'object',properties:{nested:{type:'object',properties:{value:{type:'string'}}}}};
      pendingElicitations.set(requestId, { threadId: currentThread, turnId: id });
      send({ id: requestId, method: 'mcpServer/elicitation/request', params }); reply({ turn: turn(id) });
    } else if (text === 'questions' || demo?.askQuestions) { // 0.8.0: Codex's own questions (Plan mode request_user_input)
      const requestId = `questions-${id}`;
      pendingElicitations.set(requestId, { threadId: currentThread, turnId: id });
      send({ id: requestId, method: 'item/tool/requestUserInput', params: { threadId: currentThread, turnId: id, itemId: 'ask', isBlocking: true, autoResolutionMs: null, questions: [
        { id: 'db', header: 'Database', question: 'Which database should the service use?', isOther: true, isSecret: false, options: [{ label: 'SQLite (Recommended)', description: 'One file, no server.' }, { label: 'PostgreSQL', description: 'A separate server.' }] },
        { id: 'name', header: 'Name', question: 'What should the table be called?', isOther: true, isSecret: false, options: null }] } });
      reply({ turn: turn(id) });
    } else if (text === 'overlap') {
      reply({ turn: turn(id, 'inProgress', [assistant('answer', 'Hello ')]) });
    } else if (text === 'approvals') {
      send({ id: 'command-approval', method: 'item/commandExecution/requestApproval', params: { threadId: currentThread, turnId: id, itemId: 'cmd', kind: 'command', command: 'pwd', cwd: '/workspace', startedAtMs: 1, environmentId: null } });
      send({ id: 91, method: 'item/fileChange/requestApproval', params: { threadId: currentThread, turnId: id, itemId: 'patch', startedAtMs: 1, reason: 'Write a file' } });
      reply({ turn: turn(id) });
    } else if (text === 'permissions') {
      send({ id: 'permission-approval', method: 'item/permissions/requestApproval', params: { threadId: currentThread, turnId: id, itemId: 'permission', environmentId: null, startedAtMs: 1, cwd: '/workspace', reason: 'Simulated network permission', permissions: { network: { enabled: true } } } }); reply({ turn: turn(id) });
    } else if (text === 'human') {
      send({ id: 'human-approval', method: 'item/commandExecution/requestApproval', params: { threadId: currentThread, turnId: id, itemId: 'cmd', kind: 'humanCommand', command: 'pwd', cwd: '/workspace', startedAtMs: 1, environmentId: null } });
      reply({ turn: turn(id) });
    } else {
      fixtureHookRun(id);
      notify('turn/completed', { turn: turn(id, 'completed') });
      // Real transports can deliver completion before resolving turn/start.
      reply({ turn: turn(id) });
    }
  } else if (request.method === 'thread/unsubscribe') {
    // Like codex 0.173.0: the chat is unloaded a little later (real: ~30-60 s) and thread/closed is sent.
    const threadId = request.params.threadId; reply({});
    setTimeout(() => { send({ method: 'thread/status/changed', params: { threadId, status: { type: 'notLoaded' } } }); send({ method: 'thread/closed', params: { threadId } }); }, 20);
  } else if (request.method === 'turn/steer') {
    const active = activeTurns.get(currentThread);
    if (!active || !steerableTurns.has(active)) { send({ id: request.id, error: { code: -32600, message: 'no active turn to steer' } }); return true; }
    if (request.params.expectedTurnId !== active) { send({ id: request.id, error: { code: -32600, message: `expected active turn id \`${request.params.expectedTurnId}\` but found \`${active}\`` } }); return true; }
    const item = { type: 'userMessage', id: `steer-${++steerCount}`, clientId: null, content: request.params.input };
    reply({ turnId: active });
    // Like the real codex: the message is taken after the current step (a little later), and never after the answer ended.
    const threadId = currentThread; setTimeout(() => { if (!steerableTurns.has(active)) return; const previous = currentThread; currentThread = threadId; notify('item/started', { turnId: active, item }); notify('item/completed', { turnId: active, item }); currentThread = previous; }, 400);
  } else if (request.method === 'turn/interrupt') {
    const activeTurn = activeTurns.get(currentThread);steerableTurns.delete(activeTurn);
    if (request.params.turnId !== activeTurn) throw new Error('Wrong turn interrupted');
    notify('turn/completed', { turn: turn(activeTurn, 'interrupted') }); reply({});
  } else return false;
  return true;
}
