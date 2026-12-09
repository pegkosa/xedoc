import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { escapeHtml } from './escape';

export function nativePage(webview: vscode.Webview, extension: vscode.Uri, title: string, body: string, entry = 'account',epoch=''): string {
  const nonce = randomBytes(24).toString('base64');
  const asset = (...path: string[]): vscode.Uri => webview.asWebviewUri(vscode.Uri.joinPath(extension, ...path));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; font-src ${webview.cspSource}; media-src ${webview.cspSource} data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><link rel="stylesheet" href="${asset('media', 'pages.css')}"><link rel="stylesheet" href="${asset('dist', 'codicons', 'codicon.css')}"><title>${escapeHtml(title)}</title></head><body class="native-page account-page" data-page-epoch="${escapeHtml(epoch)}"><main class="native-content">${body}</main><script nonce="${nonce}" src="${asset('dist', `${entry}.js`)}"></script></body></html>`;
}
