import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,readFile,stat,rm,symlink,mkdir } from 'node:fs/promises';
import { resolve,join,dirname } from 'node:path';
import { AttachmentStore,attachmentInputs,attachmentLimit,imageType } from '../src/chat/attachments';
import { filePayload } from '../webview/transfers';
import { AppServerClient } from '../src/backend/rpc';
import { ChatService } from '../src/chat/service';
import type { UserInput } from '../src/protocol/v2/UserInput';

export const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGMwLj/zH4QZYAwAUxQJ1b4JwKUAAAAASUVORK5CYII=','base64');
test('images/files are copied privately per thread, while mentions and selections use exact protocol name/path inputs',async()=>{
  const root=await mkdtemp(resolve('.test-build/attachments-'));const store=new AttachmentStore(root,()=>1024*1024);
  try {
    const original=join(root,'original.txt');await writeFile(original,'hello');
    const image=await store.add('thread','../photo.png',PNG,true);const file=await store.copy('thread',original);
    assert.equal(imageType(PNG),'png');assert.equal(dirname(image.path),store.directory('thread'));assert.equal(image.kind,'image');assert.equal(image.name,'photo.png');
    assert.notEqual(file.path,original);assert.equal(await readFile(file.path,'utf8'),'hello');assert.deepEqual(await readFile(image.path),PNG);
    if(process.platform!=='win32'){assert.equal((await stat(image.path)).mode&0o777,0o600);assert.equal((await stat(store.directory('thread'))).mode&0o777,0o700);}
    assert.deepEqual(attachmentInputs([image,file,{id:'mention',kind:'selection',name:'src/code.ts',path:'/workspace/src/code.ts',startLine:50,endLine:62}]),[
      {type:'localImage',path:image.path},{type:'mention',name:'original.txt',path:file.path},{type:'mention',name:'src/code.ts:50-62',path:'/workspace/src/code.ts'},
    ]);
    const other=await store.add('other','keep.txt',Buffer.from('keep'));
    await store.removeThread('thread');await store.removeThread('thread');await assert.rejects(stat(image.path),/ENOENT/);
    assert.equal(await readFile(original,'utf8'),'hello');assert.equal(await readFile(other.path,'utf8'),'keep');
  } finally {await rm(root,{recursive:true,force:true});}
});
test('attachment limits, audio, invalid images, traversal and linked storage are rejected before storing content',async()=>{
  const root=await mkdtemp(resolve('.test-build/attachment-rules-'));const store=new AttachmentStore(root,()=>100);
  try {
    assert.equal(attachmentLimit(10),10*1024*1024);for(const limit of [0,51,'10',1.5])assert.throws(()=>attachmentLimit(limit));
    await assert.rejects(store.add('thread','large.txt',Buffer.alloc(101)),/size limit/);
    await assert.rejects(store.add('thread','empty',Buffer.alloc(0)),/empty/);
    await assert.rejects(store.add('thread','audio.wav',Buffer.from('audio')),/Audio/);
    await assert.rejects(store.add('thread','image.svg',Buffer.from('<svg/>'),true),/PNG/);
    await assert.rejects(store.add('../escape','file.txt',Buffer.from('x')),/invalid attachment folder/);
    if(process.platform!=='win32'){
      await mkdir(join(root,'actual'));await symlink(join(root,'actual'),join(root,'attachments'));
      await assert.rejects(store.add('thread','file.txt',Buffer.from('x')),/not a link/);
      await assert.rejects(stat(join(root,'actual','thread')),/ENOENT/);
    }
  } finally {await rm(root,{recursive:true,force:true});}
});
test('browser file payloads retain bytes, identify images and reject oversized/audio input',async()=>{
  const image=new File([PNG],'picture.png',{type:'image/png'});const payload=await filePayload(image,1000);
  assert.equal(payload.name,'picture.png');assert.equal(payload.imageOnly,true);assert.deepEqual(Buffer.from(payload.base64,'base64'),PNG);
  await assert.rejects(filePayload(image,1),/size limit/);
  await assert.rejects(filePayload(new File(['audio'],'sound.wav',{type:'audio/wav'}),100),/Audio/);
});
test('queued attachment-only messages preserve the localImage/mention payload and drain once after the current turn',async()=>{
  const client=new AppServerClient({executable:process.execPath,args:[resolve('tests/fake-server.mjs'),'workflow']});
  const service=new ChatService(client,()=>({model:'',effort:'low',sandbox:'read-only',approvalPolicy:'on-request',reviewer:'user'}));
  const calls:{method:string;params:unknown}[]=[];const request=client.request.bind(client);client.request=(method,params,response)=>{calls.push({method,params});return request(method,params,response);};
  try {
    const chat=await service.newChat('/workspace');await service.send(chat.id,'slow-nosteer');
    const inputs:UserInput[]=[{type:'localImage',path:'/profile/attachments/thread/image.png'},{type:'mention',name:'notes.txt',path:'/profile/attachments/thread/notes.txt'}];
    await service.send(chat.id,'',inputs);assert.deepEqual(chat.queued,['']);assert.deepEqual(service.unsentQueueInputs(chat.id),[inputs]);
    const finished=new Promise<void>(done=>service.on('turnFinished',()=>{if(chat.rows.filter(row=>row.kind==='user').length===2)done();}));await finished;
    const turns=calls.filter(call=>call.method==='turn/start').map(call=>call.params as {input:UserInput[]});
    assert.deepEqual(turns[1]!.input.filter(input=>input.type!=='text'),inputs);
    assert.match((turns[1]!.input.at(-1) as {text:string}).text,/notes.txt/);assert.deepEqual(chat.queued,[]);assert.deepEqual(chat.queuedInputs,[]);
    assert.match(chat.rows.find(row=>row.kind==='user'&&row.text.includes('[Image]'))!.text,/@notes.txt/);
  } finally {service.dispose();}
});
