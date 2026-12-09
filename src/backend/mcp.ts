import { EventEmitter } from 'node:events';
import { AppServerClient, type Responses } from './rpc';
import { McpReachability, mcpAddresses, type McpReach } from './mcpReach';
import type { McpServerStatus } from '../protocol/v2/McpServerStatus';
import {canMcpSignIn,type McpTestResult} from './mcpState';
import type { ServerNotification } from '../protocol/ServerNotification';

export interface McpServerView { id: string; name: string; environmentId?: string | null; status: string; error?: string; details?: McpServerStatus; loginPending?: boolean;test?:McpTestResult;inUse?:boolean;reach?:McpReach }
type OAuthResult = Extract<ServerNotification, { method: 'mcpServer/oauthLogin/completed' }>['params'];
const key = (name: string, environmentId?: string | null): string => JSON.stringify([name, environmentId ?? null]);

export class McpService extends EventEmitter {
  readonly servers = new Map<string, McpServerView>();
  private generation = 0;
  private runtimes=new Map<string,Map<string,{status:string;error?:string}>>();
  private tests=new Map<string,Promise<void>>();
  private testingAll?:Promise<void>;
  private earlyResults: OAuthResult[] = [];
  private loginAttempts = new Map<string, { id?: string }>();
  /** Running Codex tool calls: "threadId:itemId" -> server key (0.5.6 "In use"). */
  private calls = new Map<string, string>();
  private reachability = new McpReachability();
  constructor(readonly client: AppServerClient) {
    super();client.on('notification',(event:ServerNotification)=>this.notification(event));client.on('crash',()=>{this.runtimes.clear();this.calls.clear();for(const server of this.servers.values()){server.status='notStarted';server.inUse=false;if(server.details)server.details.runtimeStatus=null;}this.emit('changed');});
  }
  /** forceReach: check the server addresses again now (Refresh, Reload); otherwise results up to a minute old are used. */
  async refresh(forceReach = false): Promise<void> {
    const generation = ++this.generation;
    const data: McpServerStatus[] = []; let cursor: string | null = null;
    do {
      const page: Responses['mcpServerStatus/list'] = await this.client.request('mcpServerStatus/list', { cursor, limit: 100, detail: 'full' });
      data.push(...page.data); cursor = page.nextCursor;
    } while (cursor);
    if (generation !== this.generation) return;
    const previous = new Map(this.servers); this.servers.clear();
    for (const server of data) {
      const id = key(server.name, server.environmentId);
      this.servers.set(id, { id, name: server.name, environmentId: server.environmentId, status: server.runtimeStatus ?? 'notStarted', error: server.toolsError??undefined, details: server, loginPending: this.loginAttempts.has(id),test:previous.get(id)?.test?.state==='error'&&server.serverInfo&&!server.toolsError?undefined:previous.get(id)?.test, reach: previous.get(id)?.reach });
    }
    this.applyRuntimes();this.emit('changed');
    void this.checkReach(forceReach).catch(() => undefined);
  }
  /** Re-reads the MCP settings. Returns what changed so the UI can show a visible result. */
  async reload(): Promise<{count:number;added:string[];removed:string[]}> {
    const before=new Set([...this.servers.values()].map(server=>server.name));
    await this.client.request('config/mcpServer/reload', undefined);this.runtimes.clear();for(const server of this.servers.values()){server.test=undefined;server.error=undefined;}await this.refresh(true);
    const after=new Set([...this.servers.values()].map(server=>server.name));
    return {count:after.size,added:[...after].filter(name=>!before.has(name)).sort(),removed:[...before].filter(name=>!after.has(name)).sort()};
  }
  async startOAuth(id: string): Promise<string> {
    const server = this.servers.get(id); if (!server) throw new Error('This MCP server is no longer available. Refresh the list.');
    if(!canMcpSignIn(server))throw new Error('This server does not need OAuth sign-in. Use its configured credentials.');
    if (this.loginAttempts.has(id)) throw new Error('Sign-in is already waiting in the browser.');
    const attempt: { id?: string } = {}; this.loginAttempts.set(id, attempt); server.loginPending = true; server.error = undefined; this.emit('changed');
    try {
      const result = await this.client.request('mcpServer/oauth/login', { name: server.name, environmentId: server.environmentId });
      if (!/^https?:\/\//i.test(result.authorizationUrl)) throw new Error('The MCP server returned an unsupported sign-in URL.');
      attempt.id = result.loginId;
      const early = this.earlyResults.findIndex(event => event.name === server.name && (!event.loginId || event.loginId === result.loginId));
      if (early >= 0) this.completeOAuth(id, this.earlyResults.splice(early, 1)[0]!);
      return result.authorizationUrl;
    } catch (error) { this.loginAttempts.delete(id); server.loginPending = false; this.emit('changed'); throw error; }
  }
  async resource(id: string, uri: string): Promise<Responses['mcpServer/resource/read']> {
    const server = this.servers.get(id); if (!server) throw new Error('Refresh the MCP server list.');
    return this.client.request('mcpServer/resource/read', { server: server.name, environmentId: server.environmentId, uri });
  }
  /** Named threadless discovery eagerly starts only this server, waits for its catalog and cancels the connection. No thread/turn/tool call. */
  testServer(id:string):Promise<void>{
    const previous=this.tests.get(id);if(previous)return previous;
    const job=this.runTest(id).finally(()=>this.tests.delete(id));this.tests.set(id,job);return job;
  }
  testAll():Promise<void>{
    if(this.testingAll)return this.testingAll;
    const task=(async()=>{const ids=[...this.servers.values()].filter(server=>server.status!=='disabled').map(server=>server.id);let cursor=0;
      await Promise.all(Array.from({length:Math.min(2,ids.length)},async()=>{while(cursor<ids.length)await this.testServer(ids[cursor++]!);}));
    })().finally(()=>{this.testingAll=undefined;});this.testingAll=task;return task;
  }
  private async runTest(id:string):Promise<void>{
    const server=this.servers.get(id);if(!server)throw new Error('Refresh the MCP server list.');if(server.status==='disabled')return;
    server.test={state:'testing'};this.emit('changed');
    try{
      if(server.environmentId)throw new Error('This environment-specific server must be tested from its own chat.');
      const data:McpServerStatus[]=[];let cursor:string|null=null;
      do{const page:Responses['mcpServerStatus/list']=await this.client.request('mcpServerStatus/list',{serverName:server.name,detail:'toolsAndAuthOnly',limit:100,cursor});data.push(...page.data);cursor=page.nextCursor;}while(cursor);
      const result=data.find(item=>item.name===server.name&&(item.environmentId??null)===(server.environmentId??null));
      if(!result)throw new Error('Server is no longer configured. Refresh the list.');
      const observed=this.servers.get(id);if(observed)observed.details={...result,runtimeStatus:observed.details?.runtimeStatus??null,resources:observed.details?.resources??result.resources,resourceTemplates:observed.details?.resourceTemplates??result.resourceTemplates};
      if(result.toolsError)throw new Error(result.toolsError);
      if(!result.serverInfo)throw new Error(result.authStatus==='notLoggedIn'?'Authentication is required.':'The server did not complete startup.');
      const current=this.servers.get(id);if(current){current.error=undefined;current.test={state:'ok',tools:Object.keys(result.tools).length,at:Date.now()};}
    }catch(error){const current=this.servers.get(id);if(current)current.test={state:'error',error:error instanceof Error?error.message:'Server test failed.',at:Date.now()};}
    // A temporary probe is not a runtime snapshot. In particular it must never
    // recompute or reset the live states of the other configured servers.
    await this.checkReach(true,[id]).catch(()=>undefined);
    this.applyRuntimes(id);this.emit('changed');
  }
  /** 0.7.1: can the addresses in each server's settings be reached (VPN down, unknown name)? Short cache; force on Refresh and Test. */
  async checkReach(force=false,ids?:string[]):Promise<void>{
    let config:unknown;try{config=(await this.client.request('config/read',{includeLayers:false})).config;}catch{return;}
    const settings=((config as {mcp_servers?:unknown})?.mcp_servers??{}) as Record<string,unknown>;
    const targets=[...this.servers.values()].filter(server=>(!ids||ids.includes(server.id))&&server.status!=='disabled');
    let changed=false;
    await Promise.all(targets.map(async server=>{const reach=await this.reachability.reach(mcpAddresses(settings[server.name]),force);const current=this.servers.get(server.id);if(current&&JSON.stringify(current.reach)!==JSON.stringify(reach)){current.reach=reach;changed=true;}}));
    if(changed&&!ids)this.emit('changed');
  }
  private applyRuntimes(only?:string):void{
    const busy=new Set(this.calls.values());
    for(const server of this.servers.values()){
      server.inUse=busy.has(server.id);
      if(only&&server.id!==only)continue;
      const states=[...this.runtimes.values()].map(servers=>servers.get(server.id)).filter(value=>!!value);
      const current=states.find(value=>value.status==='connected')??states.find(value=>value.status==='starting')??states.find(value=>value.status==='failed')??states.find(value=>value.status==='authenticationRequired');
      server.status=current?.status??server.details?.runtimeStatus??'notStarted';server.error=current?.error??server.details?.toolsError??undefined;
    }
  }
  private notification(event: ServerNotification): void {
    // "In use" (0.5.6): an MCP tool call is running in some chat.
    if ((event.method === 'item/started' || event.method === 'item/completed') && event.params.item.type === 'mcpToolCall') {
      const item = event.params.item, call = `${event.params.threadId}:${item.id}`;
      if (event.method === 'item/started' && item.status === 'inProgress') this.calls.set(call, key(item.server, item.environmentId ?? null)); else this.calls.delete(call);
      this.applyRuntimes(); this.emit('changed'); return;
    }
    if (event.method === 'turn/completed' || event.method === 'thread/closed') { const prefix = `${event.params.threadId}:`; let removed = false; for (const call of [...this.calls.keys()]) if (call.startsWith(prefix)) { this.calls.delete(call); removed = true; } if (removed && event.method === 'turn/completed') { this.applyRuntimes(); this.emit('changed'); } }
    if (event.method === 'mcpServer/startupStatus/updated') {
      // Threadless startup events emitted by discovery belong to the temporary
      // probe, not to any chat's live connection (including other servers).
      // They may arrive after the test reply; only thread-owned events update runtimes.
      if(!event.params.threadId)return;
      const p=event.params;const id=key(p.name,p.environmentId);const previous=this.servers.get(id);
      const owner=p.threadId??'';const runtimes=this.runtimes.get(owner)??new Map();runtimes.set(id,{status:p.status==='ready'?(p.threadId?'connected':'notStarted'):p.status==='failed'&&p.failureReason==='reauthenticationRequired'?'authenticationRequired':p.status,error:p.error??undefined});this.runtimes.set(owner,runtimes);
      const view=previous??{id,name:p.name,environmentId:p.environmentId,status:'notStarted'};this.servers.set(id,view);this.applyRuntimes();this.emit('changed');
    }else if(event.method==='thread/closed'){
      this.runtimes.delete(event.params.threadId);this.applyRuntimes();this.emit('changed');
    } else if (event.method === 'mcpServer/oauthLogin/completed') {
      const p = event.params; if (p.threadId) return;
      const matches = [...this.loginAttempts].filter(([id]) => {
        const server = this.servers.get(id); return server && server.name === p.name;
      });
      const matched = matches.find(([, attempt]) => attempt.id && (!p.loginId || attempt.id === p.loginId));
      if (matched) this.completeOAuth(matched[0], p);
      else if (matches.some(([, attempt]) => !attempt.id)) { this.earlyResults.push(p); this.earlyResults = this.earlyResults.slice(-100); }
    }
  }
  private completeOAuth(id: string, p: OAuthResult): void {
    const server = this.servers.get(id); if (!server) return;
    this.loginAttempts.delete(id); server.loginPending = false; server.error = p.success ? undefined : p.error ?? 'MCP sign-in failed. Try again.';
    this.emit('oauthCompleted', { name: server.name, success: p.success, error: server.error }); this.emit('changed');
    if (p.success) void this.refresh().catch(error => this.emit('failure', error));
  }
}
