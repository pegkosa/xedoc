import type { ChatState,ChatRow } from '../src/chat/state';
import { modePreset } from '../src/chat/modes';
import { patchCounts,pathInFolder,type ChangedFile } from '../src/chat/changedFiles';
type UndoFile={key:number;path:string;from?:string;action:'undo'|'delete'|'restore'|'moveBack';count:number;ok:boolean;reason?:string};
interface EditMessage {type:string;kind?:'edit'|'rewind'|'fork';turnId?:string;text?:string;files?:UndoFile[];notice?:string}
/** The message box (composer) lent to Edit and Undo: the user's own draft is kept and comes back afterwards. */
export interface ComposerHooks {begin(text:string):void;end():void;changed():void}
/** Short words for the file list; the full reason stays in the tooltip. */
function shortReason(reason='Cannot undo.'):string{
  const text=reason.replace(/^Cannot undo:\s*/,'').replace(/\.$/,'');
  return /changed again later/.test(text)?'changed again later':/changed after Codex created/.test(text)?'changed after Codex':/different file now has/.test(text)?'replaced by another file':/outside this chat folder/.test(text)?'outside this folder':/moved file is missing/.test(text)?'renamed file is missing':/old name exists again/.test(text)?'old name is used again':/missing now/.test(text)?'file is missing':text;
}
function fileDetail(file:UndoFile):string{
  if(!file.ok)return "can't undo · "+shortReason(file.reason);
  return file.action==='delete'?'new file · will be removed':file.action==='restore'?'deleted · will come back':file.action==='moveBack'?`renamed · back from ${file.from??''}`:file.count===1?'1 change':`${file.count} changes`;
}
const node=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const glyph=(name:string)=>{const icon=document.createElement('i');icon.className='codicon codicon-'+name;icon.setAttribute('aria-hidden','true');return icon;};
export class ChatTools {
  private matches:HTMLElement[][]=[];private current=0;
  /** Edit / Undo happen in the message box (0.5.4 redesign): no dialog. */
  private edit:{kind:'edit'|'rewind';turnId:string;busy:boolean}|undefined;private requested:{turnId:string;kind:'edit'|'rewind'}|undefined;
  constructor(private post:(message:unknown)=>void,private state:()=>ChatState|undefined,private closeMenus:()=>void,private composer:ComposerHooks){
    document.addEventListener('keydown',event=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='f'){event.preventDefault();event.stopPropagation();this.openSearch();}
      if(!node('chatFind').hidden&&event.target instanceof Node&&node('chatFind').contains(event.target)){
        if(event.key==='Escape'){event.preventDefault();this.closeSearch();}if(event.key==='Enter'){event.preventDefault();this.next(event.shiftKey?-1:1);}
      }
    },true);
    node('findText').addEventListener('input',()=>{this.current=0;this.search();});node('findNext').addEventListener('click',()=>this.next(1));node('findPrevious').addEventListener('click',()=>this.next(-1));node('findClose').addEventListener('click',()=>this.closeSearch());
    node('editCancel').addEventListener('click',()=>this.cancel());
  }
  get editing():boolean{return !!this.edit;}
  get busy():boolean{return !!this.edit?.busy;}
  /** Send the edited text (and for Undo the ticked files). */
  submit(text:string):void{
    if(!this.edit||this.edit.busy)return;this.edit.busy=true;this.composer.changed();
    this.post({type:'submitEdit',text,skip:[...node('undoFiles').querySelectorAll<HTMLInputElement>('input:not(:checked)')].map(input=>input.value)});
  }
  cancel():void{if(!this.edit&&!this.requested)return;this.requested=undefined;this.post({type:'cancelEdit'});this.leave();}
  private leave():void{
    if(!this.edit)return;this.edit=undefined;node('editBar').hidden=true;node('undoPanel').hidden=true;node('undoFiles').replaceChildren();document.body.classList.remove('editing');this.mark();this.composer.end();
  }
  /** The message being edited gets a frame; everything after it fades (it will be replaced). */
  private mark():void{
    let after=false;const turnId=this.edit?.turnId;
    for(const item of document.querySelectorAll<HTMLElement>('#messages > *')){
      const target=!!turnId&&item.classList.contains('user')&&item.dataset.turnId===turnId&&!after;
      item.classList.toggle('edit-target',target);item.classList.toggle('edit-after',after&&!target);if(target)after=true;
    }
  }
  decorate(row:ChatRow,article:HTMLElement):void{
    if(row.kind!=='user'||!row.turnId||article.querySelector('.message-actions'))return;
    // 0.6.0 "A": a message added while Codex worked also gets the options. Codex goes back only to the start of an answer,
    // so its first and added messages are put into the message box together (the tooltips say so).
    const first=this.state()?.rows.find(item=>item.kind==='user'&&item.turnId===row.turnId);const added=!!first&&first.id!==row.id;
    const actions=document.createElement('div');actions.className='message-actions';actions.setAttribute('aria-label','Message actions');
    const together=' Codex goes back to the start of this answer, so your first and added messages are put in the message box together.';
    for(const [kind,label,icon,title] of [['edit','Edit','edit',added?'Edit from the start of this answer. Files stay as they are.'+together:'Edit this message in the message box. Files stay as they are.'],['rewind','Undo','discard',added?'Undo the file changes Codex made from the start of this answer, then edit.'+together:'Undo the file changes Codex made from here, then edit this message.'],['fork','Fork','repo-forked',added?'Continue in a new chat from the previous answer. Your first and added messages are put in its message box, not sent.':'Continue in a new chat from this message.']] as const){
      const button=document.createElement('button');button.type='button';button.title=title;button.dataset.messageAction=kind;button.append(glyph(icon),document.createTextNode(label));
      button.addEventListener('click',()=>{this.closeMenus();if(kind==='fork'){this.post({type:'forkHere',turnId:row.turnId,rowId:row.id});return;}if(this.edit)this.cancel();this.requested={turnId:row.turnId!,kind};this.post({type:'prepareEdit',turnId:row.turnId,kind,rowId:row.id});});actions.append(button);
    }article.append(actions);
  }
  /** 0.6.0 (P2): the end of each answer (files card, plan bar) is built once and reused while it does not change. */
  private ends=new Map<string,{key:string;nodes:HTMLElement[]}>();
  appendEnd(nodes:HTMLElement[],state:ChatState,row:ChatRow):void{
    if(!row.turnId)return;const turnId=row.turnId;const index=this.turnIndex(state);if(index.last.get(turnId)!==row.id||state.turns?.[turnId]?.status==='inProgress'||state.turnId===turnId&&state.running)return;
    const files:ChangedFile[]=state.changedFiles?.[turnId]??(index.byTurn.get(turnId)??[]).flatMap(item=>(item.changes??[]).map((change,index)=>({path:change.path,...patchCounts(change.diff),rowId:item.id,index})));
    const planReady=!!(state.plan&&!state.running&&!state.starting&&state.turns?.[turnId]?.status==='completed'&&index.lastAssistantTurn===turnId);
    const key=JSON.stringify([files.map(file=>[file.path,file.added,file.removed,file.rowId??'',file.index]),planReady?state.plan!.previousMode:'']);
    const cached=this.ends.get(turnId);if(cached&&cached.key===key){nodes.push(...cached.nodes);return;}
    const built:HTMLElement[]=[];this.buildEnd(built,state,turnId,files,planReady);this.ends.set(turnId,{key,nodes:built});nodes.push(...built);
  }
  /** 0.6.0 (P2): one pass over the rows per state, instead of one filter per answer (that was slow in long chats). */
  private indexes=new WeakMap<ChatState,{last:Map<string,string>;byTurn:Map<string,ChatRow[]>;lastAssistantTurn?:string}>();
  private turnIndex(state:ChatState){
    let index=this.indexes.get(state);if(index)return index;
    index={last:new Map(),byTurn:new Map()};
    for(const item of state.rows){if(item.kind==='assistant')index.lastAssistantTurn=item.turnId;if(!item.turnId)continue;index.last.set(item.turnId,item.id);const list=index.byTurn.get(item.turnId);if(list)list.push(item);else index.byTurn.set(item.turnId,[item]);}
    this.indexes.set(state,index);return index;
  }
  private buildEnd(nodes:HTMLElement[],state:ChatState,turnId:string,files:ChangedFile[],planReady:boolean):void{
    if(files.length){const strip=document.createElement('div');strip.className='changed-files';strip.setAttribute('aria-label','Files changed in this turn');const heading=document.createElement('strong');heading.append(glyph('files'),document.createTextNode(`${files.length} ${files.length===1?'file':'files'} changed`));strip.append(heading);
      files.forEach((file,index)=>{const button=document.createElement('button');button.type='button';button.title='Open diff · '+file.path;const name=document.createElement('span');name.textContent=pathInFolder(file.path,state.cwd);const count=document.createElement('small');count.textContent=file.added===null?'Binary':`+${file.added} −${file.removed}`;button.append(glyph('diff'),name,count);button.addEventListener('click',()=>this.post(file.rowId?{type:'diff',rowId:file.rowId,index:file.index}:{type:'changedDiff',turnId,index}));strip.append(button);});nodes.push(strip);
    }
    if(planReady&&state.plan){const bar=document.createElement('div');bar.className='plan-actions';const text=document.createElement('span');text.textContent='Plan ready · '+modePreset(state.plan.previousMode).label;const button=document.createElement('button');button.type='button';button.className='primary';button.dataset.doPlan='true';button.title='Execute this plan in '+modePreset(state.plan.previousMode).label;button.append(glyph('play'),document.createTextNode('Do it'));button.addEventListener('click',()=>{button.disabled=true;this.post({type:'doPlan'});});bar.append(text,button);nodes.push(bar);}
  }
  receive(message:EditMessage):void{
    if(message.type==='findInChat'){this.openSearch();return;}
    if(message.type==='editClosed'){this.requested=undefined;this.leave();return;}
    if(message.type==='actionError'){if(this.edit){this.edit.busy=false;this.composer.changed();}this.requested=undefined;return;}
    if(message.type!=='editDialog'||message.kind==='fork')return;
    const kind=message.kind==='rewind'?'rewind':'edit';
    if(!this.edit){const turnId=message.turnId??this.requested?.turnId;if(!turnId)return;this.requested=undefined;this.edit={kind,turnId,busy:false};document.body.classList.add('editing');this.composer.begin(message.text??'');}
    else this.edit.busy=false;
    const rewind=kind==='rewind';
    node('editBar').hidden=false;node('editIcon').className='codicon codicon-'+(rewind?'discard':'edit');
    node('editTitle').textContent=rewind?'Undo and edit message':'Editing message';
    node('undoPanel').hidden=!rewind;
    const files=message.files??[];
    node('undoFiles').replaceChildren(...files.map(file=>{
      const label=document.createElement('label');label.className='undo-file'+(file.ok?'':' blocked');label.title=file.ok?file.path:`${file.path}\n${file.reason??'Cannot undo.'}`;
      const input=document.createElement('input');input.type='checkbox';input.value='@'+file.key;input.checked=file.ok;input.disabled=!file.ok;input.setAttribute('aria-label',(file.ok?'Undo ':'Cannot undo ')+file.path);
      input.addEventListener('change',()=>this.count());
      const path=document.createElement('span');path.className='undo-path';path.textContent=file.path;
      const detail=document.createElement('small');detail.textContent=fileDetail(file);
      label.append(input,glyph(file.ok?'file':'warning'),path,detail);return label;}));
    node('undoEmpty').hidden=files.length>0;
    const notice=node('undoNotice');notice.hidden=!message.notice;notice.textContent=message.notice??'';
    this.count();this.mark();this.composer.changed();
  }
  private count():void{const all=[...node('undoFiles').querySelectorAll<HTMLInputElement>('input')];const usable=all.filter(input=>!input.disabled);node('undoCount').textContent=all.length?`${usable.filter(input=>input.checked).length} of ${all.length} selected`:'';}
  private openSearch():void{this.closeMenus();node('chatFind').hidden=false;node<HTMLInputElement>('findText').focus();node<HTMLInputElement>('findText').select();this.search();}
  refresh():void{if(!node('chatFind').hidden)this.search();if(this.edit)this.mark();}
  private closeSearch():void{node('chatFind').hidden=true;this.clearMarks();node('input').focus();}
  private clearMarks():void{for(const mark of document.querySelectorAll('mark.chat-match'))mark.replaceWith(document.createTextNode(mark.textContent??''));node('messages').normalize();this.matches=[];}
  private search():void{
    this.clearMarks();const query=node<HTMLInputElement>('findText').value;if(!query){node('findCount').textContent='0 matches';return;}
    const pattern=new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu');
    for(const body of document.querySelectorAll('#messages .row > .body')){
      const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);const texts:{node:Text;start:number;end:number}[]=[];let item:Node|null;let content='';
      while((item=walker.nextNode()))if(!item.parentElement?.closest('button,textarea,.msg-time')){const text=item as Text;const start=content.length;content+=text.data;texts.push({node:text,start,end:content.length});}
      const found=[...content.matchAll(pattern)].map(match=>({start:match.index,end:match.index+match[0].length,nodes:[] as HTMLElement[]}));
      for(const text of texts){const matches=found.filter(match=>match.start<text.end&&match.end>text.start);if(!matches.length)continue;const fragment=document.createDocumentFragment();let offset=0;
        for(const match of matches){const start=Math.max(0,match.start-text.start),end=Math.min(text.node.length,match.end-text.start);fragment.append(document.createTextNode(text.node.data.slice(offset,start)));const mark=document.createElement('mark');mark.className='chat-match';mark.textContent=text.node.data.slice(start,end);fragment.append(mark);match.nodes.push(mark);offset=end;}fragment.append(document.createTextNode(text.node.data.slice(offset)));text.node.replaceWith(fragment);
      }this.matches.push(...found.map(match=>match.nodes));
    }this.selectMatch(false);
  }
  private next(delta:number):void{this.current+=delta;this.selectMatch(true);}
  private selectMatch(scroll:boolean):void{
    this.current=(this.current%this.matches.length+this.matches.length)%this.matches.length||0;this.matches.forEach((group,index)=>group.forEach(mark=>mark.classList.toggle('current-match',index===this.current)));node('findCount').textContent=this.matches.length?`${this.current+1} of ${this.matches.length}`:'0 matches';
    const active=this.matches[this.current]?.[0];if(active){let parent=active.parentElement;while(parent){if(parent instanceof HTMLDetailsElement)parent.open=true;parent=parent.parentElement;}if(scroll)active.scrollIntoView({block:'center'});}
  }
}
