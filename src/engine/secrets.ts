/** Display/export redaction only. Always keep the source history unchanged. */
export const SECRET_MASK = '[REDACTED]';

export interface SecretMasker {
  mask(text: string): string;
  /** Invalid setting entries are ignored; report these separately in Settings. */
  readonly invalidPatterns: readonly string[];
}

/** Custom patterns are JavaScript regular-expression sources, without / delimiters. */
export function createSecretMasker(patterns: readonly string[] = []): SecretMasker {
  const custom: RegExp[] = [];
  const invalidPatterns: string[] = [];
  for (const pattern of patterns) {
    try { custom.push(new RegExp(pattern, 'g')); }
    catch { invalidPatterns.push(pattern); }
  }
  return {
    invalidPatterns,
    mask(text: string): string {
      let masked = text
        // Include incomplete blocks so a streamed private key never appears after BEGIN.
        .replace(/-----BEGIN ([A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|$)/g, SECRET_MASK)
        .replace(/(?<![A-Za-z0-9_-])sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{12,}\b/g, SECRET_MASK)
        .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, SECRET_MASK)
        .replace(/(\b(?:password|passwd|pwd|aws_secret_access_key|aws_session_token)\b["']?[ \t]*[:=][ \t]*)(\[REDACTED\]|(["']|`+)(?:\\.|(?!\3)[\s\S])*(?:\3|$)|[^\s"'`;&,}\]]+)/gi,
          (_match, prefix: string, value: string) => `${prefix}${quotedMask(value)}`)
        .replace(/(\bauthorization\b["']?[ \t]*:[ \t]*["']?bearer[ \t]+)[A-Za-z0-9._~+/-]+=*/gi, `$1${SECRET_MASK}`)
        // The minimum avoids masking prose such as "Bearer tokens expire".
        .replace(/(\bbearer[ \t]+)([A-Za-z0-9._~+/-]{8,}=*)/gi,
          (match, prefix: string, token: string) => /^(?:authentication|authorization|credentials?)$/i.test(token) ? match : `${prefix}${SECRET_MASK}`)
        .replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{8,}\b/g,
          token => isJwt(token) ? SECRET_MASK : token);
      for (const pattern of custom) {
        // Empty matches add no secrecy and would obscure every character.
        masked = masked.replace(pattern, match => match.length ? SECRET_MASK : match);
      }
      return masked;
    },
  };
}

function quotedMask(value: string): string {
  const quote = value.match(/^(["']|`+)/)?.[0];
  return quote ? `${quote}${SECRET_MASK}${quote}` : SECRET_MASK;
}

function isJwt(token: string): boolean {
  try {
    const [header, payload] = token.split('.');
    const decode = (part: string) => JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as unknown;
    const parsedHeader = decode(header!);
    const parsedPayload = decode(payload!);
    return !!parsedHeader && typeof parsedHeader === 'object' && !Array.isArray(parsedHeader)
      && 'alg' in parsedHeader && typeof parsedHeader.alg === 'string'
      && !!parsedPayload && typeof parsedPayload === 'object' && !Array.isArray(parsedPayload);
  } catch { return false; }
}

/** Reuse createSecretMasker for many rows or streaming updates to compile settings once. */
export function maskSecrets(text: string, patterns: readonly string[] = []): string {
  return createSecretMasker(patterns).mask(text);
}
