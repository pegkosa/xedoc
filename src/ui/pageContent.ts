import {escapeHtml} from './escape';
import {icon} from './icons';

export function pageContent(title:string,subtitle:string,body:string,rootId='',sectionId=''):string {
 return `<div class="page-surface${rootId==='settingsRoot'?' settings-page':''}"${rootId?` id="${escapeHtml(rootId)}"`:''}><div class="account-main"${sectionId?` id="${escapeHtml(sectionId)}"`:''}>${title==='Xedoc Settings'?'':settingsLink()}<header class="page-heading settings-heading"><h1>${escapeHtml(title)}</h1><p class="muted">${escapeHtml(subtitle)}</p></header>${body}</div></div>`;
}
export function pageCard(id:string,glyph:string,title:string,body:string,chip='',extraClass='',titleAction=''):string {
 return `<section class="account-card xedoc-card${extraClass?' '+escapeHtml(extraClass):''}"${id?` id="${escapeHtml(id)}"`:''} tabindex="-1"><h2>${titleAction?`<button class="card-heading-link" data-action="${escapeHtml(titleAction)}">${icon(glyph)}${escapeHtml(title)}</button>`:`${icon(glyph)}${escapeHtml(title)}`}${chip}</h2>${body}</section>`;
}
export const settingsLink=():string=>'<div class="page-back"><button class="link-button" data-action="account" aria-label="Back to Xedoc Settings"><span class="codicon codicon-chevron-left" aria-hidden="true"></span>Xedoc Settings</button></div>';
