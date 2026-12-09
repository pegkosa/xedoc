/** Physical monitor pixels: crop fractional CSS rounding; never resize the rendering. */
import assert from 'node:assert/strict';
export async function physicalScreenshot(page,width,height,timeoutMs=15000){
 const bounded=async(work,stage)=>{let timer;try{return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Screenshot '+stage+' timed out after '+timeoutMs+' ms')),timeoutMs);})]);}finally{clearTimeout(timer);}};
 let png=await bounded(page.screenshot({type:'png',scale:'device',animations:'disabled',timeout:timeoutMs}),'capture'),actual=[png.readUInt32BE(16),png.readUInt32BE(20)];
 assert.ok(actual[0]>=width&&actual[1]>=height&&actual[0]-width<=2&&actual[1]-height<=2,'Fractional CSS screenshot bounds: '+actual);
 if(actual[0]!==width||actual[1]!==height){
  const bytes=await bounded(page.evaluate(async({data,width,height})=>{const raw=Uint8Array.from(atob(data),char=>char.charCodeAt(0)),image=await createImageBitmap(new Blob([raw],{type:'image/png'})),canvas=new OffscreenCanvas(width,height);canvas.getContext('2d').drawImage(image,0,0);image.close();return Array.from(new Uint8Array(await(await canvas.convertToBlob({type:'image/png'})).arrayBuffer()));},{data:png.toString('base64'),width,height}),'crop');png=Buffer.from(bytes);
 }
 assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[width,height],'Physical PNG dimensions');return png;
}
