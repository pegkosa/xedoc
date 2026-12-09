import { EventEmitter } from 'node:events';
import { AppServerClient } from './rpc';
import { friendlyError } from './errors';
import { effectiveSubAgentLimit } from './subAgents';

export type { CodexLocation as ProgramInfo } from './discovery';
import type { CodexLocation as ProgramInfo } from './discovery';
export interface AccountState {
  program?: ProgramInfo; keyHint?: string; feedbackPolicyLocked?: boolean;
  version: string; signedIn: boolean; busy: boolean; status: string; error?: string; /** 0.7.4: the error is a missing or broken Codex program */ errorPath?: boolean;
  today?: string; recordedTokens?: string; usageNote?: string; rateLimits?: string;
  subAgentLimit?: number | null;
}

/** Only sanitized account state can reach a webview. No key is retained here. */
export class AccountService extends EventEmitter {
  readonly state: AccountState;
  constructor(readonly client: AppServerClient, version: string, program?: ProgramInfo, private readonly loginHint?:()=>Promise<string|undefined>) {
    super(); this.state = { version, program, signedIn: false, busy: false, status: 'Checking account…' };
  }
  async refresh(): Promise<void> {
    this.state.busy = true; this.state.error = undefined; this.emit('changed');
    try {
      const response = await this.client.request('account/read', { refreshToken: false });
      this.state.signedIn = response.account?.type === 'apiKey';
      this.state.keyHint = this.state.signedIn ? (this.loginHint?await this.loginHint().catch(()=>undefined):this.state.keyHint) : undefined;
      try { const policy = await this.client.request('configRequirements/read', undefined); this.state.feedbackPolicyLocked = policy.requirements?.feedback?.enabled === false; } catch { this.state.feedbackPolicyLocked = false; }
      try { this.state.subAgentLimit = effectiveSubAgentLimit((await this.client.request('config/read', { includeLayers: false })).config); } catch { this.state.subAgentLimit = undefined; }
      this.state.status = this.state.signedIn ? 'Signed in with an API key' : 'Enter an API key to start chatting';
      this.state.recordedTokens = undefined; this.state.rateLimits = undefined;
      if (this.state.signedIn) {
        try {
          const usage = await this.client.request('account/usage/read', {});
          const today = new Date().toISOString().slice(0, 10);
          this.state.today = today;
          const bucket = usage.dailyUsageBuckets?.find(bucket => bucket.startDate.slice(0, 10) === today);
          if (bucket) this.state.recordedTokens = String(bucket.tokens);
          this.state.usageNote = 'Codex-recorded token activity; API billing and remaining credit are managed by your API account.';
        } catch { this.state.usageNote = 'Account-wide usage is unavailable. Chat usage and tokens observed today are shown from turn events.'; }
        try {
          const limits = await this.client.request('account/rateLimits/read', {});
          this.state.rateLimits = JSON.stringify(limits.rateLimits, null, 2);
        } catch { this.state.rateLimits = 'Plan usage limits are not provided for this API-key account.'; }
      }
    } catch (error) {
      this.state.error = friendlyError(error).message;
      throw error;
    } finally { this.state.busy = false; this.emit('changed'); }
  }
  async login(apiKey: string): Promise<void> {
    this.state.busy = true; this.state.error = undefined; this.emit('changed');
    try { await this.client.loginApiKey(apiKey); this.state.keyHint = apiKey.length > 7 ? `${apiKey.slice(0, 3)}••••••••${apiKey.slice(-4)}` : '••••••••'; }
    catch (error) { this.state.error = friendlyError(error).message; throw new Error(this.state.error); }
    finally { apiKey = ''; this.state.busy = false; this.emit('changed'); }
    await this.refresh();
  }
  async logout(): Promise<void> {
    await this.client.request('account/logout', undefined);
    this.state.signedIn = false; this.state.recordedTokens = undefined; this.state.rateLimits = undefined;
    await this.refresh();
  }
}
