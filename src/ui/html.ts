import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { chatContent } from './chatContent';

export function chatHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = randomBytes(24).toString('base64');
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview.js'));
  const icons = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'codicons', 'codicon.css'));
  const css = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'chat.css'));
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource}; img-src ${webview.cspSource} data: blob:; media-src ${webview.cspSource} data:; connect-src 'none'; font-src ${webview.cspSource}; base-uri 'none'; form-action 'none';">
<link rel="stylesheet" href="${css}"><link rel="stylesheet" href="${icons}"><title>Chat</title></head><body data-chat-theme="vscode">
${chatContent()}
<script nonce="${nonce}" src="${script}"></script></body></html>`;
}
