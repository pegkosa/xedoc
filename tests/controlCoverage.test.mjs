import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertNoSelectiveTests,uncoveredControls} from '../scripts/coverage-gate.mjs';
import {instrumentControls,controlSites,settingCases} from '../scripts/control-inventory.mjs';

test('coverage gate rejects selective calls, aliases and nonboolean test options',()=>{
 for(const method of ['skip','only','todo']){
  assert.throws(()=>assertNoSelectiveTests(`import scenario from 'node:test'; scenario.${method}('case',()=>{});`,'case.ts'),/Forbidden/);
  assert.throws(()=>assertNoSelectiveTests(`test('case',{${method}:'reason'},()=>{});`,'case.ts'),/Forbidden/);
 }
 assert.doesNotThrow(()=>assertNoSelectiveTests("test('rewind',()=>restore({skip:['file.ts']}));",'case.ts'));
});
test('new HTML, DOM and keyboard controls enter the automatic source inventory',()=>{
 controlSites.clear();const source='const html=`<button id="new">New</button><select><option>One</option></select>`; document.createElement("input"); document.addEventListener("keydown",event=>{if(event.key==="Escape")close();});';
 const output=instrumentControls(source,process.cwd()+'/webview/new.ts');
 assert.equal(controlSites.size,5);assert.match(output,/data-xedoc-control/);assert.match(output,/__xedocCoverageKeys/);
 assert.deepEqual([...controlSites.values()].find(item=>item.kind==='keyboard').keys,['Escape']);
});
test('uncovered, stale or failed-case evidence cannot satisfy the gate',()=>{
 const controls=[{id:'new button'},{id:'new enum value'}];
 assert.equal(uncoveredControls(controls,{},new Set(['clicked'])).length,2);
 assert.equal(uncoveredControls(controls,{'new button':['failed case']},new Set(['clicked'])).length,2);
 assert.deepEqual(uncoveredControls(controls,{'new button':['clicked']},new Set(['clicked'])),[{id:'new enum value'}]);
});
test('setting matrix expands every enum and boolean plus numeric boundaries and invalid values',()=>{
 assert.equal(settingCases('xedoc.example',{enum:['one','two']}).length,4);
 for(const value of [0,1,12,13,1.5,'1',''])assert.ok(settingCases('xedoc.example',{enum:['Codex default',1,12]}).some(item=>item.value===value));
 assert.deepEqual(settingCases('xedoc.example',{type:'boolean'}).map(item=>item.value),[true,false]);
 const cases=settingCases('xedoc.example',{type:'integer',minimum:1,maximum:12});
 for(const value of [0,1,12,13,1.5,'invalid'])assert.ok(cases.some(item=>item.value===value));
});
