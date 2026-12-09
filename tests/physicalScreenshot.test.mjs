import {test} from 'node:test';import assert from 'node:assert/strict';import {physicalScreenshot} from '../scripts/physical-screenshot.mjs';
test('a stalled browser screenshot fails within a bounded wait instead of hanging the suite',async()=>{
 const started=Date.now();await assert.rejects(()=>physicalScreenshot({screenshot:()=>new Promise(()=>{})},1280,720,30),/Screenshot capture timed out after 30 ms/);assert.ok(Date.now()-started<1000);
});
