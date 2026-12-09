import {pageContent,pageCard} from './pageContent';
import type {McpServerView} from '../backend/mcp';
import type {Tool} from '../protocol/Tool';
import {escapeHtml as e} from './escape';
import {icon} from './icons';
import {canMcpSignIn} from '../backend/mcpState';
import {mcpErrorLine,mcpReloadButton,mcpStatus,MCP_RELOADING_TEXT} from './mcpStatus';
import {mcpStateCell,mcpToolCount} from './mcpRows';
export type McpNode={kind:'server';server:McpServerView}|{kind:'tool';server:McpServerView;tool:Tool}|{kind:'resource'|'template';server:McpServerView;name:string;uri:string};
export function mcpContent(servers:McpServerView[],reloading=false):string {
 const button=(action:string,label:string,server:string,key=''):string=>`<button data-mcp-action="${action}" data-server="${e(server)}" data-key="${e(key)}">${label}</button>`;
 const rows=servers.map(server=>{
  const tools=server.details?Object.keys(server.details.tools).length:undefined,model={...server,tools};
  return `<section class="mcp-server" id="${e(server.id)}"><div class="mcp-compact-row" data-server="${e(server.id)}"><button type="button" class="mcp-disclosure" data-mcp-action="toggle" data-server="${e(server.id)}" aria-expanded="false" aria-controls="mcp-details-${e(server.id)}" title="Show tools and resources for ${e(server.name)}">${icon('plug')}<strong class="server-name">${e(server.name)}</strong></button>${mcpStateCell(model)}${mcpToolCount(model)}${button('test',`${icon('refresh')} Test`,server.id).replace('<button ',`<button ${server.test?.state==='testing'||server.status==='disabled'?'disabled ':''}`)}</div>${mcpErrorLine(model,server.id)}<div class="mcp-server-details" id="mcp-details-${e(server.id)}" data-mcp-details="${e(server.id)}" hidden><div class="server-detail-state">${mcpStatus(model)}${canMcpSignIn(server)?button('signIn',`${icon('key')} ${server.loginPending?'Waiting for sign-in…':'Sign in'}`,server.id):''}</div><h3>Tools (${tools??0})</h3><div class="actions">${Object.entries(server.details?.tools??{}).map(([key,tool])=>tool?button('tool',e(tool.title??tool.name),server.id,key):'').join('')||'<p class="muted">No tools available.</p>'}</div><h3>Resources and templates</h3><div class="actions">${(server.details?.resources??[]).map(resource=>button('resource',e(resource.title??resource.name),server.id,resource.uri)).join('')}${(server.details?.resourceTemplates??[]).map(resource=>button('template',e(resource.name),server.id,resource.uriTemplate)).join('')||'<p class="muted">No resources or templates available.</p>'}</div></div></section>`;
 }).join('');
 const actions=`<p class="description">Test discovers tools without a model call.</p><div class="actions mcp-page-actions"><button data-mcp-action="testAll"${!servers.length||servers.some(server=>server.test?.state==='testing')?' disabled':''}>${icon('refresh')} Test all</button>${mcpReloadButton('data-mcp-action="reload"',reloading)}<button data-mcp-action="settings">${icon('edit')} Edit MCP settings</button><button data-mcp-action="import">${icon('cloud-download')} Import from ~/.codex</button><button data-mcp-action="importClaude">${icon('cloud-download')} Import from Claude</button><button data-mcp-action="add">${icon('add')} Add server…</button></div><div id="mcpAddSlot"></div><p id="mcpNotice" class="note" role="status" aria-live="polite">${reloading?MCP_RELOADING_TEXT:''}</p><div class="mcp-list">${rows||'<p id="mcp-empty" class="muted">No MCP servers configured. Edit MCP settings or import servers to get started.</p>'}</div>`;
 return pageContent('MCP servers','Tools and data available to Codex in this Xedoc home.',`<div class="account-cards">${pageCard('mcp-controls','plug','Servers',actions)}</div>`);
}
/** 0.7.5: the Add server form. It is sent once with the page, outside the part that is redrawn, so typing is never lost. */
export function mcpAddForm():string {
 const field=(id:string,label:string,input:string,hint=''):string=>`<label class="mcp-add-field" for="${id}"><span>${label}</span>${input}${hint?`<small class="description">${hint}</small>`:''}</label>`;
 return `<section id="mcpAdd" class="mcp-add" hidden aria-labelledby="mcpAddTitle"><h3 id="mcpAddTitle">Add an MCP server</h3><form id="mcpAddForm" novalidate>
${field('mcpAddName','Name','<input id="mcpAddName" name="name" autocomplete="off" spellcheck="false" placeholder="for example docs" maxlength="64">','Letters, digits, _ or -.')}
<fieldset class="mcp-add-kind"><legend>Type</legend><label><input type="radio" name="kind" value="stdio" checked> Program on this PC</label><label><input type="radio" name="kind" value="http"> Web address</label></fieldset>
<div data-kind="stdio">${field('mcpAddCommand','Command','<input id="mcpAddCommand" name="command" autocomplete="off" spellcheck="false" placeholder="npx -y some-mcp-server">','The program and its arguments, as you would type them in a terminal.')}
${field('mcpAddEnv','Environment variables (optional)','<textarea id="mcpAddEnv" name="env" rows="3" spellcheck="false" placeholder="API_KEY=..."></textarea>','One per line: NAME=value. Values are saved in Xedoc\'s config.toml on this PC.')}</div>
<div data-kind="http" hidden>${field('mcpAddUrl','Web address','<input id="mcpAddUrl" name="url" autocomplete="off" spellcheck="false" placeholder="https://example.com/mcp">')}
${field('mcpAddToken','Token from an environment variable (optional)','<input id="mcpAddToken" name="token" autocomplete="off" spellcheck="false" placeholder="DOCS_TOKEN">','Codex sends it as "Authorization: Bearer …"; the token itself is not saved.')}
${field('mcpAddHeaders','Headers (optional)','<textarea id="mcpAddHeaders" name="headers" rows="2" spellcheck="false" placeholder="X-Team: blue"></textarea>','One per line: Name: value.')}</div>
<p id="mcpAddError" class="field-error" role="alert"></p>
<div class="actions"><button type="submit" class="primary" data-mcp-add="save">Save and test</button><button type="button" data-mcp-add="cancel">Cancel</button></div></form></section>`;
}
