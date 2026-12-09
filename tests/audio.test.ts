import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import {installAudio} from '../webview/audio';

test('a superseded preview cannot report a playback failure; the current preview still reports errors',async()=>{
 const originalWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
 const originalAudio=Object.getOwnPropertyDescriptor(globalThis,'Audio');
 const window=new EventTarget();const pending:{audio:Audio;reject:(reason:Error)=>void}[]=[];const messages:unknown[]=[];
 class Audio {
  volume=0;paused=false;
  constructor(readonly source:string){}
  pause():void{this.paused=true;}
  play():Promise<void>{return new Promise((_resolve,reject)=>pending.push({audio:this,reject}));}
 }
 Object.defineProperty(globalThis,'window',{value:window,configurable:true});
 Object.defineProperty(globalThis,'Audio',{value:Audio,configurable:true});
 try{
  installAudio(message=>messages.push(message));
  window.dispatchEvent(new MessageEvent('message',{data:{type:'sound',source:'first.wav',volume:100,test:true}}));
  window.dispatchEvent(new MessageEvent('message',{data:{type:'sound',source:'second.wav',volume:0,test:true}}));
  assert.equal(pending[0]!.audio.paused,true);assert.equal(pending[0]!.audio.volume,1);assert.equal(pending[1]!.audio.volume,0);
  pending[0]!.reject(new Error('Playback cancelled by the next preview'));await setImmediate();assert.deepEqual(messages,[]);
  pending[1]!.reject(new Error('Playback denied'));await setImmediate();assert.deepEqual(messages,[{type:'soundError',test:true}]);
 }finally{
  if(originalWindow)Object.defineProperty(globalThis,'window',originalWindow);else Reflect.deleteProperty(globalThis,'window');
  if(originalAudio)Object.defineProperty(globalThis,'Audio',originalAudio);else Reflect.deleteProperty(globalThis,'Audio');
 }
});
