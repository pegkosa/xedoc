import {mcpPresentation,MCP_UNREACHABLE,type McpDisplay} from '../backend/mcpState';
import {escapeHtml as e} from './escape';
import {icon} from './icons';
/** The state column shows ONLY the server state (0.5.4: no test result mixed in). "Cannot reach the server" is too
 *  long for the narrow column: the column shows its red icon, and the line under the server shows the words (0.7.1). */
export function compactMcpStatus(server:McpDisplay):string {
 let state=mcpPresentation(server);if(server.test?.state==='testing')state={label:'Testing…',glyph:'loading',tone:'neutral'};
 const iconOnly=state.label===MCP_UNREACHABLE;
 return `<span class="mcp-status compact-status mcp-${state.tone}${server.test?' mcp-test-result':''}${iconOnly?' icon-only':''}" title="${e(state.detail??state.label)}" aria-label="${e(state.detail??state.label)}">${icon(state.glyph)}${iconOnly?'':`<span>${e(state.label)}</span>`}</span>`;
}
/** 0.7.1: the tool count of the last Test is plain gray text (its time in the tooltip): it never looks like a live connection. */
export function mcpToolCount(server:McpDisplay):string {const count=server.test?.state==='ok'?server.test.tools:server.tools;const title=server.test?.state==='ok'?` title="Tools found by the test${server.test.at?` at ${new Date(server.test.at).toLocaleTimeString('en-GB',{hour12:false,hour:'2-digit',minute:'2-digit'})}`:''}"`:'';return `<span class="server-tools muted"${title}>${count??'—'} ${count===1?'tool':'tools'}</span>`;}

export function mcpStateCell(server:McpDisplay,signIn=''):string {return `<span class="mcp-state-cell">${signIn&&!server.error&&server.test?.state!=='error'?signIn:compactMcpStatus(server)}</span>`;}
