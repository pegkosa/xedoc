import { mkdir, readFile, realpath, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CheckpointStore, type Checkpoint } from '../engine/checkpoints';
import { readImage,atomicJson,privateDirectory,SnapshotTooLargeError } from '../engine/checkpointFiles';
import { UsageStore, emptyTokenUsage } from '../engine/usage';
import type { ChatLifecycle } from './lifecycle';
import type { ChatState } from './state';
import type { Turn } from '../protocol/v2/Turn';
import type { TokenUsageBreakdown } from '../protocol/v2/TokenUsageBreakdown';
import type { ThreadTokenUsageUpdatedNotification } from '../protocol/v2/ThreadTokenUsageUpdatedNotification';
import type { FileUpdateChange } from '../protocol/v2/FileUpdateChange';
import { filePatch, patchCounts } from './changedFiles';
interface PendingUsage {event:ThreadTokenUsageUpdatedNotification;baseline:TokenUsageBreakdown;model:string;at:string}
/** checkpoint/store are absent when file snapshots are off for the folder; the turn still runs. */
interface Run {checkpoint?:Checkpoint;store?:CheckpointStore;release:()=>void;pending:Promise<void>;baseline?:TokenUsageBreakdown;turnId?:string;expectedTurnId?:string;model:string}
/** Owns folder leases for the whole turn, serialized usage events and checkpoint finalization. */
export class ChatRuntime implements ChatLifecycle {
  private pendingUsage=new Map<string,PendingUsage>();
  private journalTail:Promise<unknown>=Promise.resolve();
  private journalLoaded=false;
  private stores=new Map<string,Promise<CheckpointStore>>();
  private folderTails=new Map<string,Promise<void>>();
  private runs=new Map<string,Run>();
  /** Folders whose snapshot was refused recently: skip the size check for a while (no repeated walks). */
  private snapshotOff=new Map<string,number>();
  private snapshotTold=new Set<string>();
  constructor(readonly storageRoot:string,readonly usageStore:UsageStore,private retention:()=>number,private changed:()=>void,private notice:(message:string)=>void,readonly authorize:NonNullable<ChatLifecycle['authorize']>,private inform:(message:string)=>void=notice){}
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
    const release=await this.lock(state.cwd);
    try{
      // 0.5.4: no folder snapshot before a message any more. "Edit and undo changes" uses the file changes
      // Codex itself reports in the chat history (engine/undoChanges.ts), so big folders cost nothing.
      const store:CheckpointStore|undefined=undefined,checkpoint:Checkpoint|undefined=undefined;
      const baseline=state.tokenUsage?.total??(state.newThread?emptyTokenUsage():undefined);
      this.runs.set(state.id,{checkpoint,store,release,pending:Promise.resolve(),baseline:baseline?{...baseline}:undefined,model:state.settings.model});
      if(!baseline)this.notice('Earlier token totals are unavailable for this chat. Usage will resume from the next known baseline.');
    }catch(error){release();throw error;}
  }
  private serial(state:ChatState,action:(run:Run)=>Promise<void>):Promise<void>{
    const run=this.runs.get(state.id);if(!run)return Promise.resolve();
    const task=run.pending.then(()=>action(run));run.pending=task;void task.catch(()=>undefined);return task;
  }
  private async register(run:Run,state:ChatState,turnId:string):Promise<void>{
    if(run.turnId===turnId)return;if(run.turnId)throw new Error('Two turns attempted to use one checkpoint.');
    if(run.store&&run.checkpoint)await run.store.bindTurn(run.checkpoint.id,turnId);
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
      // Without a snapshot the chat shows Codex's own file changes (rows with diffs); nothing else is read.
      if(run.store&&run.checkpoint){const store=run.store,checkpoint=run.checkpoint;
        try{
          await store.bindTurn(checkpoint.id,turn.id);await store.finishTurn(checkpoint.id);
          const preview=await store.preview(checkpoint.id);const patches:FileUpdateChange[]=[];
          const changes=[];
          for(const file of preview.files){
            const before=await store.readFile(checkpoint.id,file.path);const after=(await readImage(store.workspaceRoot,file.path))?.bytes;
            const binary=!!before?.includes(0)||!!after?.includes(0)||(before?.length??0)>2*1024*1024||(after?.length??0)>2*1024*1024;
            if(!binary)patches.push(filePatch(file.path,before,after));
            const counts=binary?{added:null,removed:null}:patchCounts(patches.at(-1)!.diff);
            changes.push({path:file.path,...counts,checkpointId:checkpoint.id});
          }
          const folder=join(this.storageRoot,'checkpoints','.runtime','turn-diffs');await mkdir(folder,{recursive:true,mode:0o700});
          await writeFile(join(folder,checkpoint.id+'.json'),JSON.stringify(patches),{mode:0o600});
          (state.changedFiles??={})[turn.id]=changes;
        }catch(error){const root=store.workspaceRoot;this.snapshotOff.set(root,Date.now()+10*60_000);
          if(!this.snapshotTold.has(root)){this.snapshotTold.add(root);const reason=error instanceof SnapshotTooLargeError?error.reason:(error instanceof Error?error.message:String(error));
            this.inform(`Xedoc: file restore ("Edit and rewind") is off for this folder (${reason}). Chats work normally.`);}}
      }this.changed();if(accountingError)throw new Error('Could not save usage. Open Usage and choose Retry saving usage. Pending counters are kept locally.',{cause:accountingError});
    }finally{this.runs.delete(state.id);run.release();}
  }
  async checkpoint(cwd:string,threadId:string,turnId:string):Promise<{store:CheckpointStore;checkpoint:Checkpoint}>{
    const store=await this.store(cwd);const checkpoint=(await store.list(threadId)).find(item=>item.turnId===turnId);
    if(!checkpoint)throw new Error('This message has no saved file snapshot (it expired, or file restore is off for this folder). Edit and Fork are still available.');return {store,checkpoint};
  }
  async diff(checkpointId:string,path:string):Promise<FileUpdateChange>{
    if(!/^[\w-]+$/.test(checkpointId))throw new Error('This diff is unavailable.');
    let content:string;try{content=await readFile(join(this.storageRoot,'checkpoints','.runtime','turn-diffs',checkpointId+'.json'),'utf8');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error('This saved diff has expired. Use /diff to see current Git changes.');throw error;}
    const patches=JSON.parse(content) as FileUpdateChange[];
    const patch=patches.find(item=>item.path===path);if(!patch)throw new Error('A text diff is unavailable for this binary file.');return patch;
  }
  abort(threadId?:string):void{for(const [id,run]of this.runs){if(threadId&&id!==threadId)continue;this.runs.delete(id);run.release();}}
}
