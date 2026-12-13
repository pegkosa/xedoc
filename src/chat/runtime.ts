import { readFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CheckpointStore } from '../engine/checkpoints';
import { atomicJson,privateDirectory } from '../engine/checkpointFiles';
import { UsageStore, emptyTokenUsage } from '../engine/usage';
import type { ChatLifecycle } from './lifecycle';
import type { ChatState } from './state';
import type { Turn } from '../protocol/v2/Turn';
import type { TokenUsageBreakdown } from '../protocol/v2/TokenUsageBreakdown';
import type { ThreadTokenUsageUpdatedNotification } from '../protocol/v2/ThreadTokenUsageUpdatedNotification';
import type { FileUpdateChange } from '../protocol/v2/FileUpdateChange';
interface PendingUsage {event:ThreadTokenUsageUpdatedNotification;baseline:TokenUsageBreakdown;model:string;at:string}
/** 0.8.0: no whole-folder snapshot per turn any more (since 0.5.4 undo uses Codex's own file changes). */
interface Run {release:()=>void;pending:Promise<void>;baseline?:TokenUsageBreakdown;turnId?:string;expectedTurnId?:string;model:string}
/** Owns serialized usage events per turn. Old saved snapshots and diffs stay readable until they expire. */
export class ChatRuntime implements ChatLifecycle {
  private pendingUsage=new Map<string,PendingUsage>();
  private journalTail:Promise<unknown>=Promise.resolve();
  private journalLoaded=false;
  private stores=new Map<string,Promise<CheckpointStore>>();
  private folderTails=new Map<string,Promise<void>>();
  private runs=new Map<string,Run>();
  constructor(readonly storageRoot:string,readonly usageStore:UsageStore,private retention:()=>number,private changed:()=>void,private notice:(message:string)=>void,readonly authorize:NonNullable<ChatLifecycle['authorize']>){}
  async store(cwd:string):Promise<CheckpointStore>{
    const root=await realpath(cwd);let store=this.stores.get(root);
    if(!store){store=CheckpointStore.open({workspaceRoot:root,storageRoot:join(this.storageRoot,'checkpoints')}).then(async value=>{const expired=await value.cleanup(this.retention());for(const id of expired)await rm(join(this.storageRoot,'checkpoints','.runtime','turn-diffs',id+'.json'),{force:true});return value;});this.stores.set(root,store);void store.catch(()=>this.stores.delete(root));}return store;
  }
  async applyRetention():Promise<void>{
    for(const [root,pending]of this.stores){const store=await pending;const release=await this.lock(root);
      try{const expired=await store.cleanup(this.retention());for(const id of expired)await rm(join(this.storageRoot,'checkpoints','.runtime','turn-diffs',id+'.json'),{force:true});}finally{release();}
    }
  }
  async lock(cwd:string):Promise<()=>void>{
    const root=await realpath(cwd);const previous=this.folderTails.get(root)??Promise.resolve();let release!:()=>void;
    const next=new Promise<void>(done=>{release=done;});this.folderTails.set(root,next);await previous;return release;
  }
  async before(state:ChatState):Promise<void>{
    await this.recoverUsage();
    // 0.8.0: no folder lock any more: chats in the same folder answer at the same time. A lock per folder never
    // protected a file that chats in other folders edit, and undo checks each file before it restores it.
    const release=():void=>{};
    try{
      // 0.5.4: no folder snapshot before a message any more. "Edit and undo changes" uses the file changes
      // Codex itself reports in the chat history (engine/undoChanges.ts), so big folders cost nothing.
      const baseline=state.tokenUsage?.total??(state.newThread?emptyTokenUsage():undefined);
      this.runs.set(state.id,{release,pending:Promise.resolve(),baseline:baseline?{...baseline}:undefined,model:state.settings.model});
      if(!baseline)this.notice('Earlier token totals are unavailable for this chat. Usage will resume from the next known baseline.');
    }catch(error){release();throw error;}
  }
  private serial(state:ChatState,action:(run:Run)=>Promise<void>):Promise<void>{
    const run=this.runs.get(state.id);if(!run)return Promise.resolve();
    const task=run.pending.then(()=>action(run));run.pending=task;void task.catch(()=>undefined);return task;
  }
  private async register(run:Run,state:ChatState,turnId:string):Promise<void>{
    if(run.turnId===turnId)return;if(run.turnId)throw new Error('Two turns attempted to use one run.');
    if(run.baseline)await this.usageStore.beginTurn(state.id,turnId,{baseline:run.baseline,model:run.model});run.turnId=turnId;
  }
  started(state:ChatState,turnId:string):Promise<void>{const run=this.runs.get(state.id);if(run&&!run.expectedTurnId)run.expectedTurnId=turnId;return this.serial(state,run=>this.register(run,state,turnId));}
  get hasPendingUsage():boolean{return this.pendingUsage.size>0;}
  private saveJournal():Promise<void>{
    const task=this.journalTail.then(async()=>{await privateDirectory(join(this.storageRoot,'checkpoints','.runtime'));await atomicJson(join(this.storageRoot,'checkpoints','.runtime','pending-usage.json'),[...this.pendingUsage.values()]);});this.journalTail=task.catch(()=>undefined);return task;
  }
  async recoverUsage():Promise<void>{
    if(!this.journalLoaded){
      try{const entries=JSON.parse(await readFile(join(this.storageRoot,'checkpoints','.runtime','pending-usage.json'),'utf8')) as PendingUsage[];if(!Array.isArray(entries))throw new Error('Invalid pending usage journal.');for(const entry of entries){if(!entry?.event?.threadId||!entry.event.turnId||!entry.baseline||!Number.isFinite(Date.parse(entry.at)))throw new Error('Invalid pending usage journal.');this.pendingUsage.set(JSON.stringify([entry.event.threadId,entry.event.turnId]),entry);}}
      catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}this.journalLoaded=true;
    }
    if(this.hasPendingUsage)await this.retryUsage();
  }
  async retryUsage():Promise<void>{
    await this.journalTail;
    for(const [key,entry]of this.pendingUsage){await this.usageStore.beginTurn(entry.event.threadId,entry.event.turnId,{baseline:entry.baseline,model:entry.model,at:new Date(entry.at)});await this.usageStore.record(entry.event,{source:'live',model:entry.model,at:new Date(entry.at)});if(this.pendingUsage.get(key)===entry)this.pendingUsage.delete(key);await this.saveJournal();}this.changed();
  }
  async externalUsage(category:string,event:ThreadTokenUsageUpdatedNotification,model:string):Promise<void>{
    const mapped={...event,threadId:category};const key=JSON.stringify([category,event.turnId]);const entry:PendingUsage={event:structuredClone(mapped),baseline:emptyTokenUsage(),model,at:new Date().toISOString()};
    this.pendingUsage.set(key,entry);await this.saveJournal();await this.usageStore.beginTurn(category,event.turnId,{baseline:entry.baseline,model,at:new Date(entry.at)});await this.usageStore.record(mapped,{source:'live',model,at:new Date(entry.at)});
    if(this.pendingUsage.get(key)===entry)this.pendingUsage.delete(key);await this.saveJournal();this.changed();
  }
  usage(state:ChatState,event:ThreadTokenUsageUpdatedNotification):Promise<void>{
    const run=this.runs.get(state.id);if(!run||run.expectedTurnId!==event.turnId)return Promise.resolve();const key=JSON.stringify([event.threadId,event.turnId]);const at=new Date().toISOString();
    const entry:PendingUsage|undefined=run.baseline?{event:structuredClone(event),baseline:{...run.baseline},model:run.model,at}:undefined;
    if(entry&&event.tokenUsage.total.totalTokens>=(this.pendingUsage.get(key)?.event.tokenUsage.total.totalTokens??0))this.pendingUsage.set(key,entry);
    const journal=entry?this.saveJournal():Promise.resolve();void journal.catch(()=>undefined);
    return this.serial(state,async run=>{await journal;await this.register(run,state,event.turnId);if(run.baseline){await this.usageStore.record(event,{source:'live',model:run.model,at:new Date(at)});if(this.pendingUsage.get(key)===entry)this.pendingUsage.delete(key);await this.saveJournal();this.changed();}});
  }
  async finish(state:ChatState,turn:Turn):Promise<void>{
    const run=this.runs.get(state.id);if(!run)return;
    try{
      let accountingError:unknown;try{await this.started(state,turn.id);await run.pending;}catch(error){accountingError=error;}
      // The chat shows Codex's own file changes (rows with diffs); nothing else is read.
      this.changed();if(accountingError)throw new Error('Could not save usage. Open Usage and choose Retry saving usage. Pending counters are kept locally.',{cause:accountingError});
    }finally{this.runs.delete(state.id);run.release();}
  }
  async diff(checkpointId:string,path:string):Promise<FileUpdateChange>{
    if(!/^[\w-]+$/.test(checkpointId))throw new Error('This diff is unavailable.');
    let content:string;try{content=await readFile(join(this.storageRoot,'checkpoints','.runtime','turn-diffs',checkpointId+'.json'),'utf8');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error('This saved diff has expired. Use /diff to see current Git changes.');throw error;}
    const patches=JSON.parse(content) as FileUpdateChange[];
    const patch=patches.find(item=>item.path===path);if(!patch)throw new Error('A text diff is unavailable for this binary file.');return patch;
  }
  abort(threadId?:string):void{for(const [id,run]of this.runs){if(threadId&&id!==threadId)continue;this.runs.delete(id);run.release();}}
}
