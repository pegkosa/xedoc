import * as vscode from 'vscode';
import { basename, isAbsolute, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FileUpdateChange } from '../protocol/v2/FileUpdateChange';
import { patchDiff } from '../chat/diff';

export class PatchDiffs implements vscode.TextDocumentContentProvider, vscode.Disposable {
  constructor(private readonly mask:(text:string)=>string=text=>text){}
  private documents = new Map<string, string>();
  private registration = vscode.workspace.registerTextDocumentContentProvider('xedoc-diff', this);
  private closing = vscode.workspace.onDidCloseTextDocument(document => { if (document.uri.scheme === 'xedoc-diff') this.documents.delete(document.uri.toString()); });
  provideTextDocumentContent(uri: vscode.Uri): string { return this.documents.get(uri.toString()) ?? 'This patch preview has expired. Reopen it from the chat.'; }
  async show(cwd: string, change: FileUpdateChange, completed: boolean): Promise<void> {
    const destination = change.kind.type === 'update' && change.kind.move_path ? change.kind.move_path : change.path;
    const path = completed ? destination : change.path;
    let current: string | undefined;
    try { current = new TextDecoder('utf-8', { fatal: true }).decode(await vscode.workspace.fs.readFile(vscode.Uri.file(isAbsolute(path) ? path : resolve(cwd, path)))); }
    catch (error) { if (!(error instanceof vscode.FileSystemError) || error.code !== 'FileNotFound') throw error; }
    const result = patchDiff(change, current, completed);
    const id = randomUUID();
    const uri = (side: string, content: string): vscode.Uri => {
      const value = vscode.Uri.from({ scheme: 'xedoc-diff', path: `/${id}/${side}/${this.mask(basename(destination))}` }); this.documents.set(value.toString(), this.mask(content)); return value;
    };
    await vscode.commands.executeCommand('vscode.diff', uri('before', result.before), uri('after', result.after), `${this.mask(basename(destination))} · ${result.excerpt ? 'recorded patch excerpts' : 'patch'} (read only)`, { preview: true });
  }
  dispose(): void { this.registration.dispose(); this.closing.dispose(); this.documents.clear(); }
}
