// World coordinates are in CSS pixels at 100%. A camera stores the world point
// at the centre, so a window resize doesn't shift the reading position.
export type XY = { x: number; y: number };
export type Camera = XY & { zoom: number };
export type Box = XY & { w: number; h: number };
export type Tone = "jade" | "blue" | "amber" | "rose";
type Item = { id:string; color:Tone; group?:string; locked?:boolean };
export type Card = Box & Item & { text: string; image?: string };
type ParagraphKey = { page:number; key:string; at:number; count:number };
export type Paragraph = Box & ParagraphKey;
export type Anchor = XY & { target?: string; contentY?: number; paragraph?: ParagraphKey & XY };
export type Line = Item & (
  | { kind: "arrow"; from: Anchor; to: Anchor }
  | { kind: "pen"; points: XY[] });
export type Board = { source: Box; cards: Card[]; lines: Line[]; view?: Camera; scroll?: number; expanded?: boolean; sourceLocked?:boolean };
export const colors: Tone[] = ["jade","blue","amber","rose"];
export const origin: Camera = { x: 0, y: 0, zoom: 1 };
export const limits = { cards: 360, lines: 1200, points: 3000, text: 24000 };
export const clamp = (x:number, low:number, high:number) => Math.max(low, Math.min(high,x));
export const emptyBoard = (): Board => ({
  source: { x:-360, y:-246, w:720, h:492 }, cards:[], lines:[],
});
export function hasWriting(b?:Board) {
  return !!(b && (b.cards.some(c => c.text.trim() || c.image) || b.lines.length));
}
export function contentPreview(b?:Board) {
  return b?.cards.find(c=>c.text.trim())?.text || (b?.cards.length ? "画布图片" : b?.lines.length ? "画布手绘" : "");
}
export function world(view:Camera, offset:XY) {
  return {x:view.x+offset.x/view.zoom, y:view.y+offset.y/view.zoom};
}
export function zoomHere(view:Camera, offset:XY, target:number, minimum=.1):Camera {
  const p=world(view,offset), zoom=clamp(target,minimum,3);
  return {x:p.x-offset.x/zoom, y:p.y-offset.y/zoom, zoom};
}
export function anchor(point:XY, b:Board, source:boolean, paragraphs:Paragraph[]=[]):Anchor {
  for(let i=b.cards.length-1;i>=(source ? -1:0);i--){
    const r=i<0 ? b.source : b.cards[i];
    const x=(point.x-r.x)/r.w, y=(point.y-r.y)/r.h;
    if(x<0||x>1||y<0||y>1)continue;
    if(i>=0)return {target:b.cards[i].id,x,y};
    const p:Anchor={target:"source",x,y};
    if(point.y-r.y>=40){
      const left=point.x-r.x,top=point.y-r.y+(b.scroll??0);
      p.contentY=top;
      const block=paragraphs.find(q=>left>=q.x && left<=q.x+q.w && top>=q.y && top<=q.y+q.h);
      if(block){
        const {page,key,at,count}=block;
        p.paragraph={page,key,at,count,x:(left-block.x)/block.w,y:(top-block.y)/block.h};
      }
    }
    return p;
  }
  return point;
}
export function paragraphFor(p:Anchor,paragraphs:Paragraph[]){
  const ref=p.paragraph;
  if(!ref)return;
  const matches=paragraphs.filter(q=>q.page===ref.page&&q.key===ref.key);
  if(matches.length===1)return matches[0];
  return matches.find(q=>q.at===ref.at&&q.count===ref.count);
}
export function resolveAnchor(p:Anchor,b:Board,paragraphs:Paragraph[]=[]):XY {
  const r=p.target==="source" ? b.source : b.cards.find(c=>c.id===p.target);
  if(!r)return {x:p.x,y:p.y};
  const q=paragraphFor(p,paragraphs);
  if(q && p.paragraph && p.target==="source"){
    return {x:r.x+clamp(q.x+q.w*p.paragraph.x,2,r.w-2),
      y:r.y+clamp(q.y+q.h*p.paragraph.y-(b.scroll??0),40,r.h-2)};
  }
  const dy=p.target==="source"&&p.contentY!==undefined ? clamp(p.contentY-(b.scroll??0),40,r.h-2) : r.h*p.y;
  return {x:r.x+r.w*p.x,y:r.y+dy};
}
export function erase(b:Board,id:string):Board {
  if(id==="source")return b;
  return {...b,cards:b.cards.filter(c=>c.id!==id),lines:b.lines.filter(l=>l.id!==id &&
    (l.kind!=="arrow" || (l.from.target!==id && l.to.target!==id)))};
}
export function frameAll(b:Board, source:boolean, w:number,h:number,paragraphs:Paragraph[]=[]):Camera {
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  function add(p:XY){
    left=Math.min(left,p.x);right=Math.max(right,p.x);
    top=Math.min(top,p.y);bottom=Math.max(bottom,p.y);
  }
  for(const r of source?[b.source,...b.cards]:b.cards){
    add(r);add({x:r.x+r.w,y:r.y+r.h});
  }
  for(const l of b.lines){
    if(l.kind==="pen")l.points.forEach(add);
    else {add(resolveAnchor(l.from,b,paragraphs));add(resolveAnchor(l.to,b,paragraphs))}
  }
  if(!Number.isFinite(left))return origin;
  return {x:(left+right)/2,y:(top+bottom)/2,zoom:clamp(Math.min(
    (w-96)/Math.max(1,right-left),(h-144)/Math.max(1,bottom-top)),0.1,1)};
}

// Rebuild plain values on import. Never spread arbitrary file fields into UI.
export function readBoard(value:unknown, validateImage:(s:string)=>void):Board {
  function ok(v:unknown):asserts v { if(!v)throw Error("画布内容不完整或格式无效。") }
  function obj(v:unknown):Record<string,unknown> {
    ok(v && typeof v==="object" && !Array.isArray(v));return v as Record<string,unknown>;
  }
  function num(v:unknown,min=-1e8,max=1e8){
    ok(typeof v==="number" && Number.isFinite(v) && v>=min && v<=max);return v;
  }
  function xy(v:unknown){const p=obj(v);return {x:num(p.x),y:num(p.y)}}
  function box(v:unknown){const r=obj(v);return {...xy(r),w:num(r.w,160,2400),h:num(r.h,96,2400)}}
  const ids=new Set(["source"]);
  function common(c:Record<string,unknown>){
    const id=c.id;
    ok(typeof id==="string" && /^[\w-]{1,72}$/.test(id) && !ids.has(id));
    ids.add(id);
    ok(colors.includes(c.color as Tone));
    const item:Item={id,color:c.color as Tone};
    if(c.group!==undefined){ok(typeof c.group==="string"&&/^[\w-]{1,72}$/.test(c.group));item.group=c.group}
    if(c.locked!==undefined){ok(typeof c.locked==="boolean");item.locked=c.locked}
    return item;
  }
  const v=obj(value);
  ok(Array.isArray(v.cards)&&v.cards.length<=limits.cards && Array.isArray(v.lines)&&v.lines.length<=limits.lines);
  const cards:Card[]=v.cards.map(value=>{
    const c=obj(value);
    ok(typeof c.text==="string"&&c.text.length<=limits.text);
    const card:Card={...box(c),...common(c),text:c.text};
    if(c.image!==undefined){ok(typeof c.image==="string");validateImage(c.image);card.image=c.image}
    return card;
  });
  const targets=new Set(ids);
  function endpoint(v:unknown):Anchor{
    const p=obj(v);
    if(p.target===undefined){ok(p.paragraph===undefined);return xy(p)}
    ok(typeof p.target==="string"&&targets.has(p.target));
    const result:Anchor={target:p.target,x:num(p.x,0,1),y:num(p.y,0,1),
      ...(p.target==="source"&&p.contentY!==undefined?{contentY:num(p.contentY,0)}:{})};
    if(p.paragraph!==undefined){
      const q=obj(p.paragraph);
      ok(result.contentY!==undefined&&typeof q.key==="string"&&/^[\w-]{1,72}$/.test(q.key));
      const page=num(q.page,-1,2047),count=num(q.count,1,2000000),at=num(q.at,0,count-1);
      ok([page,count,at].every(Number.isInteger));
      result.paragraph={page,count,at,key:q.key,x:num(q.x,0,1),y:num(q.y,0,1)};
    }
    return result;
  }
  const lines:Line[]=v.lines.map(value=>{
    const l=obj(value), base=common(l);
    if(l.kind==="arrow")return {...base,kind:"arrow",from:endpoint(l.from),to:endpoint(l.to)};
    ok(l.kind==="pen" && Array.isArray(l.points)&&l.points.length>=2&&l.points.length<=limits.points);
    return {...base,kind:"pen",points:l.points.map(xy)};
  });
  const b:Board={source:box(v.source),cards,lines};
  if(v.sourceLocked!==undefined){ok(typeof v.sourceLocked==="boolean");b.sourceLocked=v.sourceLocked}
  if(v.expanded===true)b.expanded=true;
  if(v.scroll!==undefined)b.scroll=num(v.scroll,0);
  if(v.view!==undefined)b.view={...xy(v.view),zoom:num(obj(v.view).zoom,0.1,3)};
  return b;
}
