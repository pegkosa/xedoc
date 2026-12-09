import {mcpPresentation,mcpShortError,type McpDisplay} from '../backend/mcpState';
import {escapeHtml as e} from './escape';
import {icon} from './icons';
export function mcpStatus(server:McpDisplay):string {const state=mcpPresentation(server);return `<span class="mcp-status mcp-${state.tone}" title="${e(state.label)}">${icon(state.glyph)}<span>${e(state.label)}</span></span>`;}
export function mcpTestResult(server:McpDisplay):string {if(!server.test)return '';return `<span class="mcp-test-result ${server.test.state==='error'?'error-text':''}" role="status">${server.test.state==='testing'?`${icon('loading')} Testing…`:server.test.state==='ok'?`${icon('check')} OK (${server.test.tools??0} ${(server.test.tools??0)===1?'tool':'tools'})`:''}</span>`;}
export function mcpErrorCopy(server:McpDisplay,id:string):string {const error=server.error??server.test?.error;return error?`<button type="button" class="mcp-error-copy" data-copy-key="mcp-error:${e(id)}" data-copy-text="${e(error)}" title="Copy the full technical error" aria-label="Copy details">Copy details</button>`:'';}
/** One short line; the full technical text is in the tooltip and behind Copy details (0.5.4). */
/** "Reload settings" (0.5.5): reads the MCP settings file again and restarts the servers. While it runs, every redraw shows it. */
export const MCP_RELOAD_TITLE='Read the MCP settings again and restart the servers (use it after you edit MCP settings)';
export function mcpReloadButton(attribute:string,reloading=false):string{return `<button type="button" ${attribute}${reloading?' disabled aria-busy="true"':''} title="${MCP_RELOAD_TITLE}">${reloading?`${icon('loading codicon-modifier-spin')} Reloading…`:`${icon('debug-restart')} Reload settings`}</button>`;}
export const MCP_RELOADING_TEXT='Reloading MCP settings… The servers restart; this can take a few seconds.';
export function mcpErrorMessage(server:McpDisplay):string {const error=server.error??server.test?.error;if(!error&&server.reach&&!server.reach.ok&&server.status!=='disabled'){const state=mcpPresentation(server);return `<p class="mcp-error-message" role="alert" title="${e(state.detail??state.label)}">${icon('debug-disconnect')}<span>${e(state.label)}</span></p>`;}return error?`<p class="mcp-error-message" role="alert" title="${e(error)}">${icon('warning')}<span>${e(mcpShortError(error))}</span></p>`:'';}
/** Settings and MCP pages: the short error and Copy details on their own line under the server row (0.5.4). */
export function mcpErrorLine(server:McpDisplay,id:string):string {return server.error??server.test?.error??(server.reach&&!server.reach.ok&&server.status!=='disabled'?'reach':undefined)?`<div class="mcp-error-line">${mcpErrorMessage(server)}${mcpErrorCopy(server,id)}</div>`:'';}
