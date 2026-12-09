/** Serialize actual page tracks; compare sub-pages with Settings, never themselves. */
export function auditPageLayout(expected){
 const issues=[],box=node=>{const b=node.getBoundingClientRect();return {left:b.left,right:b.right,width:b.width};},near=(kind,a,b)=>{if(Math.abs(a-b)>1)issues.push({kind,a,b,delta:Math.abs(a-b)});};
 const main=document.querySelector('.account-main');if(!main)return {issues:[{kind:'missing common page container'}]};
 const style=getComputedStyle(main),b=box(main),grid=document.querySelector('.account-main>.account-cards'),gridStyle=grid&&getComputedStyle(grid),tracks=gridStyle?.gridTemplateColumns.split(' ').filter(Boolean).map(Number.parseFloat)??[];
 const layout={container:b,content:{left:b.left+parseFloat(style.paddingLeft),right:b.right-parseFloat(style.paddingRight)},columns:tracks.length,tracks,gap:gridStyle?parseFloat(gridStyle.columnGap):0};
 const reference=expected??layout;
 if(expected){near('page container left',b.left,reference.container.left);near('page container right',b.right,reference.container.right);near('page content left',layout.content.left,reference.content.left);near('page content right',layout.content.right,reference.content.right);near('page grid columns',tracks.length,reference.columns);near('page grid gap',layout.gap,reference.gap);for(let i=0;i<Math.min(tracks.length,reference.tracks.length);i++)near('page grid track width',tracks[i],reference.tracks[i]);}
 if(!grid)issues.push({kind:'missing shared page grid'});
 let cards=0;
 for(const card of main.querySelectorAll('.account-card')){
  if(card.getBoundingClientRect().width===0)continue;cards++;const c=box(card),s=getComputedStyle(card),end=s.gridColumnEnd,start=s.gridColumnStart;
  const span=end.startsWith('span ')?Number(end.slice(5)):start.startsWith('span ')?Number(start.slice(5)):end==='-1'?reference.columns:Number.isFinite(Number(start))&&Number.isFinite(Number(end))?Math.max(1,Number(end)-Number(start)):1;
  const width=reference.tracks.slice(0,span).reduce((n,x)=>n+x,0)+reference.gap*(span-1);
  if(c.width>width+1)issues.push({kind:'card exceeds Settings column span',where:card.id,actual:c.width,max:width,span});
  const offsets=reference.tracks.map((_,i)=>reference.content.left+reference.tracks.slice(0,i).reduce((n,x)=>n+x,0)+reference.gap*i);
  if(!offsets.some(x=>Math.abs(x-c.left)<=1))issues.push({kind:'card left outside Settings grid',where:card.id,actual:c.left,offsets});
 }
 return {layout,cards,issues};
}
