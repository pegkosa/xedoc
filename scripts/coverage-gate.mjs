import {inventory} from './control-inventory.mjs';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
export function assertNoSelectiveTests(source,path){
 const ast=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,path.endsWith('.ts')?ts.ScriptKind.TS:ts.ScriptKind.JS);
 const names=new Set(['test','it','describe','suite']);
 for(const statement of ast.statements)if(ts.isImportDeclaration(statement)&&statement.moduleSpecifier.text==='node:test'){
  const clause=statement.importClause;if(clause?.name)names.add(clause.name.text);
  if(clause?.namedBindings&&ts.isNamedImports(clause.namedBindings))for(const item of clause.namedBindings.elements)names.add(item.name.text);
 }
 function visit(node){
  if(ts.isCallExpression(node)){
   const expression=node.expression;const name=ts.isIdentifier(expression)?expression.text:ts.isPropertyAccessExpression(expression)?expression.name.text:undefined;
   if(ts.isPropertyAccessExpression(expression)&&['skip','only','todo'].includes(name))throw new Error('Forbidden selective test: '+path);
   if(names.has(name)||name==='test')for(const argument of node.arguments)if(ts.isObjectLiteralExpression(argument))for(const property of argument.properties)if(property.name&&['skip','only','todo'].includes(property.name.getText(ast).replaceAll(/["']/g,'')))throw new Error('Forbidden test option: '+path);
  }
  ts.forEachChild(node,visit);
 }visit(ast);
}
export function uncoveredControls(controls,evidence,passingNames){return controls.filter(item=>!evidence[item.id]?.some(name=>passingNames.has(name)));}
export async function rejectSkippedTests(){
 async function scan(folder){for(const item of await readdir(folder,{withFileTypes:true})){const path=join(folder,item.name);if(item.isDirectory())await scan(path);else if(/\.(?:[cm]?js|ts|py)$/.test(path)){
 const source=await readFile(path,'utf8');if(path==='scripts/coverage-gate.mjs')continue;
 if(!path.endsWith('.py'))assertNoSelectiveTests(source,path);
 assert.ok(!/\b(?:test|it|describe)\s*\.\s*(?:skip|only|todo)\s*\(/.test(source),`Forbidden selective test: ${path}`);
 assert.ok(!/\b(?:skip|only|todo)\s*:\s*true\b/.test(source),`Forbidden test option: ${path}`);
 assert.ok(!/@unittest\.(?:skip|skipIf|skipUnless)|\bpytest\.mark\.(?:skip|skipif)|\bpytest\.skip\(|\b(?:skipTest|SkipTest)\b/.test(source),`Forbidden Python skip: ${path}`);
 }}}
 await scan('tests');await scan('scripts');
}
export async function coverageGate({update=false}={}){
 await rejectSkippedTests();
 const exclusions=JSON.parse(await readFile('tests/coverage/exclusions.json','utf8'));assert.deepEqual(exclusions,[],'No exclusions are approved.');
 const version=JSON.parse(await readFile('package.json','utf8')).version;
 const main=JSON.parse(await readFile(`.test-build/interactions-${version}.json`,'utf8'));
 const pages=JSON.parse(await readFile('.test-build/pages-current.json','utf8'));assert.equal(pages.version,version,'Current page interaction version');
 const release=JSON.parse(await readFile('.test-build/release-current.json','utf8'));assert.equal(release.version,version);
 const reports=[main,pages,release];const report={results:reports.flatMap(item=>item.results),errors:reports.flatMap(item=>item.errors),coverage:{observed:reports.flatMap(item=>item.coverage.observed),evidence:{}}};
 for(const item of reports)for(const [id,names]of Object.entries(item.coverage.evidence))report.coverage.evidence[id]=[...new Set([...(report.coverage.evidence[id]??[]),...names])];
 const successful=report.results.filter(test=>test.status==='pass');
 const base=await inventory(),byId=new Map(base.map(item=>[item.id,item]));
 for(const item of report.coverage.observed)byId.set(item.id,item);
 const controls=[...byId.values()].sort((a,b)=>a.id.localeCompare(b.id));
 const generated={format:1,controls};
 if(update)await writeFile('tests/coverage/controls.json',JSON.stringify(generated,null,2)+'\n');
 else assert.ok(JSON.stringify(JSON.parse(await readFile('tests/coverage/controls.json','utf8')))===JSON.stringify(generated),'Control inventory changed. Run npm run test:coverage:update and review tests/coverage/controls.json.');
 const tests=new Set(successful.map(item=>item.action)),evidence=report.coverage.evidence;
 const missing=uncoveredControls(controls,evidence,tests);
 const safe=value=>String(value).replaceAll('|',' / ').replaceAll('\n',' ');
 const counts={controls:controls.length,interactions:report.results.length,settings:new Set(controls.filter(item=>item.kind==='setting').map(item=>item.key)).size,settingValues:controls.filter(item=>item.kind==='setting').length,covered:controls.length-missing.length,uncovered:missing.length};
 const kinds=Object.entries(controls.reduce((out,item)=>{out[item.kind]=(out[item.kind]??0)+1;return out;},{})).map(([kind,count])=>`| ${kind} | ${count} |`).join('\n');
 const rows=controls.map(item=>`| ${safe(item.id)} | ${(evidence[item.id]??[]).slice(0,3).map(safe).join('; ')||'—'} | ${missing.includes(item)?'NOT COVERED':'PASS'} |`);
 await writeFile(`docs/COVERAGE_${version}.md`,`# Xedoc ${version} interaction coverage\n\nGenerated from the manifest, TypeScript HTML/DOM creation sites, keyboard listeners and browser DOM census. Source controls and their rendered action/value variants are counted separately. Runtime evidence combines the complete interaction suite and the mandatory Part 6d page suite; the VS Code window/dialog/menu APIs use a deterministic adapter. This does not run Electron or validate native VS Code menu painting. No paid turns.\n\n${!missing.length&&!report.errors.length&&report.results.every(item=>item.status==='pass')?'**ALL PASS**':'**INCOMPLETE**'}. ${counts.controls} controls; ${counts.interactions} interaction cases; ${counts.settings} settings / ${counts.settingValues} setting/value cases; ${counts.covered} covered; ${counts.uncovered} uncovered. Exclusions: none. The table lists up to three passing examples per control; the machine interaction report retains all evidence. Disabled policy controls are asserted disabled, rather than activated. Existing 0.4.0 native settings are operated through the native Settings adapter; M3-only controls are asserted absent there.\n\n| Inventory kind | Count |\n|---|---|\n${kinds}\n\n| Control | Interaction test(s) | Result |\n|---|---|---|\n`+rows.join('\n')+'\n');
 await writeFile('.test-build/coverage-missing.json',JSON.stringify(missing,null,2)+'\n');
 console.log(JSON.stringify(counts));assert.deepEqual(report.errors,[]);assert.ok(report.results.length&&report.results.every(test=>test.status==='pass'),'Every interaction must pass');assert.equal(missing.length,0,'Controls without passing interaction evidence; see .test-build/coverage-missing.json');return counts;
}
if(process.argv[1]?.endsWith('/coverage-gate.mjs'))await coverageGate({update:process.argv.includes('--update')});
