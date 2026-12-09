import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import type { SidebarModel } from './sidebarContent';
import type { SidebarFailure } from './sidebarErrors';
import type { CatalogNode } from '../chat/catalogTree';
export type ChatNode = CatalogNode;

export class SidebarView implements vscode.WebviewViewProvider, vscode.Disposable {
  error?: SidebarFailure;
  allFolders = false;
  searchText = '';
  filter: SidebarModel['filter'] = 'all';
  activeOnly = false;
  selection: string[] = [];
  private view?: vscode.WebviewView;
  private webview?: vscode.Webview;
  private ready = false;
  private searchPending = false;
  private generation=0;private bindings:vscode.Disposable[]=[];private pending:unknown[]=[];
  constructor(private readonly extension: vscode.Uri, private readonly model: () => SidebarModel, private readonly message: (value: unknown) => Promise<void>, private readonly kind: 'chats' | 'mcp' = 'chats') {}
  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;this.ready=false;const generation=++this.generation;
    for(const disposable of this.bindings)disposable.dispose();this.bindings=[];
    const webview = view.webview;this.webview=webview;const bindings=this.bindings;
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extension, 'media'), vscode.Uri.joinPath(this.extension, 'dist')] };
    const nonce = randomBytes(24).toString('base64');
    const asset = (...parts: string[]): vscode.Uri => webview.asWebviewUri(vscode.Uri.joinPath(this.extension, ...parts));
    webview.html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; media-src ${webview.cspSource} data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><link rel="stylesheet" href="${asset('media','sidebar.css')}"><link rel="stylesheet" href="${asset('dist','codicons','codicon.css')}"><title>Xedoc</title></head><body data-view="${this.kind}"><div id="sidebar" data-vscode-context='{"preventDefaultContextMenuItems":true}'></div><script nonce="${nonce}" src="${asset('dist','sidebar.js')}"></script></body></html>`;
    this.bindings.push(webview.onDidReceiveMessage(value => {
      if(this.view!==view||generation!==this.generation)return;
      if (value?.type === 'ready') { this.ready = true; this.lastModel = undefined; this.refresh();this.flush(); if (this.searchPending) this.focusSearch(); }
      void this.message(value);
    }));
    this.bindings.push(view.onDidDispose(()=>{if(this.view===view&&generation===this.generation){this.view=undefined;this.webview=undefined;this.ready=false;}for(const binding of bindings)binding.dispose();}));
    if(view.onDidChangeVisibility)this.bindings.push(view.onDidChangeVisibility(()=>{if(this.view===view&&view.visible){this.lastModel=undefined;this.refresh();void this.message({type:'viewVisible'});}}));
    this.refresh();
  }
  private flush():void {const messages=this.pending.splice(0);for(const message of messages)void this.postMessage(message);}
  /** 0.6.0 (P4): the view is sent its content only when it changed (before: 25 full redraws per second while Codex worked). */
  private lastModel: string | undefined;
  /** The next refresh is sent even when nothing changed (a Refresh the user asked for redraws the view). */
  redrawNext(): void { this.lastModel = undefined; }
  refresh(): void { if(this.view&&this.ready){const model=this.model();try{if(this.kind==='mcp')this.view.description='';}catch{this.view=undefined;this.webview=undefined;this.ready=false;return;}const json=JSON.stringify(model);if(json===this.lastModel)return;this.lastModel=json;void this.postMessage({type:'sidebarState',model});} }
  async postMessage(value:unknown):Promise<boolean>{
    const view=this.view,webview=this.webview,generation=this.generation;if(!view||!webview||!this.ready){if((value as {type?:string})?.type!=='sidebarState'&&this.pending.length<50)this.pending.push(value);return false;}
    try{return await webview.postMessage(value);}catch{if(this.view===view&&generation===this.generation){this.view=undefined;this.webview=undefined;this.ready=false;}return false;}
  }
  focusSearch(): void { this.searchPending = true; if (this.view && this.ready) { this.searchPending = false; void this.postMessage({ type: 'focusSearch' }); } }
  dispose(): void { this.generation++;this.view=undefined;this.webview=undefined;this.ready=false;for(const binding of this.bindings)binding.dispose();this.bindings=[];this.pending=[]; }
}
