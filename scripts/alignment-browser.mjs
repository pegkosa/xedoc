/** Browser-side geometry audit of every rendered button and declared layout row. */
export function auditAlignment(){
 const issues=[],counts={buttons:0,iconPairs:0,rows:0,fields:0,columns:0,boxes:0,textBlocks:0,textLines:0,textEdges:0,textOverlapPairs:0,textClipBoxes:0},tolerance=1;
 const rect=node=>{const b=node.getBoundingClientRect();return {x:b.x,y:b.y,left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height};};
 const visible=node=>{const b=node.getBoundingClientRect(),s=getComputedStyle(node);if(!(b.width>0&&b.height>0&&s.display!=='none'&&s.visibility!=='hidden')||node.closest('[hidden],dialog:not([open])'))return false;for(let parent=node.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS'&&!parent.open){const summary=[...parent.children].find(child=>child.tagName==='SUMMARY');if(!summary?.contains(node))return false;}return true;};
 const name=node=>(node.id?'#'+node.id:node.tagName.toLowerCase()+(node.className&&typeof node.className==='string'?'.'+node.className.trim().replaceAll(/\s+/g,'.'):''))+' '+(node.getAttribute('aria-label')??node.textContent??'').trim().replaceAll(/\s+/g,' ').slice(0,90);
 const check=(kind,a,b,where)=>{if(Math.abs(a-b)>tolerance)issues.push({kind,where,a:+a.toFixed(3),b:+b.toFixed(3),delta:+Math.abs(a-b).toFixed(3)});};
 const center=b=>b.top+b.height/2;
 const union=nodes=>{const boxes=nodes.filter(visible).map(rect);if(!boxes.length)return;const top=Math.min(...boxes.map(b=>b.top)),bottom=Math.max(...boxes.map(b=>b.bottom));return {top,bottom,height:bottom-top};};
 function textRange(node){if(!node)return;const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);for(let text=walker.nextNode();text;text=walker.nextNode()){if(!text.textContent.trim()||text.parentElement.closest('.codicon,svg,.sr-only,select'))continue;const range=document.createRange();range.setStart(text,text.textContent.search(/\S/));range.setEnd(text,text.textContent.trimEnd().length);const b=range.getBoundingClientRect();if(b.width&&b.height)return b;}}
 const buttons=[...document.querySelectorAll('button,[role=button],summary')].filter(visible);
 for(const button of buttons){
  counts.buttons++;const b=rect(button),icons=[...button.querySelectorAll('.codicon,svg,.slash-key')].filter(node=>visible(node)&&node.closest('button,[role=button],summary')===button);
  const labels=[...button.children].filter(node=>visible(node)&&!node.matches('.codicon,svg,.slash-key,.sr-only,.context-progress')&&node.textContent?.trim());
  // Direct text nodes in native summary elements retain their native line boxes.
  const text=union(labels);
  for(const icon of icons){counts.iconPairs++;const target=text??b;check('icon/text centers',center(rect(icon)),center(target),name(button));}
  if(text&&!icons.length)check('text/button centers',center(text),center(b),name(button));
  for(const label of button.querySelectorAll('.button-label'))if(visible(label)){const range=document.createRange();range.selectNodeContents(label);const lines=[];for(const b of range.getClientRects())if(b.width&&b.height&&!lines.some(top=>Math.abs(top-b.top)<=1))lines.push(b.top);if(lines.length>1)issues.push({kind:'button label wrapped',where:name(button),lines:lines.length});}
  for(const child of button.children){if(!visible(child)||child.matches('.sr-only'))continue;const c=rect(child);if(c.left<b.left-1||c.right>b.right+1||c.top<b.top-1||c.bottom>b.bottom+1){const style=getComputedStyle(child),ownerStyle=getComputedStyle(button);if(!['hidden','clip','auto','scroll'].includes(style.overflowX)&&!['hidden','clip','auto','scroll'].includes(ownerStyle.overflowX))issues.push({kind:'button content outside box',where:name(button),button:b,child:c});}}
 }
 const parents=new Map();for(const button of buttons){const parent=button.parentElement;if(!parents.has(parent))parents.set(parent,[]);parents.get(parent).push(button);}
 for(const [parent,items]of parents){for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){const a=rect(items[i]),b=rect(items[j]);const overlap=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top),separate=a.right<=b.left+1||b.right<=a.left+1;if(overlap>=Math.min(a.height,b.height)/2&&separate){counts.rows++;check('button row heights',a.height,b.height,name(parent));check('button row centers',center(a),center(b),name(parent)+' / '+name(items[i])+' / '+name(items[j]));}if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)issues.push({kind:'buttons overlap',where:name(parent),a:name(items[i]),b:name(items[j])});}}
 for(const row of document.querySelectorAll('.sound-setting')){const select=row.querySelector('select'),button=row.querySelector('button');if(select&&button&&visible(select)&&visible(button)){counts.fields++;check('sound select/Test top',rect(select).top,rect(button).top,name(row));check('sound select/Test heights',rect(select).height,rect(button).height,name(row));}}
 for(const list of document.querySelectorAll('.key-values')){const terms=[...list.querySelectorAll('dt')],values=[...list.querySelectorAll('dd')];for(let i=0;i<terms.length;i++)if(values[i]&&visible(terms[i])&&visible(values[i])){counts.fields++;check('key/value centers',center(rect(terms[i])),center(rect(values[i])),name(list)+' '+terms[i].textContent);}}
 for(const field of document.querySelectorAll('.setting-field')){const label=field.querySelector(':scope>label'),control=field.querySelector(':scope>input,:scope>select');if(label&&control&&visible(label)&&visible(control)){counts.fields++;check('field label/control left',rect(label).left,rect(control).left,name(field));}}
 for(const card of document.querySelectorAll('.account-card,.key-card')){if(!visible(card))continue;const s=getComputedStyle(card),left=rect(card).left+parseFloat(s.borderLeftWidth)+parseFloat(s.paddingLeft);for(const child of card.querySelectorAll(':scope>h2,:scope>p.description,:scope>.setting-field,:scope>.key-values,:scope>.connection-state,:scope>.usage-stats,:scope>.sound-events'))if(visible(child)){counts.boxes++;check('card content left',rect(child).left,left,name(card)+' '+name(child));}}
 for(const list of document.querySelectorAll('.account-cards')){const cards=[...list.children].filter(node=>node.matches('.account-card')&&visible(node));for(let i=0;i<cards.length;i++)for(let j=i+1;j<cards.length;j++){const a=rect(cards[i]),b=rect(cards[j]);if(Math.abs(a.top-b.top)<=1){counts.boxes++;check('card row heights',a.height,b.height,name(cards[i])+' / '+name(cards[j]));check('card row widths',a.width,b.width,name(cards[i])+' / '+name(cards[j]));}}}
 for(const list of document.querySelectorAll('.mcp-list,#section-mcp')){const rows=[...list.querySelectorAll('.mcp-compact-row')].filter(visible);if(rows.length){const first=rows[0];for(const row of rows){for(const selector of ['.mcp-state-cell','.server-tools',':scope>button:last-child']){const a=first.querySelector(selector),b=row.querySelector(selector);if(a&&b&&visible(a)&&visible(b)){counts.columns++;check('MCP shared column left',rect(a).left,rect(b).left,name(row)+' '+selector);check('MCP shared column right',rect(a).right,rect(b).right,name(row)+' '+selector);}}}}}
 const composer=document.querySelector('.composer');if(composer&&visible(composer)){const expected=rect(composer);if(expected.top<0||expected.bottom>innerHeight+1)issues.push({kind:'composer outside viewport',where:'.composer',top:expected.top,bottom:expected.bottom,height:innerHeight});for(const node of document.querySelectorAll('#messages>*,#emptyReady,#chatKeyPrompt,#error,#queue,#infoCard,#chatFind,#approvals>.approval,dialog[open]'))if(visible(node)){counts.columns++;const b=rect(node);check('chat column left',b.left,expected.left,name(node));check('chat column right',b.right,expected.right,name(node));for(let parent=node.parentElement;parent&&parent!==document.body;parent=parent.parentElement){if(['auto','scroll','hidden','clip'].includes(getComputedStyle(parent).overflowX)){const p=rect(parent),end=p.left+parent.clientLeft+parent.clientWidth;if(b.left<p.left+parent.clientLeft-1||b.right>end+1)issues.push({kind:'chat column clipped by ancestor',where:name(node),parent:name(parent),left:b.left,right:b.right,clipLeft:p.left+parent.clientLeft,clipRight:end});}}}}

 for(const row of document.querySelectorAll('.mcp-entry,.mcp-entry-main,.mcp-compact-row,.filter-row,.folder-switch,.composer-toolbar,.sub-agent-choice,.checkbox-row,.connection-state,.usage-controls label,.undo-file,.undo-head,.edit-bar,.approval-actions,.warning-controls,.actions,.inline-search,.section-heading')){
  if(!visible(row))continue;const nodes=[...row.children].flatMap(node=>getComputedStyle(node).display==='contents'?[...node.children]:[node]).filter(node=>visible(node)&&getComputedStyle(node).position!=='absolute');
  for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){const a=rect(nodes[i]),b=rect(nodes[j]);if(Math.max(a.top,b.top)<Math.min(a.bottom,b.bottom)-1){counts.rows++;check('layout row centers',center(a),center(b),name(row)+' / '+name(nodes[i])+' / '+name(nodes[j]));const first=textRange(nodes[i]),second=textRange(nodes[j]);if(first&&second){counts.textEdges++;check('row text centers',center(first),center(second),name(row)+' / '+name(nodes[i])+' / '+name(nodes[j]));}}}
 }

 for(const row of document.querySelectorAll('.row.user')){const body=row.querySelector(':scope>.body'),actions=row.querySelector(':scope>.message-actions');if(body&&actions&&visible(body)&&visible(actions)){counts.rows++;/* 0.5.5: the options sit under the message and end at its right edge */check('message actions right edge',rect(actions).right,rect(body).right,name(row));check('message actions under the message',Math.max(rect(body).bottom,rect(actions).top),rect(actions).top,name(row));}}
 const info=document.querySelector('.info-card:not([hidden])');if(info){const title=info.querySelector('h2');for(const button of info.querySelectorAll(':scope>button'))if(title&&visible(title)&&visible(button)&&getComputedStyle(button).position==='absolute'){counts.rows++;check('status heading/actions centers',center(rect(title)),center(rect(button)),name(button));}}

 // Actual glyph ranges catch centred flex children whose element boxes look aligned.
 const textBox=textRange;
 const centeredTextAllowList=['#emptyReady h1','#emptyTip'];
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 for(let text=walker.nextNode();text;text=walker.nextNode()){
  const owner=text.parentElement;if(!owner||!text.textContent.trim()||!visible(owner)||owner.closest('script,style,svg,.codicon,.sr-only,select,textarea'))continue;
  counts.textBlocks++;const allowed=centeredTextAllowList.some(selector=>owner.matches(selector)||owner.closest(selector));
  if(getComputedStyle(owner).textAlign==='center'&&!allowed)issues.push({kind:'centred text outside hero allow-list',where:name(owner)});
  if(allowed||owner.closest('pre,code'))continue;
  const range=document.createRange();range.setStart(text,text.textContent.search(/\S/));range.setEnd(text,text.textContent.trimEnd().length);
  const fragments=[...range.getClientRects()].filter(b=>b.width&&b.height);let lines=[];for(const fragment of fragments){const line=lines.find(b=>Math.abs(b.top-fragment.top)<=1);if(line)line.left=Math.min(line.left,fragment.left);else lines.push({top:fragment.top,left:fragment.left});}if(text.previousSibling||getComputedStyle(owner).display==='inline'&&owner.previousSibling)lines=lines.slice(1);
  for(let i=1;i<lines.length;i++){counts.textLines++;check('wrapped text left edges',lines[i].left,lines[0].left,name(owner));}
 }
 for(const block of document.querySelectorAll('.page-heading,.sidebar-account>div,.usage-period')){
  const text=[...block.children].filter(node=>visible(node)&&node.matches('h1,p,strong,.key-hint,.period-label,.metric-amount')).map(textBox).filter(Boolean);
  for(let i=1;i<text.length;i++){counts.textEdges++;check('text block left edges',text[0].left,text[i].left,name(block));}
 }
 for(const entry of document.querySelectorAll('.mcp-entry')){
  const button=entry.querySelector('[data-mcp-id]'),title=button?.querySelector('strong'),status=entry.querySelector('.mcp-status>span:not(.codicon)'),glyph=button?.querySelector('.codicon');
  const a=textBox(title),b=textBox(status),result=textBox(entry.querySelector(':scope>.mcp-test-result')),error=textBox(entry.querySelector('.mcp-error-message'));if(a&&error){counts.textEdges++;check('MCP name/error text left edges',a.left,error.left,name(entry));}if(b&&result){counts.textEdges++;check('MCP status/result text left edges',b.left,result.left,name(entry));}if(a&&b){counts.textEdges++;if(glyph){const expected=rect(button).left+parseFloat(getComputedStyle(button).paddingLeft)+rect(glyph).width+parseFloat(getComputedStyle(button).columnGap);check('MCP name left edge',a.left,expected,name(entry));}if(Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)<Math.min(a.height,b.height)/2)check('MCP name/status text left edges',a.left,b.left,name(entry));}
 }
 for(const list of document.querySelectorAll('.mcp-view')){const entries=[...list.querySelectorAll('.mcp-entry')];if(entries.length){for(const entry of entries)for(const selector of ['.mcp-status','.server-tools','[data-mcp-test]']){const first=entries[0].querySelector(selector),current=entry.querySelector(selector);if(first&&current&&visible(first)&&visible(current)){counts.columns++;check('MCP sidebar column left',rect(first).left,rect(current).left,name(entry)+' '+selector);check('MCP sidebar column right',rect(first).right,rect(current).right,name(entry)+' '+selector);}}}}
 for(const label of document.querySelectorAll('#effortName,#modeLabel,.sidebar-account strong'))if(visible(label)){
  const b=rect(label);if(label.scrollWidth>label.clientWidth+1)issues.push({kind:'required label clipped',where:name(label)});
  for(let parent=label.parentElement;parent&&parent!==document.body;parent=parent.parentElement)if(['hidden','clip','auto','scroll'].includes(getComputedStyle(parent).overflowX)){const p=rect(parent);if(b.left<p.left+parent.clientLeft-1||b.right>p.left+parent.clientLeft+parent.clientWidth+1)issues.push({kind:'required label clipped by ancestor',where:name(label),parent:name(parent)});}
 }
 const body=document.body;if(body.scrollWidth>innerWidth+1)issues.push({kind:'horizontal page overflow',where:'body',scroll:body.scrollWidth,viewport:innerWidth});
 for(const chips of document.querySelectorAll('.attachment-chips')){const items=[...chips.children].filter(visible);for(let i=1;i<items.length;i++)if(Math.abs(rect(items[0]).top-rect(items[i]).top)<=1){counts.rows++;check('attachment chip heights',rect(items[0]).height,rect(items[i]).height,name(chips));}}
 for(const row of document.querySelectorAll('.filter-row,.folder-switch,.composer-toolbar,.mcp-compact-row'))if(visible(row)&&row.scrollWidth>row.clientWidth+1)issues.push({kind:'horizontal row overflow',where:name(row),scroll:row.scrollWidth,width:row.clientWidth});

 // Audit independent painted text/badge boxes, including anonymous version text.
 // Separate overlay surfaces may intentionally cover the document underneath.
 const atoms=[],clipValues=['hidden','clip'];
 const painted=node=>{if(!visible(node))return false;for(let p=node;p&&p!==document.body;p=p.parentElement)if(getComputedStyle(p).opacity==='0')return false;return true;};
 const surface=node=>node.closest('#chatPopup,dialog[open],#stickyPrompt')??document.body;
 function atom(node,box){
  const a={node,surface:surface(node),left:box.left,right:box.right,top:box.top,bottom:box.bottom,scrollRoot:null},paint={left:box.left,right:box.right,top:box.top,bottom:box.bottom};let inScroll=false;
  for(let parent=node;parent&&parent!==document.body;parent=parent.parentElement){const style=getComputedStyle(parent),b=rect(parent),left=b.left+parent.clientLeft,top=b.top+parent.clientTop;
   if(['hidden','clip','auto','scroll'].includes(style.overflowX)){a.left=Math.max(a.left,left);a.right=Math.min(a.right,left+parent.clientWidth);paint.left=Math.max(paint.left,left);paint.right=Math.min(paint.right,left+parent.clientWidth);}
   if(['hidden','clip','auto','scroll'].includes(style.overflowY)){paint.top=Math.max(paint.top,top);paint.bottom=Math.min(paint.bottom,top+parent.clientHeight);if(!inScroll&&clipValues.includes(style.overflowY)){a.top=Math.max(a.top,top);a.bottom=Math.min(a.bottom,top+parent.clientHeight);}}
   if(!inScroll&&['auto','scroll'].includes(style.overflowY)){a.scrollRoot=parent;inScroll=true;}
  }paint.left=Math.max(0,paint.left);paint.right=Math.min(innerWidth,paint.right);paint.top=Math.max(0,paint.top);paint.bottom=Math.min(innerHeight,paint.bottom);a.paint=paint;return a;
 }
 const glyphs=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 for(let text=glyphs.nextNode();text;text=glyphs.nextNode()){
  const node=text.parentElement;if(!node||!text.textContent.trim()||!painted(node)||node.closest('script,style,svg,.codicon,.sr-only,select,textarea'))continue;
  const range=document.createRange();range.setStart(text,text.textContent.search(/\S/));range.setEnd(text,text.textContent.trimEnd().length);
  const fragments=[...range.getClientRects()].filter(box=>box.width&&box.height);let clippedFragments=fragments.map(box=>({top:box.top,bottom:box.bottom}));
  for(let parent=node;parent;parent=parent.parentElement){
   const style=getComputedStyle(parent),box=rect(parent);
   if(clipValues.includes(style.overflowY)&&parent.clientHeight>0){
    counts.textClipBoxes++;
    if(parent.scrollHeight>parent.clientHeight+1)issues.push({kind:'text clipped vertically',where:name(node),clip:name(parent),scroll:parent.scrollHeight,client:parent.clientHeight});
    const top=box.top+parent.clientTop,bottom=top+parent.clientHeight;
    for(const glyph of clippedFragments)if(glyph.top<top-.25||glyph.bottom>bottom+.25)issues.push({kind:'glyph outside vertical clip',where:name(node),clip:name(parent),top:glyph.top,bottom:glyph.bottom,clipTop:top,clipBottom:bottom});
   }
   // A scrollport may intentionally show part of a line. Continue checking
   // all outer clip boxes against the glyph portion painted by that scrollport.
   if(['auto','scroll'].includes(style.overflowY)){const top=box.top+parent.clientTop,bottom=top+parent.clientHeight;clippedFragments=clippedFragments.map(glyph=>({top:Math.max(glyph.top,top),bottom:Math.min(glyph.bottom,bottom)})).filter(glyph=>glyph.bottom>glyph.top);}
  }
  if(node.closest('.status-chip,.count-badge'))continue;
  for(const fragment of fragments){const a=atom(node,fragment);if(a.right>a.left+1&&a.bottom>a.top)atoms.push(a);}
 }
 for(const badge of document.querySelectorAll('.status-chip,.count-badge'))if(painted(badge))atoms.push(atom(badge,rect(badge)));
 const cells=new Map(),pairs=new Set();
 for(let i=0;i<atoms.length;i++){const a=atoms[i];for(let x=Math.floor(a.left/64);x<=Math.floor(a.right/64);x++)for(let y=Math.floor(a.top/32);y<=Math.floor(a.bottom/32);y++){
  const key=x+':'+y,values=cells.get(key)??[];
  for(const j of values){const pair=j+':'+i;if(pairs.has(pair))continue;pairs.add(pair);const b=atoms[j];if(a.surface!==b.surface||a.node===b.node||a.node.contains(b.node)||b.node.contains(a.node))continue;counts.textOverlapPairs++;
   const p=a.scrollRoot===b.scrollRoot?a:a.paint,q=a.scrollRoot===b.scrollRoot?b:b.paint;if(Math.min(p.right,q.right)-Math.max(p.left,q.left)>.25&&Math.min(p.bottom,q.bottom)-Math.max(p.top,q.top)>.25)issues.push({kind:'text/badge boxes overlap',where:name(a.node),other:name(b.node)});
  }values.push(i);cells.set(key,values);
 }}
 const version=document.querySelector('#section-program .key-values dd');if(version){const badge=version.querySelector('.status-chip'),number=version.querySelector('.version-number');if(badge&&number){const a=rect(number),b=rect(badge);if(Math.abs(center(a)-center(b))<=1&&b.left-a.right<7.99)issues.push({kind:'version/badge spacing',where:name(version),gap:b.left-a.right});}}
 return {counts,issues};
}
