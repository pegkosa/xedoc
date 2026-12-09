import * as vscode from 'vscode';
import { extname } from 'node:path';
import { soundSettings, soundFor, type SoundChoice, type SoundEvent, type SoundSettings } from '../chat/sounds';

export class Sounds implements vscode.Disposable {
  constructor(private readonly extension: vscode.Uri, private readonly target: () => vscode.Webview | undefined,private readonly files:()=>Partial<Record<string,string>>=()=>({})) {}
  settings(): SoundSettings { return soundSettings(vscode.workspace.getConfiguration('xedoc').get<Partial<SoundSettings>>('sound', {})); }
  async event(event: SoundEvent, visible: boolean): Promise<void> { await this.play(soundFor(this.settings(), event, visible),false,undefined,this.files()[event==='finish'?'onFinish':event==='approval'?'onApproval':'onError']); }
  async play(choice: SoundChoice, test = false, target?: Pick<vscode.Webview,'postMessage'|'asWebviewUri'>,customFile?:string): Promise<void> {
    if (choice === 'none') return;
    const webview = target ?? this.target();
    if (!webview) return;
    let source: string;
    if (choice === 'custom') {
      const file = customFile??this.settings().customFile; const extension = extname(file).toLowerCase();
      const mime = extension === '.wav' ? 'audio/wav' : extension === '.mp3' ? 'audio/mpeg' : extension === '.ogg' ? 'audio/ogg' : undefined;
      if (!mime || !file) throw new Error('Choose a .wav, .mp3 or .ogg file on the event’s Custom file option.');
      const uri = vscode.Uri.file(file); const stat = await vscode.workspace.fs.stat(uri);
      if (stat.size > 10 * 1024 * 1024) throw new Error('Custom sound must be 10 MB or smaller.');
      source = `data:${mime};base64,${Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('base64')}`;
    } else source = webview.asWebviewUri(vscode.Uri.joinPath(this.extension, 'media', 'sounds', `${choice}.wav`)).toString();
    try { await webview.postMessage({ type: 'sound', source, volume: this.settings().volume, test }); }
    catch { /* A tab may close while its custom audio file is being read. */ }
  }
  dispose():void { /* The shared page host owns its panel. */ }
}
