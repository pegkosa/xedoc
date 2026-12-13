import type { AppServerClient } from '../backend/rpc';
import type { Model } from '../protocol/v2/Model';
import type { ServerNotification } from '../protocol/ServerNotification';
import type { ThreadTokenUsageUpdatedNotification } from '../protocol/v2/ThreadTokenUsageUpdatedNotification';
import type { UsageStorage } from '../engine/usage';
import type { CostRates } from './titles';
import { cleanTitle,titleModel,TITLES_USAGE_ID } from './titles';
import { titleThreadParams,titleTurnParams } from './titleClient';
export const TITLE_STORAGE_KEY='xedoc.titles.v1';
export interface TitleRecord {source:'auto'|'user';value?:string;attempted:boolean}
export interface AutoTitleActions {
  authorize(model:string):Promise<void>;enabled():boolean;models():Promise<Model[]>;rates():CostRates;mask(text:string):string;
  helper(model:Model,effort:string):Promise<{client:AppServerClient;cwd:string;cleanup?:()=>Promise<void>}>;
  name(id:string):string|null|undefined;apply(id:string,title:string):Promise<void>;
  usage(event:ThreadTokenUsageUpdatedNotification,model:string):Promise<void>;
  changed():void;failure():void;
}
/** Exactly one attempt per new user chat. No prompt text is persisted in this UI metadata. */
export class AutoTitles {
  private records:Record<string,TitleRecord>;
  readonly firstMessages=new Map<string,string>();
  private jobs=new Map<string,Promise<void>>();private clients=new Set<AppServerClient>();
  private writes=new Map<string,Promise<void>>();private saving:Promise<unknown>=Promise.resolve();
  private ownNames=new Map<string,string>();private cancelled=new Set<string>();private reading=new Set<string>();private disposed=false;
  constructor(private storage:UsageStorage,private actions:AutoTitleActions){this.records=structuredClone(storage.get<Record<string,TitleRecord>>(TITLE_STORAGE_KEY)??{});}
  private save():Promise<void>{const save=this.saving.then(async()=>{await this.storage.update(TITLE_STORAGE_KEY,structuredClone(this.records));});this.saving=save.catch(()=>undefined);return save;}
  private serial(id:string,write:()=>Promise<void>):Promise<void>{const task=(this.writes.get(id)??Promise.resolve()).catch(()=>undefined).then(write);this.writes.set(id,task);void task.finally(()=>{if(this.writes.get(id)===task)this.writes.delete(id);}).catch(()=>undefined);return task;}
  remember(id:string,text:string):void{if(text)this.firstMessages.set(id,text);}
  observeName(id:string,name:string|null):void {
    if(this.ownNames.get(id)===name)return;
    const previous=this.records[id];if(previous?.source==='auto'&&previous.value===name)return;
    this.records[id]={source:'user',value:name??undefined,attempted:true};void this.save().catch(()=>this.actions.failure());
  }
  async rename(id:string,name:string,write:()=>Promise<void>):Promise<void>{
    this.records[id]={source:'user',value:name,attempted:true};await this.serial(id,async()=>{await this.save();await write();});
  }
  first(id:string,text:string):Promise<void>{
    this.remember(id,text);const existing=this.jobs.get(id);if(existing)return existing;
    const job=this.generate(id,text).catch(()=>this.actions.failure()).finally(()=>this.jobs.delete(id));this.jobs.set(id,job);return job;
  }
  private async generate(id:string,text:string):Promise<void>{
    if(this.disposed||!this.actions.enabled()||this.records[id]?.attempted||this.actions.name(id)||!text.trim())return;
    this.records[id]={source:'auto',attempted:true};await this.save();
    const selection=titleModel(await this.actions.models(),this.actions.rates());if(!selection||!this.canApply(id))return;
    const request=Array.from(this.actions.mask(text)).slice(0,1000).join('');if(!request.trim())return;
    const {client,cwd,cleanup}=await this.actions.helper(selection.model,selection.effort);this.clients.add(client);
    let events:Promise<void>=Promise.resolve();let complete:()=>void=()=>{};let fail:(reason:Error)=>void=()=>{};let response='';let activeTurn:string|undefined;
    const finished=new Promise<void>((resolve,reject)=>{complete=resolve;fail=reject;});void finished.catch(()=>undefined);
    const notification=(event:ServerNotification):void=>{
      if(event.method==='turn/started')activeTurn=event.params.turn.id;
      if(event.method==='thread/tokenUsage/updated')events=events.then(()=>this.actions.usage({...event.params,threadId:TITLES_USAGE_ID},selection.model.model));
      if(event.method==='item/agentMessage/delta'){response+=event.params.delta;if(response.length>2048)fail(new Error('Title exceeded its size bound.'));}
      if(event.method==='item/completed'&&event.params.item.type==='agentMessage')response=event.params.item.text;
      if(event.method==='item/started'&&!['userMessage','agentMessage','reasoning'].includes(event.params.item.type))fail(new Error('Title helper attempted a tool.'));
      if(event.method==='turn/completed'){if(event.params.turn.status==='completed')complete();else fail(new Error('Title helper failed.'));}
      if(event.method==='error')fail(new Error('Title helper failed.'));
      void events.catch(error=>fail(error instanceof Error?error:new Error('Title usage could not be saved.')));
    };
    const crash=()=>fail(new Error('Title helper disconnected.'));
    client.on('notification',notification);client.on('crash',crash);
    const timer=setTimeout(()=>fail(new Error('Title helper timed out.')),20000);
    try{
      if(!this.canApply(id))return;
      await this.actions.authorize(selection.model.model);
      const thread=await client.request('thread/start',titleThreadParams(selection.model.model,selection.effort,cwd));
      if(!this.canApply(id))return;
      await this.actions.authorize(selection.model.model);
      const result=await client.request('turn/start',titleTurnParams(thread.thread.id,selection.model.model,selection.effort,request));activeTurn??=result.turn.id;
      await finished;await events;
      const title=cleanTitle(this.actions.mask(response));if(!title)return;
      await this.serial(id,async()=>{if(!this.canApply(id))return;this.records[id]={source:'auto',value:title,attempted:true};await this.save();if(!this.canApply(id,title))return;
        this.ownNames.set(id,title);try{await this.actions.apply(id,title);}finally{this.ownNames.delete(id);}this.actions.changed();
      });
    }finally{clearTimeout(timer);client.off('notification',notification);client.off('crash',crash);if(activeTurn)await events.catch(()=>undefined);this.clients.delete(client);await client.shutdown();await cleanup?.().catch(()=>this.actions.failure());}
  }
  private canApply(id:string,expected?:string):boolean{const record=this.records[id];const name=this.actions.name(id);return !this.disposed&&!this.cancelled.has(id)&&this.actions.enabled()&&record?.source==='auto'&&(!name||name===expected||name===record.value);}
  /** Read-only first-message metadata for full hover text; never starts title generation for existing chats. */
  prime(ids:string[],read:(id:string)=>Promise<string|undefined>):void{
    const queue=ids.filter(id=>!this.firstMessages.has(id)&&!this.reading.has(id));queue.forEach(id=>this.reading.add(id));let offset=0;
    for(let worker=0;worker<Math.min(2,queue.length);worker++)void(async()=>{while(offset<queue.length&&!this.disposed){const id=queue[offset++]!;try{const text=await read(id);if(text){this.remember(id,text);this.actions.changed();}}catch{/* Unavailable histories keep their preview, without a sidebar operation error. */}finally{this.reading.delete(id);}}})();
  }
  forget(id:string):void{this.cancelled.add(id);delete this.records[id];this.firstMessages.delete(id);void this.save().catch(()=>this.actions.failure());}
  dispose():void{this.disposed=true;for(const client of this.clients)client.dispose();}
}
