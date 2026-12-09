import type {McpServerStatus} from '../protocol/v2/McpServerStatus';
export interface McpTestResult {state:'testing'|'ok'|'error';tools?:number;error?:string;at?:number}
export interface McpDisplay {status:string;error?:string;test?:McpTestResult;tools?:number;/** a Codex tool call of this server is running now (0.5.6) */inUse?:boolean;/** 0.7.1: can the addresses in its settings be reached? */reach?:{ok:boolean;hosts:string[]}}
/** In 0.173.0 httpOrigin is null for stdio; notLoggedIn means supported OAuth needs login. */
export function canMcpSignIn(server:{details?:McpServerStatus;status?:string}):boolean {
 const details=server.details;return !!details?.httpOrigin&&server.status!=='disabled'&&details.runtimeStatus!=='disabled'&&(details.authStatus==='notLoggedIn'||details.authStatus==='oAuth'&&(details.runtimeStatus==='authenticationRequired'||server.status==='authenticationRequired'));
}
export function mcpSummary(servers:readonly McpDisplay[]):string {const problems=servers.filter(server=>mcpPresentation(server).tone==='error').length;return `${servers.length} configured${problems?` · ${problems} with a problem`:''}`;}
/** One short, useful sentence for a technical MCP error. The full text stays available (tooltip, Copy details). */
export function mcpShortError(error:string|undefined):string {
 const text=(error??'').toLowerCase();
 if(mcpUnreachableError(text))return MCP_UNREACHABLE;
 if(/timed? ?out|timeout|deadline/.test(text))return 'The server did not answer in time.';
 if(/not found|no such file|enoent|cannot find|spawn|launcher/.test(text))return 'The server program was not found. Check its command in MCP settings.';
 if(/\b401\b|\b403\b|unauthori[sz]ed|forbidden|token|auth|login|credential/.test(text))return 'Sign-in or token problem. Check the server credentials.';
 return 'The server could not start.';
}
/** 0.7.1: few states, each useful: OK, In use, Cannot reach the server, Error; rarely Sign in and Off. */
export const MCP_UNREACHABLE='Cannot reach the server';
const MCP_UNREACHABLE_HINT='Check the VPN or network connection.';
export function mcpUnreachableError(text:string):boolean {return /handshak|transport|connect|econnrefused|enotfound|eai_again|network|dns|tls|certificate|unreachable|error sending request|request failed|socket|reset by peer/i.test(text);}
export function mcpPresentation(server:McpDisplay):{label:string;glyph:string;tone:'ok'|'error'|'warning'|'active'|'neutral';detail?:string} {
 const error=server.error??(server.test?.state==='error'?server.test.error:undefined);
 if(server.status==='disabled')return {label:'Off',glyph:'circle-slash',tone:'neutral',detail:'Turned off in the MCP settings'};
 if(error&&mcpUnreachableError(error))return {label:MCP_UNREACHABLE,glyph:'debug-disconnect',tone:'error',detail:`${MCP_UNREACHABLE}. ${MCP_UNREACHABLE_HINT}`};
 if(server.reach&&!server.reach.ok)return {label:MCP_UNREACHABLE,glyph:'debug-disconnect',tone:'error',detail:`${MCP_UNREACHABLE}: ${server.reach.hosts.join(', ')}. ${MCP_UNREACHABLE_HINT}`};
 if(error||server.status==='failed')return {label:'Error',glyph:'error',tone:'error',detail:mcpShortError(error)};
 if(server.status==='authenticationRequired')return {label:'Sign in',glyph:'key',tone:'warning',detail:'The server needs you to sign in'};
 if(server.inUse)return {label:'In use',glyph:'sync codicon-modifier-spin',tone:'active',detail:'Codex is using a tool of this server now'};
 return {label:'OK',glyph:'pass-filled',tone:'ok',detail:server.status==='connected'?'OK: Codex started it for an open chat':server.status==='starting'?'OK: Codex is starting it':'OK: Codex starts it when a chat needs it'};
}
