import {
  clamp, limits, resolveAnchor, type Anchor, type Board, type Box,
  type Card, type Line, type Paragraph, type XY
} from "./noteBoard.ts";

type Item=Card|Line;
export const items=(b:Board):Item[]=>[...b.cards,...b.lines];
export type Selection=ReadonlySet<string>;
const uid=()=>crypto.randomUUID();
export const alignment=["left","center","right","top","middle","bottom"] as const;
export type Alignment=typeof alignment[number];

export function members(b:Board,ids:Selection){
  const all=items(b);
  const groups=new Set(all.filter(i=>ids.has(i.id)&&i.group).map(i=>i.group));
  return all.filter(i=>ids.has(i.id)||!!i.group&&groups.has(i.group));
}
export function pick(b:Board,ids:Selection,id:string,toggle:boolean){
  if(id==="source")return new Set([id]);
  const next=new Set(toggle?ids:[]);
  next.delete("source");
  const remove=toggle&&ids.has(id);
  for(const item of members(b,new Set([id]))){
    if(remove)next.delete(item.id);else next.add(item.id);
  }
  return next;
}

function mapItems(b:Board,ids:Selection,patch:Partial<Pick<Item,"locked"|"group"|"color">>):Board{
  const apply=<T extends Item>(item:T)=>ids.has(item.id)?{...item,...patch}:item;
  return {...b,cards:b.cards.map(apply),lines:b.lines.map(apply)};
}
export function setLock(b:Board,ids:Selection,locked:boolean){
  if(ids.has("source"))return {...b,sourceLocked:locked||undefined};
  return mapItems(b,ids,{locked:locked||undefined});
}
export function setGroup(b:Board,ids:Selection,join:boolean){
  if(ids.has("source")||members(b,ids).some(i=>i.locked)||join&&ids.size<2)return b;
  return mapItems(b,ids,{group:join?uid():undefined});
}
export function tintItems(b:Board,ids:Selection,color:Card["color"]){
  if(!ids.size||ids.has("source")||members(b,ids).some(i=>i.locked))return b;
  return mapItems(b,ids,{color});
}

export function removeItems(b:Board,ids:Selection):Board{
  if(!ids.size||ids.has("source"))return b;
  const removed=new Set(ids);
  for(const l of b.lines)if(l.kind==="arrow"&&
    (ids.has(l.from.target??"")||ids.has(l.to.target??"")))removed.add(l.id);
  if(items(b).some(i=>i.locked&&removed.has(i.id)))return b;
  return pruneGroups({...b,cards:b.cards.filter(c=>!removed.has(c.id)),lines:b.lines.filter(l=>!removed.has(l.id))});
}

function pruneGroups(b:Board){
  const counts=new Map<string,number>();
  for(const i of items(b))if(i.group)counts.set(i.group,(counts.get(i.group)??0)+1);
  const alone=items(b).filter(i=>i.group&&counts.get(i.group)===1);
  return alone.length?mapItems(b,new Set(alone.map(i=>i.id)),{group:undefined}):b;
}

const shift=(p:XY,d:XY)=>({x:clamp(p.x+d.x,-1e8,1e8),y:clamp(p.y+d.y,-1e8,1e8)});
function translate(line:Line,d:XY):Line {
  const move=(a:Anchor)=>a.target?a:shift(a,d);
  return line.kind==="pen"?{...line,points:line.points.map(p=>shift(p,d))}
    :{...line,from:move(line.from),to:move(line.to)};
}
export function moveItems(b:Board,ids:Selection,d:XY):Board{
  if(ids.has("source"))return b.sourceLocked?b:{...b,source:{...b.source,...shift(b.source,d)}};
  if(items(b).some(i=>ids.has(i.id)&&i.locked))return b;
  const moved=b.cards.filter(c=>ids.has(c.id)).map(c=>({...c,...shift(c,d)}));
  const lines=b.lines.map(l=>ids.has(l.id)?translate(l,d):l);
  return {...b,cards:[...b.cards.filter(c=>!ids.has(c.id)),...moved],lines};
}

// Only the copies get new identities. Reconnect internal edges, preserve
// links to the source and move a standalone arrow off its original endpoints.
export function duplicateItems(target:Board,b:Board,ids:Selection,d:XY,paragraphs:Paragraph[]=[]){
  const cards=b.cards.filter(c=>ids.has(c.id));
  const lines=b.lines.filter(l=>ids.has(l.id)||l.kind==="arrow"&&
    ids.has(l.from.target??"")&&ids.has(l.to.target??""));
  if(!cards.length&&!lines.length||cards.length+target.cards.length>limits.cards||
    lines.length+target.lines.length>limits.lines)return;
  const copies=new Map([...cards,...lines].map(i=>[i.id,uid()]));
  const retained=new Set(["source",...target.cards.map(c=>c.id)]);
  const groups=new Map<string,string>();
  function identity(item:Item){
    if(item.group&&!groups.has(item.group))groups.set(item.group,uid());
    return {id:copies.get(item.id)!,locked:undefined,group:item.group?groups.get(item.group):undefined};
  }
  const next:Board={...target,cards:[...target.cards,...cards.map(c=>({...c,...identity(c),...shift(c,d)}))],
    lines:[...target.lines,...lines.map((line):Line=>{
      if(line.kind==="pen")return {...translate(line,d),...identity(line)};
      const detach=line.from.target&&line.to.target&&!copies.has(line.from.target)&&!copies.has(line.to.target);
      function copy(a:Anchor):Anchor{
        if(!a.target||detach||!copies.has(a.target)&&!retained.has(a.target))
          return shift(resolveAnchor(a,b,paragraphs),d);
        return {...a,target:copies.get(a.target)??a.target};
      }
      return {...line,...identity(line),from:copy(line.from),to:copy(line.to)};
    })]};
  return {board:pruneGroups(next),ids:new Set(copies.values())};
}

export function boxFrom(a:XY,b:XY):Box{
  return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)};
}
export function bounds(boxes:Box[]):Box{
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const r of boxes){
    x=Math.min(x,r.x);y=Math.min(y,r.y);
    right=Math.max(right,r.x+r.w);bottom=Math.max(bottom,r.y+r.h);
  }
  return {x,y,w:right-x,h:bottom-y};
}
export function pathPoints(line:Line,b:Board,paragraphs:Paragraph[]){
  return line.kind==="pen"?line.points:[resolveAnchor(line.from,b,paragraphs),resolveAnchor(line.to,b,paragraphs)];
}
export function itemBox(i:Item,b:Board,paragraphs:Paragraph[]){
  if("w" in i)return i;
  const points=pathPoints(i,b,paragraphs);
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const p of points){
    left=Math.min(left,p.x);right=Math.max(right,p.x);
    top=Math.min(top,p.y);bottom=Math.max(bottom,p.y);
  }
  return {x:left,y:top,w:right-left,h:bottom-top};
}

const unit=(i:Item)=>i.group?"group:"+i.group:i.id;
export function alignable(i:Item){
  return "w" in i||i.kind==="pen"||!i.from.target&&!i.to.target;
}
export function unitCount(selected:Item[]){
  return new Set(selected.filter(alignable).map(unit)).size;
}
export function alignItems(b:Board,ids:Selection,how:Alignment):Board{
  const chosen=members(b,ids);
  if(chosen.some(i=>i.locked))return b;
  const units=new Map<string,Box>();
  for(const i of chosen.filter(alignable)){
    const key=unit(i),rect=itemBox(i,b,[]),prior=units.get(key);
    units.set(key,prior?bounds([rect,prior]):rect);
  }
  if(units.size<2)return b;
  const horizontal=alignment.indexOf(how)<3;
  const amount=(alignment.indexOf(how)%3)/2;
  const coord=(r:Box)=>horizontal?r.x+r.w*amount:r.y+r.h*amount;
  const at=coord(bounds([...units.values()]));
  function delta(i:Item){
    const group=units.get(unit(i));
    const n=group?at-coord(group):0;
    return {x:horizontal?n:0,y:horizontal?0:n};
  }
  return {...b,cards:b.cards.map(c=>ids.has(c.id)?{...c,...shift(c,delta(c))}:c),
    lines:b.lines.map(l=>ids.has(l.id)?translate(l,delta(l)):l)};
}

function intersects(a:XY,b:XY,r:Box){
  let start=0,end=1;
  for(const k of ["x","y"] as const){
    const d=b[k]-a[k],low=r[k]-a[k],high=low+(k==="x"?r.w:r.h);
    if(!d){if(low>0||high<0)return false;continue}
    const t=low/d,u=high/d;
    start=Math.max(start,Math.min(t,u));end=Math.min(end,Math.max(t,u));
    if(start>end)return false;
  }
  return true;
}
export function marquee(b:Board,r:Box,paragraphs:Paragraph[]=[],previous:Selection=new Set()){
  const ids=new Set(previous);
  ids.delete("source");
  for(const c of b.cards)if(c.x<=r.x+r.w&&c.y<=r.y+r.h&&c.x+c.w>=r.x&&c.y+c.h>=r.y)ids.add(c.id);
  for(const l of b.lines){
    const pts=pathPoints(l,b,paragraphs);
    if(pts.some((p,i)=>i>0&&intersects(pts[i-1],p,r)))ids.add(l.id);
  }
  return new Set(members(b,ids).map(i=>i.id));
}

function distance(p:XY,a:XY,b:XY){
  const x=b.x-a.x,y=b.y-a.y;
  const t=x||y?clamp(((p.x-a.x)*x+(p.y-a.y)*y)/(x*x+y*y),0,1):0;
  return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y);
}
function touches(a:XY,b:XY,c:XY,d:XY,r:number){
  if(Math.max(a.x,b.x)+r<Math.min(c.x,d.x)||Math.min(a.x,b.x)-r>Math.max(c.x,d.x)||
    Math.max(a.y,b.y)+r<Math.min(c.y,d.y)||Math.min(a.y,b.y)-r>Math.max(c.y,d.y))return false;
  const side=(p:XY,q:XY,t:XY)=>(q.x-p.x)*(t.y-p.y)-(q.y-p.y)*(t.x-p.x);
  if(side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0)return true;
  return Math.min(distance(a,c,d),distance(b,c,d),distance(c,a,b),distance(d,a,b))<=r;
}
// Test the entire swept segment, even when a fast pointer skipped the stroke.
export function eraseInk(b:Board,a:XY,z:XY,radius:number):Board{
  const lines=b.lines.filter(l=>l.locked||l.kind!=="pen"||
    !l.points.some((p,i)=>i>0&&touches(a,z,l.points[i-1],p,radius)));
  return lines.length===b.lines.length?b:pruneGroups({...b,lines});
}
