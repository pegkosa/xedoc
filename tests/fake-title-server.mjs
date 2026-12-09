import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
const mode=process.argv[2]??'success';
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
const notify=(method,params)=>send({method,params});
const turnId=randomUUID();
const turn={id:turnId,status:'completed',items:[],itemsView:'full',error:null,startedAt:1,completedAt:2,durationMs:1,rootTurnId:null};
createInterface({input:process.stdin}).on('line',line=>{
 const r=JSON.parse(line);const reply=result=>send({id:r.id,result});
 if(r.method==='initialize')return reply({userAgent:'fake title server',codexHome:'/fake',platformFamily:'unix',platformOs:'linux'});
 if(r.method==='initialized')return;
 if(r.method==='config/read')return reply({config:{features:Object.fromEntries(process.argv.filter(value=>/^features\..*=false$/.test(value)).map(value=>[value.slice(9,-6),false])),mcp_servers:{}},origins:{},layers:null});
 if(r.method==='mcpServerStatus/list')return reply({data:[],nextCursor:null});
 if(r.method==='thread/start'){
  assert.equal(r.params.ephemeral,true);assert.equal(r.params.sandbox,'read-only');assert.equal(r.params.approvalPolicy,'never');assert.equal(r.params.approvalsReviewer,'user');assert.equal(r.params.threadSource,'xedoc-title');
  return reply({thread:{id:'hidden-helper',ephemeral:true},model:r.params.model});
 }
 if(r.method==='turn/start'){
  assert.deepEqual(r.params.environments,[]);assert.deepEqual(r.params.sandboxPolicy,{type:'readOnly',networkAccess:false});assert.equal(r.params.approvalPolicy,'never');assert.equal(r.params.approvalsReviewer,'user');
  if(mode==='error')return send({id:r.id,error:{code:-32602,message:'Simulated title failure'}});
  reply({turn:{...turn,status:'inProgress'}});
  setTimeout(()=>{
   const common={threadId:'hidden-helper',turnId};
   if(mode==='tool')notify('item/started',{...common,item:{id:'unexpected',type:'commandExecution',command:'never run'}});
   notify('thread/tokenUsage/updated',{...common,tokenUsage:{total:{totalTokens:32,inputTokens:24,outputTokens:8,cachedInputTokens:0,cacheWriteInputTokens:0,reasoningOutputTokens:0},last:{totalTokens:32,inputTokens:24,outputTokens:8,cachedInputTokens:0,cacheWriteInputTokens:0,reasoningOutputTokens:0},modelContextWindow:1000}});
   notify('item/agentMessage/delta',{...common,itemId:'answer',delta:'"Fix sidebar title feedback."'});
   notify('turn/completed',{threadId:'hidden-helper',turn});
  },mode==='delay'?100:10);return;
 }
 send({id:r.id,error:{code:-32601,message:'Unexpected title helper method'}});
});
