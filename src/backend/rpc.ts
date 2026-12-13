import type { ThreadBackgroundTerminalsListParams } from '../protocol/v2/ThreadBackgroundTerminalsListParams';
import type { ThreadBackgroundTerminalsListResponse } from '../protocol/v2/ThreadBackgroundTerminalsListResponse';
import type { ThreadBackgroundTerminalsTerminateParams } from '../protocol/v2/ThreadBackgroundTerminalsTerminateParams';
import type { ThreadBackgroundTerminalsTerminateResponse } from '../protocol/v2/ThreadBackgroundTerminalsTerminateResponse';
import type {ThreadReadResponse} from '../protocol/v2/ThreadReadResponse';
import type { ThreadRevertResponse } from '../protocol/v2/ThreadRevertResponse';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { BackendError } from './errors';
import type { ClientRequest } from '../protocol/ClientRequest';
import type { ServerRequest } from '../protocol/ServerRequest';
import type { InitializeResponse } from '../protocol/InitializeResponse';
import type { ThreadListResponse } from '../protocol/v2/ThreadListResponse';
import type { ThreadStartResponse } from '../protocol/v2/ThreadStartResponse';
import type { ThreadResumeResponse } from '../protocol/v2/ThreadResumeResponse';
import type { ThreadTurnsListResponse } from '../protocol/v2/ThreadTurnsListResponse';
import type { ThreadItemsListResponse } from '../protocol/v2/ThreadItemsListResponse';
import type { TurnStartResponse } from '../protocol/v2/TurnStartResponse';
import type { TurnInterruptResponse } from '../protocol/v2/TurnInterruptResponse';
import type { ModelListResponse } from '../protocol/v2/ModelListResponse';
import type { RequestId } from '../protocol/RequestId';
import type { GetAccountResponse } from '../protocol/v2/GetAccountResponse';
import type { LoginAccountResponse } from '../protocol/v2/LoginAccountResponse';
import type { LogoutAccountResponse } from '../protocol/v2/LogoutAccountResponse';
import type { GetAccountTokenUsageResponse } from '../protocol/v2/GetAccountTokenUsageResponse';
import type { GetAccountRateLimitsResponse } from '../protocol/v2/GetAccountRateLimitsResponse';
import type { ThreadSectionListResponse } from '../protocol/v2/ThreadSectionListResponse';
import type { ThreadSectionCreateResponse } from '../protocol/v2/ThreadSectionCreateResponse';
import type { ThreadSectionUpdateResponse } from '../protocol/v2/ThreadSectionUpdateResponse';
import type { ThreadSectionDeleteResponse } from '../protocol/v2/ThreadSectionDeleteResponse';
import type { ThreadSectionMoveResponse } from '../protocol/v2/ThreadSectionMoveResponse';
import type { ThreadSetNameResponse } from '../protocol/v2/ThreadSetNameResponse';
import type { ThreadArchiveResponse } from '../protocol/v2/ThreadArchiveResponse';
import type { ThreadUnarchiveResponse } from '../protocol/v2/ThreadUnarchiveResponse';
import type { ThreadDeleteResponse } from '../protocol/v2/ThreadDeleteResponse';
import type { ThreadForkResponse } from '../protocol/v2/ThreadForkResponse';
import type { ListMcpServerStatusResponse } from '../protocol/v2/ListMcpServerStatusResponse';
import type { McpServerOauthLoginResponse } from '../protocol/v2/McpServerOauthLoginResponse';
import type { ConfigRequirementsReadResponse } from '../protocol/v2/ConfigRequirementsReadResponse';
import type { CommandExecResponse } from '../protocol/v2/CommandExecResponse';
import type { McpServerToolCallResponse } from '../protocol/v2/McpServerToolCallResponse';
import type { ConfigReadResponse } from '../protocol/v2/ConfigReadResponse';
import type { McpResourceReadResponse } from '../protocol/v2/McpResourceReadResponse';
import type { ReviewStartResponse } from '../protocol/v2/ReviewStartResponse';
import type { ThreadCompactStartResponse } from '../protocol/v2/ThreadCompactStartResponse';
import type { SkillsListResponse } from '../protocol/v2/SkillsListResponse';
import type { HooksListResponse } from '../protocol/v2/HooksListResponse';
import type { ConfigWriteResponse } from '../protocol/v2/ConfigWriteResponse';

export interface Responses {
  /** 0.8.0 (experimental in codex 0.173.0): commands that keep running in the background, and stopping one. */
  'thread/backgroundTerminals/list': ThreadBackgroundTerminalsListResponse;
  'thread/backgroundTerminals/terminate': ThreadBackgroundTerminalsTerminateResponse;
  'thread/read': ThreadReadResponse;
  'thread/revert': ThreadRevertResponse;
  initialize: InitializeResponse;
  'config/read': ConfigReadResponse;
  'command/exec': CommandExecResponse;
  'mcpServer/tool/call': McpServerToolCallResponse;
  'configRequirements/read': ConfigRequirementsReadResponse;
  'thread/list': ThreadListResponse;
  'thread/start': ThreadStartResponse;
  'thread/resume': ThreadResumeResponse;
  'thread/turns/list': ThreadTurnsListResponse;
  'thread/items/list': ThreadItemsListResponse;
  'turn/start': TurnStartResponse;
  'turn/interrupt': TurnInterruptResponse;
  // Response shapes checked against the real codex 0.173.0 app-server; no generated type ships for them.
  'turn/steer': { turnId: string };
  'thread/unsubscribe': Record<string, unknown>;
  'model/list': ModelListResponse;
  'account/read': GetAccountResponse;
  'account/login/start': LoginAccountResponse;
  'account/logout': LogoutAccountResponse;
  'account/usage/read': GetAccountTokenUsageResponse;
  'account/rateLimits/read': GetAccountRateLimitsResponse;
  'threadSection/list': ThreadSectionListResponse;
  'threadSection/create': ThreadSectionCreateResponse;
  'threadSection/update': ThreadSectionUpdateResponse;
  'threadSection/delete': ThreadSectionDeleteResponse;
  'thread/section/move': ThreadSectionMoveResponse;
  'thread/name/set': ThreadSetNameResponse;
  'thread/archive': ThreadArchiveResponse;
  'thread/unarchive': ThreadUnarchiveResponse;
  'thread/delete': ThreadDeleteResponse;
  'thread/fork': ThreadForkResponse;
  'mcpServerStatus/list': ListMcpServerStatusResponse;
  'mcpServer/oauth/login': McpServerOauthLoginResponse;
  'mcpServer/resource/read': McpResourceReadResponse;
  'config/mcpServer/reload': Record<string, never>;
  'review/start': ReviewStartResponse;
  'thread/compact/start': ThreadCompactStartResponse;
  'skills/list': SkillsListResponse;
  'hooks/list': HooksListResponse;
  'config/batchWrite': ConfigWriteResponse;
}
export type Method = keyof Responses;
export type Params<M extends Method> = M extends 'thread/backgroundTerminals/list' ? ThreadBackgroundTerminalsListParams : M extends 'thread/backgroundTerminals/terminate' ? ThreadBackgroundTerminalsTerminateParams : M extends 'account/login/start' ? Extract<Extract<ClientRequest, { method: M }>['params'], { type: 'apiKey' }> : Extract<ClientRequest, { method: M }>['params'];
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export class RpcError extends Error {
  constructor(message: string, readonly code: number, readonly data?: unknown) { super(message); }
}

export interface RpcOptions {
  executable: string;
  args?: string[];
  cwd?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/** Newline-delimited JSON-RPC. Events: notification, serverRequest, crash, stderr. */
export class AppServerClient extends EventEmitter {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<RequestId, Pending>();
  private serverRequests = new Set<RequestId>();
  private nextId = 1;
  private starting?: Promise<InitializeResponse>;
  private initialized?: InitializeResponse;
  private sensitive = 0;
  private startupDiagnostics = '';
  private closing?: Promise<void>;
  private state: 'stopped' | 'starting' | 'ready' | 'crashed' | 'disposed' = 'stopped';

  constructor(private readonly options: RpcOptions) { super(); }

  start(): Promise<InitializeResponse> {
    if (this.state === 'disposed') return Promise.reject(new Error('Backend client is disposed.'));
    if (this.initialized && this.state === 'ready') return Promise.resolve(this.initialized);
    if (this.starting) return this.starting;
    this.state = 'starting';
    this.startupDiagnostics = '';
    const child = spawn(this.options.executable, [...(this.options.args ?? ['app-server']), '-c', 'forced_login_method="api"'], {
      cwd: this.options.cwd, env: this.options.env ?? process.env, stdio: 'pipe', windowsHide: true,
    });
    this.child = child;
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    child.stdout.on('data', (chunk: Buffer) => {
      if (this.child !== child) return;
      buffer += decoder.write(chunk);
      if (buffer.length > 32 * 1024 * 1024) { this.fail(new Error('Backend sent an oversized JSON-RPC frame.')); return; }
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) this.receive(line);
        if (this.child !== child) break;
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (this.sensitive) return;
      const text = chunk.toString('utf8').replace(/\bsk-[A-Za-z0-9_-]+/g, '[redacted]');
      if (this.state === 'starting') this.startupDiagnostics = (this.startupDiagnostics + text).slice(-5000);
      this.emit('stderr', text);
    });
    child.on('error', error => { if (this.child === child) this.fail(error); });
    child.stdin.on('error', error => { if (this.child === child) this.fail(error); });
    child.on('exit', (code, signal) => {
      if (this.child === child) this.fail(new Error(`Codex app-server exited (${signal ?? code ?? 'unknown'}). ${this.startupDiagnostics.trim() || 'Restart the backend to reconnect to saved history.'}`));
    });
    child.stdout.on('end', () => {
      if (this.child === child) this.fail(new Error(`Codex app-server closed its output. ${this.startupDiagnostics.trim() || 'Restart the backend to reconnect.'}`));
    });
    this.starting = this.raw('initialize', {
      clientInfo: { name: 'xedoc', title: 'Xedoc', version: '0.7.6' },
      capabilities: { experimentalApi: true, requestAttestation: false },
    }).then(result => {
      this.write({ method: 'initialized' });
      this.initialized = result;
      this.state = 'ready';
      return result;
    }).catch((error: unknown) => {
      this.fail(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }).finally(() => { this.starting = undefined; });
    return this.starting;
  }

  async request<M extends Exclude<Method, 'initialize'>>(method: M, params: Params<M>, onResponse?: () => void): Promise<Responses[M]> {
    if (this.state === 'crashed') throw new BackendError('Backend disconnected. Use Xedoc: Restart Backend.');
    await this.start();
    return this.raw(method, params, onResponse);
  }

  async loginApiKey(apiKey: string): Promise<void> {
    this.sensitive++;
    try {
      const response = await this.request('account/login/start', { type: 'apiKey', apiKey });
      if (response.type !== 'apiKey') throw new Error('Unexpected login result');
    } catch { throw new Error('API-key sign-in failed. Check the key and connection, then try again.'); }
    finally { apiKey = ''; this.sensitive--; }
  }

  respond(id: RequestId, result: unknown): void {
    if (!this.serverRequests.delete(id)) throw new Error('This backend request is no longer pending.');
    this.write({ id, result });
  }

  rejectRequest(id: RequestId, message = 'This client does not support that request.'): void {
    if (!this.serverRequests.delete(id)) return;
    this.write({ id, error: { code: -32601, message } });
  }

  forgetRequest(id: RequestId): void { this.serverRequests.delete(id); }

  dispose(): void {
    this.state = 'disposed';
    this.close(new Error('Backend client disposed.'));
    this.removeAllListeners();
  }

  async shutdown(): Promise<void> { this.dispose(); await this.closing; }

  private raw<M extends Method>(method: M, params: Params<M>, onResponse?: () => void): Promise<Responses[M]> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Backend request ${method} timed out. Restart the backend if it remains unresponsive.`));
      }, this.options.timeoutMs ?? 60_000);
      this.pending.set(id, { resolve: value => { onResponse?.(); resolve(value as Responses[M]); }, reject, timer });
      try { this.write({ id, method, params }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  private write(value: unknown): void {
    if (!this.child || !this.child.stdin.writable) throw new Error('Backend transport is closed.');
    this.child.stdin.write(JSON.stringify(value) + '\n');
  }

  private receive(line: string): void {
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected an object');
      message = parsed as Record<string, unknown>;
    } catch { this.fail(new Error('Backend sent malformed JSON-RPC. Restart the backend.')); return; }
    const { id, method } = message;
    if (typeof method === 'string') {
      if (typeof id === 'string' || typeof id === 'number') {
        this.serverRequests.add(id);
        if (this.listenerCount('serverRequest')) this.emit('serverRequest', message as ServerRequest);
        else this.rejectRequest(id);
      } else this.emit('notification', message);
      return;
    }
    if (typeof id !== 'string' && typeof id !== 'number') return;
    const entry = this.pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    if (message.error && typeof message.error === 'object') {
      const error = message.error as { message?: string; code?: number; data?: unknown };
      entry.reject(new RpcError(error.message ?? 'Backend request failed.', error.code ?? -32603, error.data));
    } else if ('result' in message) entry.resolve(message.result);
    else entry.reject(new Error('Backend response has neither result nor error.'));
  }

  private fail(error: Error): void {
    if (this.state === 'disposed' || this.state === 'crashed') return;
    this.state = 'crashed';
    const failure = error instanceof BackendError ? error : new BackendError(error);
    this.close(failure);
    this.emit('crash', failure);
  }

  private close(error: Error): void {
    const child = this.child;
    this.child = undefined;
    this.initialized = undefined;
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    this.pending.clear();
    this.serverRequests.clear();
    if (child) {
      this.closing = new Promise(resolve => {
        const limit = setTimeout(resolve, 3000); limit.unref();
        child.once('close', () => { clearTimeout(limit); resolve(); });
      });
      child.stdin.destroy();
      child.kill();
      const forceKill = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 1500);
      forceKill.unref();
      child.once('exit', () => clearTimeout(forceKill));
    }
  }
}
