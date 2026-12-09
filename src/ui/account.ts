import type * as vscode from 'vscode';
import type { AccountState } from '../backend/account';
import { nativePage } from './page';
import { accountContent, type AccountDetails } from './accountContent';

export function accountHtml(webview: vscode.Webview, extension: vscode.Uri, state: Partial<AccountState>, details: AccountDetails,epoch=''): string {
  return nativePage(webview, extension, 'Xedoc Settings', accountContent(state, details),'account',epoch);
}
