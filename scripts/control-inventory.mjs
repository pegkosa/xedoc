/** Test-only instrumentation. Inventory is derived from source and the contribution manifest. */
import ts from 'typescript';
import {build} from 'esbuild';
import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import {relative,join,resolve} from 'node:path';
const tags=new Set(['button','a','input','select','textarea','summary','option']);
export const controlSites=new Map();
export function instrumentControls(source,file,root=process.cwd()) {
 const path=relative(root,file).replaceAll('\\','/');
 if(!/^(src\/ui\/|webview\/)/.test(path))return source;
 const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const factories=new Set();
 function discover(node){
  if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.initializer&&(ts.isArrowFunction(node.initializer)||ts.isFunctionExpression(node.initializer))&&/<(?:button|input|select|textarea|summary|option)\b/.test(node.initializer.getText(ast)))factories.add(node.name.text);
  ts.forEachChild(node,discover);
 }discover(ast);
 const identify=(node,tag,index=0)=>{
  const pos=ast.getLineAndCharacterOfPosition(node.getStart(ast));
  const id=`source:${path}:${pos.line+1}:${pos.character+1}:${tag}:${index}`;
  controlSites.set(id,{id,kind:tag==='keyboard'?'keyboard':tag==='factory'?'factoryCall':'element',source:`${path}:${pos.line+1}`,tag});return id;
 };
 function markup(node,text){
  // replace() search/replacement fragments are not new controls.
  if(ts.isCallExpression(node.parent)&&ts.isPropertyAccessExpression(node.parent.expression)&&node.parent.expression.name.text==='replace')return text;
  let index=0;
  return text.replace(/<(button|a|input|select|textarea|summary|option|div|span)\b/g,(match,tag,offset)=>{
   if(tag==='div'||tag==='span'){
    const raw=source.indexOf(match,node.getStart(ast)+offset);
    if(!/\brole="(?:treeitem|button|switch|checkbox|menuitem)"/.test(source.slice(raw,source.indexOf('>',raw))))return match;
   }
   return `${match} data-xedoc-control="${identify(node,tag,index++)}"`;
  });
 }
 const transformed=ts.transform(ast,[context=>{
  const f=context.factory;
  const visit=node=>{
   if(ts.isStringLiteral(node)){const text=markup(node,node.text);if(text!==node.text)return f.createStringLiteral(text);}
   if(ts.isNoSubstitutionTemplateLiteral(node)){const text=markup(node,node.text);if(text!==node.text)return f.createNoSubstitutionTemplateLiteral(text);}
   if(ts.isTemplateHead(node)){const text=markup(node,node.text);if(text!==node.text)return f.createTemplateHead(text);}
   if(ts.isTemplateMiddle(node)){const text=markup(node,node.text);if(text!==node.text)return f.createTemplateMiddle(text);}
   if(ts.isTemplateTail(node)){const text=markup(node,node.text);if(text!==node.text)return f.createTemplateTail(text);}
   if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)){
    const name=node.expression.name.text;
    const possibleTags=name==='createElement'&&node.arguments[0]?[...node.arguments[0].getText(ast).matchAll(/['"]([a-z]+)['"]/g)].map(match=>match[1]).filter(tag=>tags.has(tag)):[];
    if(name==='createElement'&&possibleTags.length){
     const id=identify(node,possibleTags[0]);
     return f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier('globalThis'),'__xedocCoverageElement'),undefined,[ts.visitEachChild(node,visit,context),f.createStringLiteral(id)]);
    }
    if(name==='addEventListener'&&ts.isStringLiteral(node.arguments[0])&&['keydown','keyup'].includes(node.arguments[0].text)&&node.arguments[1]){
     const id=identify(node,'keyboard');const keys=[...node.arguments[1].getText(ast).matchAll(/['"](Escape|Enter|Tab|ArrowDown|ArrowUp|ArrowLeft|ArrowRight|Home|End|[fl@/ ])['"]/g)].map(match=>match[1]);
     const site=controlSites.get(id);site.keys=[...new Set(keys)];
     const args=node.arguments.map((arg,index)=>index===1?f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier('globalThis'),'__xedocCoverageKeys'),undefined,[f.createStringLiteral(id),f.createArrayLiteralExpression(site.keys.map(key=>f.createStringLiteral(key))),ts.visitNode(arg,visit)]):ts.visitNode(arg,visit));
     return f.updateCallExpression(node,node.expression,node.typeArguments,args);
    }
   }
   if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&factories.has(node.expression.text)){
    const id=identify(node,'factory');controlSites.get(id).factory=node.expression.text;
    return f.createCallExpression(f.createPropertyAccessExpression(f.createIdentifier('globalThis'),'__xedocCoverageMarkup'),undefined,[ts.visitEachChild(node,visit,context),f.createStringLiteral(id)]);
   }
   return ts.visitEachChild(node,visit,context);
  };return node=>ts.visitNode(node,visit);
 }]);
 const result=ts.createPrinter().printFile(transformed.transformed[0]);transformed.dispose();return result;
}
async function files(path){const out=[];for(const entry of await readdir(path,{withFileTypes:true})){const full=join(path,entry.name);if(entry.isDirectory())out.push(...await files(full));else if(full.endsWith('.ts'))out.push(full);}return out;}
export function settingCases(key,schema){
 if(schema.enum){
  const cases=[...schema.enum.map(value=>({name:JSON.stringify(value),value,valid:true})),{name:'invalid',value:'__invalid__',valid:false}];
  if(schema.enum.some(value=>typeof value==='string')&&!schema.enum.includes(''))cases.push({name:'empty',value:'',valid:false});
  const numbers=schema.enum.filter(value=>typeof value==='number');
  if(numbers.length)cases.push({name:'below minimum',value:Math.min(...numbers)-1,valid:false},{name:'above maximum',value:Math.max(...numbers)+1,valid:false},{name:'fraction',value:Math.min(...numbers)+0.5,valid:false},{name:'numeric string',value:String(numbers[0]),valid:false});
  return cases;
 }
 const types=Array.isArray(schema.type)?schema.type:[schema.type];
 if(types.includes('boolean'))return [true,false].map(value=>({name:String(value),value,valid:true}));
 if(types.some(type=>['number','integer'].includes(type))){const cases=[];if(types.includes('null'))cases.push({name:'null',value:null,valid:true});if(schema.minimum!==undefined)cases.push({name:'minimum',value:schema.minimum,valid:true},{name:'below minimum',value:schema.minimum-1,valid:false});if(schema.maximum!==undefined)cases.push({name:'maximum',value:schema.maximum,valid:true},{name:'above maximum',value:schema.maximum+1,valid:false});cases.push({name:'invalid',value:'invalid',valid:false});if(types.includes('integer')||schema.multipleOf===1||key==='xedoc.sound.volume')cases.push({name:'fraction',value:1.5,valid:false});return cases;}
 if(key.endsWith('defaultReasoningEffort'))return [{name:'empty',value:'',valid:false},{name:'valid',value:'high',valid:true},{name:'invalid',value:'__invalid__',valid:false}];
 if(types.includes('string'))return [{name:'empty',value:'',valid:true},...(key.includes('Path')||key.endsWith('home')||key.endsWith('customFile')?[{name:'valid',fixture:key.slice(6),valid:true},{name:'invalid',value:key.endsWith('customFile')?'relative.wav':'relative-path',valid:false}]:[{name:'valid',value:'balanced',valid:true},{name:'invalid',value:'\u0000invalid',valid:false}])];
 if(key.endsWith('allowedModels'))return [{name:'null',value:null,valid:true},{name:'empty',value:[],valid:true},{name:'one model',value:['balanced'],valid:true},{name:'invalid',value:[1],valid:false},{name:'empty model',value:[''],valid:false},{name:'duplicate model',value:['balanced','balanced'],valid:false}];
 if(key.endsWith('patterns'))return [{name:'empty',value:[],valid:true},{name:'valid',value:['PRIVATE_[A-Z]+'],valid:true},{name:'invalid',value:['['],valid:false}];
 if(key.endsWith('warningLimit'))return [{name:'off',value:null,valid:true},{name:'day',value:{period:'day',tokens:1},valid:true},{name:'week',value:{period:'week',tokens:10},valid:true},{name:'invalid',value:{period:'day',tokens:0},valid:false},{name:'tokens fractional',value:{period:'week',tokens:1.5},valid:false},{name:'tokens nonnumeric',value:{period:'day',tokens:'invalid'},valid:false},{name:'period invalid',value:{period:'month',tokens:1},valid:false}];
 if(key.endsWith('costRates'))return [{name:'empty',value:{},valid:true},{name:'valid',value:{balanced:{input:1,output:2,cachedInput:0,cacheWriteInput:3}},valid:true},{name:'invalid',value:{balanced:{input:-1,output:2}},valid:false},...Object.entries(schema.additionalProperties.properties).flatMap(([field,rule])=>[{name:field+' minimum',value:{balanced:{input:1,output:2,[field]:rule.minimum}},valid:true},{name:field+' below minimum',value:{balanced:{input:1,output:2,[field]:rule.minimum-1}},valid:false},{name:field+' nonnumeric',value:{balanced:{input:1,output:2,[field]:'invalid'}},valid:false}])];
 throw Error('No value matrix for '+key);
}
export async function inventory(root=process.cwd()){
 controlSites.clear();for(const file of [...await files(join(root,'src/ui')),...await files(join(root,'webview'))])instrumentControls(await readFile(file,'utf8'),file,root);
 // Only code reachable in the shipped entry points is user-visible. Tree-shaking removes
 // unused legacy rendering helpers without requiring hand-maintained exclusions.
 let reachable='';
 const buildSource=ts.createSourceFile('scripts/build.mjs',await readFile(join(root,'scripts/build.mjs'),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),entries=new Set();
 function buildEntries(node){if(ts.isPropertyAssignment(node)&&node.name.getText(buildSource)==='entryPoints'&&ts.isArrayLiteralExpression(node.initializer))for(const item of node.initializer.elements){if(!ts.isStringLiteral(item))throw Error('Dynamic build entry needs automatic inventory support');entries.add(item.text);}ts.forEachChild(node,buildEntries);}buildEntries(buildSource);
 if(!entries.size)throw Error('No production entry points found for control inventory');
 for(const entry of entries){
  const output=await build({entryPoints:[join(root,entry)],bundle:true,platform:entry.startsWith('src/')?'node':'browser',format:'cjs',external:['vscode'],minify:true,write:false,plugins:[{name:'inventory',setup(build){build.onLoad({filter:/\.ts$/},async args=>({contents:instrumentControls(await readFile(args.path,'utf8'),args.path,root),loader:'ts'}));}}]});reachable+=output.outputFiles[0].text;
 }
 const manifest=JSON.parse(await readFile(join(root,'package.json'),'utf8')).contributes;
 const controls=[...controlSites.values()].filter(item=>reachable.includes(item.id));
 for(const item of [...controls])if(item.kind==='keyboard')for(const key of item.keys)controls.push({id:item.id+'#key='+key,kind:'keyboardKey',source:item.source,key});
 for(const item of manifest.commands)controls.push({id:'command:'+item.command,kind:'command',...item});
 for(const [location,items]of Object.entries(manifest.menus))items.forEach((item,index)=>controls.push({id:`menu:${location}:${index}:${item.command}`,kind:'menu',location,...item}));
 manifest.keybindings.forEach((item,index)=>controls.push({id:`keybinding:${index}:${item.command}`,kind:'keybinding',...item}));
 for(const [location,items]of Object.entries(manifest.viewsContainers))for(const item of items)controls.push({...item,id:'container:'+item.id,contributionId:item.id,kind:'container',location});
 for(const [container,items]of Object.entries(manifest.views))for(const item of items)controls.push({...item,id:'view:'+item.id,contributionId:item.id,kind:'view',container});
 for(const [key,schema]of Object.entries(manifest.configuration.properties))for(const value of settingCases(key,schema))controls.push({id:`setting:${key}:${value.name}`,kind:'setting',key,schema,case:value});
 return controls.sort((a,b)=>a.id.localeCompare(b.id));
}
if(process.argv[1]===resolve('scripts/control-inventory.mjs')){await mkdir('tests/coverage',{recursive:true});const controls=await inventory();await writeFile('tests/coverage/controls.json',JSON.stringify({format:1,controls},null,2)+'\n');console.log(`Generated ${controls.length} source/manifest controls.`);}
