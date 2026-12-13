import { popupContent, type PopupContext, type PopupKind } from '../src/ui/chatPopups';
export class ChatPopups {
  private current?: PopupKind;
  private query='';
  private restoreTarget?: HTMLElement;
  constructor(private readonly root: HTMLElement, private readonly anchors: Record<PopupKind, HTMLElement>, private readonly context: () => PopupContext | undefined, private readonly choose: (choice: string, value: string) => void, private readonly needModels: () => void) {
    for (const [kind, anchor] of Object.entries(anchors) as [PopupKind, HTMLElement][]) {
      anchor.setAttribute('aria-haspopup','menu'); anchor.setAttribute('aria-expanded','false'); anchor.setAttribute('aria-controls',root.id);
      anchor.addEventListener('click',()=>this.current===kind?this.close(true):this.open(kind));
      anchor.addEventListener('keydown',event=>{if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();this.open(kind,event.key==='ArrowUp');}});
    }
    document.addEventListener('pointerdown',event=>{if(this.current && event.target instanceof Node && !root.contains(event.target) && !anchors[this.current].contains(event.target))this.close();},true);
    document.addEventListener('keydown',event=>{
      if(!this.current)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();this.close(true);return;}
      if(event.key==='Tab'){this.close(true);return;}
      const inMenu=root.contains(event.target as Node);
      const inComposer=this.current==='commands' && event.target instanceof HTMLElement && event.target.id==='input';
      if(!inMenu&&!inComposer)return;
      const items=this.items();const index=items.indexOf(document.activeElement as HTMLButtonElement);
      const editing=event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement;
      if(['ArrowDown','ArrowUp'].includes(event.key)||!editing&&['Home','End','ArrowLeft','ArrowRight'].includes(event.key)){
        event.preventDefault();event.stopPropagation();
        const backwards=event.key==='ArrowUp'||event.key==='ArrowLeft';
        const next=event.key==='Home'?0:event.key==='End'?items.length-1:index<0?(backwards?items.length-1:0):(index+(backwards?-1:1)+items.length)%items.length;
        items[next]?.focus();return;
      }
      if(event.key==='Enter' && (inComposer || event.target instanceof HTMLInputElement)){
        event.preventDefault();event.stopPropagation();items[0]?.click();
      }
    });
    root.addEventListener('input',event=>{if(event.target instanceof HTMLInputElement && event.target.id==='commandFilter'){this.query=event.target.value;this.refresh();}});
    root.addEventListener('click',event=>{
      const item=event.target instanceof Element?event.target.closest<HTMLButtonElement>('[data-popup-choice]'):null;
      if(!item||item.disabled)return;const {popupChoice,value}=item.dataset;this.close(true);this.choose(popupChoice!,value!);
    });
    window.addEventListener('resize',()=>this.position());
  }
  get kind(): PopupKind|undefined{return this.current;}
  openCommands(query='',keepComposer=false): void {
    if(this.current!=='commands')this.open('commands',false,!keepComposer);
    if(keepComposer)this.restoreTarget=document.getElementById('input')!;
    this.query=query;this.refresh();
    if(!keepComposer)this.root.querySelector<HTMLInputElement>('#commandFilter')?.focus();
  }
  open(kind: PopupKind,last=false,focus=true): void {
    if(!this.context() || (this.anchors[kind] as HTMLButtonElement).disabled)return;
    this.close();this.current=kind;this.query='';this.restoreTarget=this.anchors[kind];
    this.anchors[kind].setAttribute('aria-expanded','true');this.root.hidden=false;this.root.dataset.popup=kind;
    this.root.setAttribute('aria-label',{model:'Model and reasoning effort',mode:'Execution mode',add:'Add to message',commands:'Commands',context:'Context and compaction',steps:'Steps view',tasks:'Running tasks',agents:'Agents'}[kind]);
    this.refresh();const items=this.items();
    if(focus){if(kind==='commands')this.root.querySelector<HTMLInputElement>('#commandFilter')?.focus();else(last?items.at(-1):items.find(item=>item.getAttribute('aria-checked')==='true')??items[0])?.focus();}
    if(kind==='model'&&!this.context()!.models.length)this.needModels();
  }
  close(restore=false): void {
    if(this.current)this.anchors[this.current].setAttribute('aria-expanded','false');
    this.current=undefined;this.root.hidden=true;this.root.replaceChildren();if(restore)this.restoreTarget?.focus();
  }
  refresh(): void {
    if(!this.current)return;const context=this.context();if(!context){this.close();return;}
    if((context.state.running||context.state.disconnected)&&['model','mode'].includes(this.current)){this.close(true);return;}
    const active=this.root.contains(document.activeElement)?document.activeElement as HTMLElement:undefined;
    const caret=active instanceof HTMLInputElement?active.selectionStart:null;
    const key=active?[active.dataset.popupChoice,active.dataset.value]:undefined;
    this.root.innerHTML=popupContent(this.current,{...context,commandQuery:this.query});this.position();
    const input=active?.id==='commandFilter'?this.root.querySelector<HTMLInputElement>('#commandFilter'):undefined;
    const item=key?this.items().find(item=>item.dataset.popupChoice===key[0]&&item.dataset.value===key[1]):undefined;
    if(!document.hasFocus())return;/* never take focus from VS Code */
    if(input){input.focus();if(caret!==null)input.setSelectionRange(caret,caret);}
    else if(active)(item??this.items()[0]??this.root).focus();
  }
  private items(): HTMLButtonElement[]{return [...this.root.querySelectorAll<HTMLButtonElement>('[role=menuitem], [role=menuitemradio]')].filter(item=>!item.disabled);}
  private position(): void {
    if(!this.current)return;const rect=this.anchors[this.current].getBoundingClientRect();
    const top=['add','commands'].includes(this.current)?document.querySelector('.composer')?.getBoundingClientRect().top??rect.top:rect.top;
    this.root.style.maxHeight=`${Math.max(60,top-16)}px`;const box=this.root.getBoundingClientRect();
    this.root.style.left=`${Math.max(8,Math.min(rect.left,window.innerWidth-box.width-8))}px`;this.root.style.top=`${Math.max(8,top-box.height-8)}px`;
  }
}
