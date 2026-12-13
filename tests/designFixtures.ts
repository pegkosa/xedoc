import type { SidebarModel } from '../src/ui/sidebarContent';
import type { AccountState } from '../src/backend/account';
import type { AccountDetails } from '../src/ui/accountContent';
import type { ChatState, ChatRow } from '../src/chat/state';
import { soundSettings } from '../src/chat/sounds';
export const designNow = Date.parse('2026-12-03T12:00:00Z');
export const designServers = [
  { id: 'plans', name: 'Plans', status: 'connected', tools: 21 },
  { id: 'issues', name: 'Issues', status: 'connected', tools: 37 },
  { id: 'docs', name: 'Docs', status: 'connected', tools: 20 },
  { id: 'git', name: 'Git', status: 'connected', tools: 68 },
  { id: 'lookup', name: 'Lookup', status: 'starting' },
];
export const designAccount: Partial<AccountState> = { signedIn: true, subAgentLimit: 3, version: '0.173.0', keyHint: 'sk-••••••••bC12', program: { source: 'npm', path: '~/.local/node/lib/node_modules/@openai/codex/…/bin/codex' }, feedbackPolicyLocked: true };
export const designDetails: AccountDetails = { maxSubAgents: 3, home: '~/.xedoc', configured: 5, running: 4, servers: designServers, usage: { today: 18420, week: 92010, month: 315060 }, sounds: soundSettings({ enabled: true, volume: 60, onFinish: 'chime', onApproval: 'bell', onError: 'none' }) };
export function designSidebar(): SidebarModel {
  const names = ['Weekly status','Release notes overview','API v4','API v3','API v1','API v2','Review checklist','Notes','Codex chats listing','Older chat'];
  return { account: { signedIn: true, keyHint: designAccount.keyHint }, sections: [{ id: 'documents', name: 'Project documents', color: '#477EB8' }, { id: 'misc', name: 'Misc', color: '#B08B35' }], chats: names.map((title, index) => ({ id: `chat-${index}`, title, cwd: '/workspace', updatedAt: designNow / 1000 - [172800,0,39600,50400,86400,172800,172800,86400,28800,432000][index]!, status: index === 1 ? 'running' : index === 2 ? 'waiting' : index === 6 ? 'error' : 'idle', pinned: index === 0, archived: index === 9, sectionId: index >= 1 && index <= 5 ? 'documents' : index === 6 || index === 7 ? 'misc' : null })), servers: designServers, folders: [{ name: 'Workspace', path: '/workspace' }], allFolders: false, query: '', filter: 'all', activeOnly: false, activeId: 'chat-1' };
}
export function designChat(): ChatState {
  const steps: ChatRow[] = Array.from({ length: 6 }, (_, index) => ({ id: `turn/step-${index}`, turnId: 'turn', kind: index === 0 ? 'reasoning' : 'tool', title: index === 0 ? 'Thinking' : index === 5 ? 'Run tests' : 'Inspect login', text: index === 5 ? 'All 12 tests passed.' : 'Inspecting the token expiry check.', status: 'ok', ...(index === 4 ? { changes: [{ path: 'CLogin.cpp', kind: { type: 'update', move_path: null } as const, diff: '-if (token.valid)\n+if (token.valid && !token.expired())' }] } : {}) }));
  const tokens = { totalTokens: 42000, inputTokens: 40000, outputTokens: 2000, cachedInputTokens: 0, cacheWriteInputTokens: 0, reasoningOutputTokens: 0 };
  return { id: 'chat-design', title: 'Fix login bug', cwd: '/workspace', settings: { model: 'gpt-6.2-sol', effort: 'xhigh', sandbox: 'workspace-write', approvalPolicy: 'on-request', reviewer: 'auto_review' }, sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['/workspace'], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true }, rows: [{ id: 'turn/user', turnId: 'turn', kind: 'user', title: 'You', text: 'Why does the login fail after resume?', status: 'ok' }, ...steps, { id: 'turn/answer', turnId: 'turn', kind: 'assistant', title: 'Assistant', text: 'The token is checked before the resume, but its **expiry time** is never tested. I added the check in `CLogin.cpp:57`:\n\n```cpp\nif (token.valid && !token.expired())\n```\n\nAll 12 tests pass now.', status: 'ok' }], tokenUsage: { total: { ...tokens, totalTokens: 420000, inputTokens: 400000, outputTokens: 20000 }, last: tokens, modelContextWindow: 100000 }, approvals: [], running: false, starting: false, disconnected: false, turns: { turn: { status: 'completed', durationMs: 48000, startedAt: 1797000000 } } };
}

export const designModels = [
  {model:'gpt-6.2-sol',displayName:'GPT-6.2 Sol',description:'General purpose coding',defaultReasoningEffort:'medium',supportedReasoningEfforts:['low','medium','high','xhigh'].map(reasoningEffort=>({reasoningEffort,description:reasoningEffort+' reasoning'}))},
  {model:'gpt-6.2-astra',displayName:'GPT-6.2 Astra',description:'Complex coding and professional work',defaultReasoningEffort:'xhigh',supportedReasoningEfforts:['high','xhigh'].map(reasoningEffort=>({reasoningEffort,description:reasoningEffort+' reasoning'}))},
];
export function designFailedChat(): ChatState {
  const chat=designChat();
  chat.rows=[chat.rows[0]!,{id:'turn/read',turnId:'turn',kind:'tool',title:'Read session metadata',text:'Read-only inspection',status:'ok'}, {id:'turn/failed',turnId:'turn',kind:'tool',title:'Command · python3 -c "'+ 'inspect_reasoning_effort(); '.repeat(14)+'"',text:'python3 -c inspect_reasoning_effort()\nWorking folder: /workspace\n\nPermission denied\nExit code: 1',status:'failed'},chat.rows.at(-1)!];
  chat.turns={turn:{status:'completed',durationMs:8000}}; return chat;
}

export const designImage = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGMwLj/zH4QZYAwAUxQJ1b4JwKUAAAAASUVORK5CYII=';

export function designPlanChat():ChatState {
  const state=designChat();state.settings={...state.settings,sandbox:'read-only',approvalPolicy:'on-request',reviewer:'user'};state.sandboxPolicy={type:'readOnly',networkAccess:false};state.plan={previousMode:'write'};
  state.rows=[state.rows[0]!,{id:'turn/plan',turnId:'turn',kind:'assistant',plan:true,title:'Plan',text:'## Fix the resume check\n\n1. Trace the token refresh and expiry checks.\n2. Add a guard before resuming the session.\n3. Add regression tests and run the existing suite.\n\nNo files have been changed.',status:'ok'}];return state;
}
/** 0.5.4 "Edit and undo changes" list: built from Codex file-change reports (engine/undoChanges.ts). */
export const designRewindFiles=[{key:0,path:'src/auth/CLogin.cpp',action:'undo',count:2,ok:true},{key:1,path:'tests/login.test.cpp',action:'delete',count:1,ok:true},{key:2,path:'README.md',action:'undo',count:1,ok:false,reason:'Cannot undo: the lines Codex changed were changed again later.'}];

/** Five transport/auth kinds; names/counts are synthetic, with no config or tokens. */
export function designMcpServers():import('../src/backend/mcp').McpServerView[]{
 return [['docs',20],['git',83],['issues',38],['lookup',5],['plans',25]].map(([name,count])=>{
  const server=String(name),tools=Object.fromEntries(Array.from({length:Number(count)},(_,i)=>[`read_${i+1}`,{name:`read_${i+1}`,title:`Read ${i+1}`,description:'Browser fixture',inputSchema:{type:'object',properties:{}}}]));
  return {id:JSON.stringify([server,null]),name:server,status:'notStarted',details:{name:server,environmentId:null,runtimeStatus:null,pluginId:null,httpOrigin:server==='lookup'?'https://lookup.example.test':null,serverInfo:{name:server,version:'1.0.0',title:null,description:null,icons:null,websiteUrl:null},serverCapabilities:null,toolListMeta:null,tools,toolsError:null,resources:[],resourceTemplates:[],authStatus:'unsupported'}};
 });
}
