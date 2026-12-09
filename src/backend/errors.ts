import { CODEX_INSTALL_HELP } from './cli';
export class BackendError extends Error {
  constructor(cause: unknown) { super(cause instanceof Error ? cause.message : String(cause), { cause }); this.name = 'BackendError'; }
}
export interface FriendlyError { message: string; detail: string; needsAccount: boolean; pathProblem: boolean }

export function friendlyError(error: unknown): FriendlyError {
  const structured = error && typeof error === 'object' ? error as { message?: unknown; codexErrorInfo?: unknown } : undefined;
  const code = typeof structured?.codexErrorInfo === 'string' ? structured.codexErrorInfo.toLowerCase() : '';
  const detail = (typeof structured?.message === 'string' ? structured.message : String(error)).replace(/\bsk-[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 1200);
  const text = `${code} ${detail.toLowerCase()}`;
  const pathProblem = /codex.*not found|enoent|eacces|cannot be executed|node.*not.*found/.test(text);
  const needsAccount = /unauthor|authenticationrequired|not logged|sign.in|401|(?:invalid|expired|missing).{0,20}api.?key|api.?key.{0,20}(?:invalid|expired|missing)/.test(text) && !pathProblem;
  const message = /codex cli not found/i.test(detail) ? detail : pathProblem ? `Codex CLI could not start: ${detail}. ${CODEX_INSTALL_HELP}`
    : needsAccount ? 'Sign in with an API key, or change the key if it has expired.'
    : /credit|402|spend.?limit|budget.?exceeded/.test(text) ? 'The API account has no available credit or has reached its spending limit. Check billing, then try again.'
    : /429|rate.?limit/.test(text) ? 'The API rate limit was reached. Wait a moment, then try again.'
    : /thread not found|no rollout found|thread.{0,80}not loaded/.test(text) ? 'This chat is not loaded or is no longer available. Reopen it from Chats and try again.'
    : /request timed out|timed out waiting|deadline exceeded/.test(text) ? 'OpenAI did not answer in time. Check the network or VPN, then try again.'
    // 0.6.0: only real connection errors (the old check matched "econn" inside "Reconnecting").
    : /\bproxy\b|certificate|\btls\b|enotfound|econnrefused|econnreset|econnaborted|etimedout|ehostunreach|enetunreach|network (?:is )?unreachable|connection (?:refused|reset|closed|failed|error)|failed to connect|error sending request|fetch failed|dns error/.test(text) ? 'Could not connect. Check the network, proxy and certificate settings used by Codex, then try again.'
    : detail || 'The operation failed. Try again.';
  return { message, detail, needsAccount, pathProblem };
}
