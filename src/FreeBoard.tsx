import {imeKey} from "./noteKeys";
import {useContext} from "react";
import {EditHistory} from "./useNoteSession";
import { memo, useLayoutEffect, useRef, useState, type PointerEvent as PE, type RefObject } from "react";
import { ArrowUpRight, BookOpen, ChevronsDownUp, ChevronsUpDown, Check, Expand, Focus, GripHorizontal, Hand, ImagePlus, Maximize2, Minus, MousePointer2, PenLine, Plus, Redo2, Shrink, StickyNote, Trash2, Undo2 } from "lucide-react";
import { AlignHorizontalJustifyCenter, AlignHorizontalJustifyEnd, AlignHorizontalJustifyStart,
  AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, Copy, Eraser,
  Group, Lock, LockOpen, Map as MapIcon, RotateCcw, SquareDashedMousePointer, Ungroup } from "lucide-react";
import { anchor, clamp, colors, emptyBoard, frameAll, limits, origin, paragraphFor, resolveAnchor, world, zoomHere,
  type Board, type Box, type Camera, type Card, type Line, type Paragraph, type Tone, type XY } from "./noteBoard";
import { alignment, alignItems, bounds, boxFrom, duplicateItems, eraseInk, itemBox, items, marquee, members,
  moveItems, pick, removeItems, setGroup, setLock, tintItems, unitCount, type Selection } from "./boardActions";
import { BoardMiniMap, useLocalView, useParagraphs } from "./BoardNavigation";
import { cleanPaste } from "./replaceRun";
import { QuestionText } from "./LiveText";
import { StudyContent } from "./StudyContent";
import { NoteFlow } from "./NoteFlow";
import { localImage } from "./NoteImage";
import type { StudyPage } from "./studyPages";
import type { Assets } from "./richBlocks";
import type { Layout } from "./noteLayout";
import "./freeBoard.css";

type Props = {
  board?: Board;
  cacheId?:string;
  change: (next: Board | undefined) => void;
  camera: RefObject<Camera | undefined>;
  sourceTop: RefObject<number>;
  title: string;
  rename: (name:string) => void;
  text: string;
  pages: StudyPage[];
  layout?: Layout;
  assets: Assets;
  hidden: number[];
  open: (i:number)=>void;
  busy: (flag:boolean)=>void;
  find: string;
};
type Tool = "select" | "hand" | "note" | "arrow" | "pen" | "marquee" | "eraser";
type Gesture = {
  pointer:number; start:XY; camera:Camera; base:Board; action:"move"|"resize"|"pan"|"line"|"box"|"erase";
  id:string; line?:Line; box?:Box; ids?:Selection; last?:XY; erased?:Board; blank?:boolean;
};
const tones = { jade:"松绿", blue:"海蓝", amber:"琥珀", rose:"蔷薇" };
const toolList = [
  ["select","选择", MousePointer2], ["marquee","框选", SquareDashedMousePointer], ["hand","漫游",Hand],
  ["note","便签",StickyNote], ["arrow","箭头",ArrowUpRight], ["pen","画笔",PenLine], ["eraser","橡皮",Eraser],
] as const;
const alignIcons=[AlignHorizontalJustifyStart,AlignHorizontalJustifyCenter,AlignHorizontalJustifyEnd,
  AlignVerticalJustifyStart,AlignVerticalJustifyCenter,AlignVerticalJustifyEnd];
const alignNames=["左对齐","水平居中","右对齐","顶部对齐","垂直居中","底部对齐"];
const locate=(p:XY)=>({left:p.x,top:p.y});
const rectStyle=(r:Box)=>({...locate(r),width:r.w,height:r.h});
const uid=()=>crypto.randomUUID();
const simplify=(s:string)=>s.trim().replace(/\s+/g," ").toLowerCase();

export const BoardContent=memo(function BoardContent({text,layout,pages,assets,hidden=[]}:Pick<Props,"text"|"layout"|"pages"|"assets"> & {hidden?:number[]}) {
  return <>
    {text && <NoteFlow part={-1} text={text} layout={layout} assets={assets}/>}
    {pages.map((p,i)=><section key={i}>
      {!p.answer.replace(/^#+\s*/,"").startsWith(p.question) && <strong className="fb-question"><QuestionText index={i} value={p.question}/></strong>}
      {p.picture && !p.excerpt?.imageAfter && !hidden.includes(i) && <img src={p.picture} alt="原题"/>}
      <NoteFlow part={i} text={p.answer} layout={p.layout} assets={assets}/>
      {p.picture && p.excerpt?.imageAfter && !hidden.includes(i) && <img src={p.picture} alt="摘录"/>}
      {p.excerpt?.comment && <blockquote>{p.excerpt.comment}</blockquote>}
    </section>)}
  </>;
});

// Preserve the running demo DOM and the compact reading position across toggles.
const Source=memo(function Source({expanded,sourceTop,track,...content}:Pick<Props,"text"|"layout"|"pages"|"assets"|"hidden"|"sourceTop"> & {expanded:boolean;track:(v:number)=>void}) {
  const reader=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{reader.current!.scrollTop=expanded?0:sourceTop.current},[expanded]);
  return <div ref={reader} className="fb-source nb-markdown" onScroll={e=>{
    if(!expanded){sourceTop.current=e.currentTarget.scrollTop;track(sourceTop.current)}
  }}><BoardContent {...content}/></div>;
});

export const CardText=memo(function CardText({text}:{text:string}) {
  // A sticky note never opts a pasted program into execution.
  if(!text)return <small>点击写字</small>;
  if(/zhishi|!\[|\x60{3}|~{3}/i.test(text) || !/\$|\*\*|^\s*(?:[-*+] |\d+[.] |#{1,6} )/m.test(text))return <>{text}</>;
  return <div className="fb-rich"><StudyContent text={text}/></div>;
});

function Ink({line,b,active,paragraphs}:{line:Line;b:Board;active:boolean;paragraphs:Paragraph[]}) {
  let path="", head;
  if(line.kind==="pen"){
    path="M"+line.points.map(p=>p.x+" "+p.y).join(" L");
  }else{
    const a=resolveAnchor(line.from,b,paragraphs), z=resolveAnchor(line.to,b,paragraphs);
    const ang=Math.atan2(z.y-a.y,z.x-a.x)*180/Math.PI;
    path="M"+a.x+" "+a.y+" L"+z.x+" "+z.y;
    head=<g transform={"translate("+z.x+" "+z.y+") rotate("+ang+")"}>
      <path d="M1 0 L-14 -7 L-10 0 L-14 7Z" fill="currentColor"/>
    </g>;
  }
  return <g data-line={line.id} data-selected={active} data-locked={!!line.locked} data-tone={line.color} className="fb-ink">
    {active&&<path d={path} fill="none" stroke="currentColor" opacity=".2" strokeWidth="12"/>}
    <path d={path} fill="none" stroke="currentColor" strokeWidth={line.kind==="pen"?3:2.6} strokeLinecap="round" strokeLinejoin="round"/>
    {head}
    <path className="fb-hit" d={path} fill="none" stroke="transparent" strokeWidth="16"/>
  </g>
}

export function FreeBoard(props:Props){
  const {board,camera,text,pages,title,find}=props;
  const [blank]=useState(emptyBoard);
  const source=!!text.trim()||pages.length>0;
  const [scroll,track]=useState(props.sourceTop.current);
  const current={...(board??blank),scroll};
  const [draft,preview]=useState<Board>();
  const raw=draft??current, expanded=!!raw.expanded;
  const original=useRef<HTMLElement>(null);
  const [height,measure]=useState(raw.source.h);
  // Persist the compact box only. Expanded size depends on local fonts, images and width.
  const b=expanded?{...raw,source:{...raw.source,h:height},scroll:0}:raw;
  useLayoutEffect(()=>{
    const el=original.current;
    if(!expanded||!el)return;
    const sync=()=>measure(el.offsetHeight);
    const observer=new ResizeObserver(sync);
    sync();observer.observe(el);return ()=>observer.disconnect();
  },[expanded,source]);
  const stage=useRef<HTMLDivElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const gesture=useRef<Gesture | undefined>(undefined);
  const unified=useContext(EditHistory);
  const past=useRef<(Board|undefined)[]>([]);
  const future=useRef<(Board|undefined)[]>([]);
  const [tool,setTool]=useState<Tool>("select");
  const [tone,setTone]=useState<Tone>("jade");
  const [selection,setSelection]=useState<Selection>(new Set());
  const [rubberBand,band]=useState<Box>();
  const [eraser,hover]=useState<XY>();
  const [pin,place]=useState<XY>();
  const quick=useRef<HTMLTextAreaElement>(null);
  const composing=useRef(false);
  const [mini,map]=useState(false);
  const [backTo,remember]=useState<Camera>();
  const clip=useRef<{board:Board;ids:Selection;times:number;paragraphs:Paragraph[]}|undefined>(undefined);
  const [writing,write]=useState("");
  const [full,expand]=useState(false);
  const [error,report]=useState("");
  const [view,move]=useState<Camera>(camera.current??b.view??origin);
  const [ready,show]=useState(false);
  const changedText=useRef("");
  const latest=useRef(props);latest.current=props;
  const selected=members(b,selection);
  const originalSelected=source&&selection.has("source");
  const ids=new Set(originalSelected?["source"]:selected.map(i=>i.id));
  const locked=originalSelected?!!b.sourceLocked:selected.some(i=>i.locked);
  const grouped=selected.some(i=>i.group);
  const oneGroup=!!selected[0]?.group&&selected.every(i=>i.group===selected[0].group);
  const canAlign=unitCount(selected)>=2;
  const active=selected[0];
  const paragraphs=useParagraphs(original,source&&(tool==="arrow"||b.lines.some(l=>l.kind==="arrow"&&(l.from.paragraph||l.to.paragraph))));
  useLocalView(ready?props.cacheId:undefined,view,scroll);
  function select(id:string){setSelection(new Set(id?[id]:[]))}
  function look(v:Camera){camera.current=v;move(v)}
  function jump(v:Camera,initial=true){if(initial)remember(view);look(v)}
  function overview(){
    const el=stage.current!;
    look(frameAll(b,source,el.clientWidth,el.clientHeight,paragraphs));
  }
  function focusSource(){
    const r=b.source;
    if(expanded){readFrom(r);return}
    look(frameAll({source:r,cards:[],lines:[]},true,stage.current!.clientWidth,stage.current!.clientHeight));
  }
  function readFrom(r:Box,offset=0){
    const el=stage.current!, zoom=clamp((el.clientWidth-56)/r.w,.1,1);
    look({x:r.x+r.w/2,y:r.y+offset+(el.clientHeight/2-24)/zoom,zoom});
  }
  function toggleSource(){
    if(expanded){
      const host=stage.current!;
      const top=view.y-(host.clientHeight/2-24)/view.zoom-b.source.y;
      const offset=clamp(top,0,Math.max(0,height-current.source.h));
      props.sourceTop.current=offset;track(offset);
      look(frameAll({source:current.source,cards:[],lines:[]},true,host.clientWidth,host.clientHeight));
    }else readFrom(current.source,scroll);
    record({...current,expanded:!expanded});choose("select");
  }
  useLayoutEffect(()=>{
    const needle=simplify(find.replace(/(^|\s)[#＃]\S+/gu," "));
    const hit=needle && b.cards.find(c=>simplify(c.text).includes(needle));
    if(!camera.current && hit){
      setSelection(pick(b,new Set(),hit.id,false));look({x:hit.x+hit.w/2,y:hit.y+hit.h/2,zoom:1});
    } else if(!camera.current) {if(b.view)look(b.view);else if(expanded)readFrom(b.source);else overview()}
    show(true);
    const el=stage.current!;
    function wheel(e:WheelEvent){
      if(gesture.current)return;
      const target=e.target as Element;
      const reader=target.closest(".fb-source,.fb-copy,textarea");
      if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&target.closest(".fb-original[data-expanded=true]")){
        e.preventDefault();
        const v=camera.current??origin, unit=e.deltaMode===1?18:e.deltaMode===2?el.clientHeight:1;
        look({...v,y:v.y+e.deltaY*unit/v.zoom,x:v.x+e.deltaX*unit/v.zoom});
        return;
      }
      if(!e.ctrlKey&&!e.metaKey&&reader&&reader.scrollHeight>reader.clientHeight&&el.dataset.tool==="select")return;
      e.preventDefault();
      const rect=el.getBoundingClientRect();
      const off={x:e.clientX-rect.left-rect.width/2,y:e.clientY-rect.top-rect.height/2};
      const v=camera.current??origin;
      if(e.shiftKey)look({...v,x:v.x+e.deltaY/v.zoom});
      else look(zoomHere(v,off,v.zoom*Math.exp(-clamp(e.deltaY,-160,160)*.0016)));
    }
    el.addEventListener("wheel",wheel,{passive:false});
    const clearClip=()=>{clip.current=undefined};
    window.addEventListener("blur",clearClip);
    window.addEventListener("copy",clearClip);
    window.addEventListener("cut",clearClip);
    // Shrinking the workspace should not hide the card being edited.
    let w=el.clientWidth,h=el.clientHeight;
    const resize=new ResizeObserver(()=>{
      const shrunk=el.clientWidth<w||el.clientHeight<h;
      w=el.clientWidth;h=el.clientHeight;
      if(!shrunk||gesture.current||!w||!h)return;
      const cards=el.querySelectorAll<HTMLElement>(".fb-sticky[data-selected=true]");
      const card=el.querySelector(".fb-sticky textarea")?.closest<HTMLElement>(".fb-sticky")??
        (cards.length===1?cards[0]:null);
      if(!card)return;
      const rect=card.getBoundingClientRect(), frame=el.getBoundingClientRect();
      const dx=rect.left<frame.left+16?rect.left-frame.left-16:Math.max(0,Math.min(rect.left-frame.left-16,rect.right-frame.right+16));
      const dy=rect.top<frame.top+16?rect.top-frame.top-16:Math.max(0,Math.min(rect.top-frame.top-16,rect.bottom-frame.bottom+70));
      const v=camera.current??origin;
      if(dx||dy)look({...v,x:v.x+dx/v.zoom,y:v.y+dy/v.zoom});
    });
    resize.observe(el);
    return ()=>{
      el.removeEventListener("wheel",wheel);
      window.removeEventListener("blur",clearClip);
      window.removeEventListener("copy",clearClip);
      window.removeEventListener("cut",clearClip);
      resize.disconnect();
    };
  },[]);
  function leave(){write("");changedText.current=""}
  function cancel(){
    gesture.current=undefined;preview(undefined);band(undefined);hover(undefined);place(undefined);
  }
  function choose(t:Tool){cancel();setTool(t);leave();report("");select("");stage.current?.focus({preventScroll:true})}
  useLayoutEffect(()=>{
    if(!unified?.epoch)return;
    cancel();select("");setTool("select");report("");
    if(writing&&!board?.cards.some(c=>c.id===writing&&!c.locked))leave();
  },[unified?.epoch]);
  useLayoutEffect(()=>{if(pin){composing.current=false;quick.current?.focus({preventScroll:true})}},[pin]);
  function record(next:Board,typing=""){
    if(!unified&&(!typing||typing!==changedText.current)){
      past.current=[...past.current.slice(-49),latest.current.board];
      future.current=[];
    }
    changedText.current=typing;
    latest.current.change(next);
  }
  function history(back:boolean){
    if(unified){if(!gesture.current)unified.step(!back);return}
    const a=back?past:future, z=back?future:past;
    if(!a.current.length||gesture.current)return;
    const restored=a.current.pop();
    z.current.push(board);props.change(restored);
    if(source&&!!restored?.expanded!==expanded){
      const host=stage.current!, r=restored?.source??blank.source;
      if(restored?.expanded)readFrom(r,scroll);
      else look(frameAll({source:r,cards:[],lines:[]},true,host.clientWidth,host.clientHeight));
    }
    choose("select");
  }
  function remove(){
    if(!active||locked)return;
    const next=removeItems(current,ids);
    if(next===current){report("相连箭头已锁定，请先解锁");return}
    record(next);choose("select");
  }
  function tint(color:Tone){
    setTone(color);
    if(active&&!locked)record(tintItems(current,ids,color));
  }
  function commit(next:Board){
    if(next!==current)record(next);
    report("");leave();stage.current?.focus({preventScroll:true});
  }
  function toggleLock(){
    if(ids.size)commit(setLock(current,ids,!locked));
  }
  function group(join:boolean){
    if(!locked&&active)commit(setGroup(current,ids,join));
  }
  function duplicate(stored=false){
    const data=stored?clip.current:{board:b,ids,times:0,paragraphs};
    if(!data?.ids.size||data.ids.has("source"))return;
    const d=28*(data.times+1)/view.zoom;
    let delta={x:d,y:d};
    if(stored&&pin){
      const box=bounds(members(data.board,data.ids).map(i=>itemBox(i,data.board,data.paragraphs)));
      delta={x:pin.x-box.x,y:pin.y-box.y};
    }
    const result=duplicateItems(current,data.board,data.ids,delta,data.paragraphs);
    if(!result){report("复制后将超出画布数量上限");return}
    data.times++;
    place(undefined);commit(result.board);setSelection(result.ids);
  }
  function add(p:XY,image?:string,initial=""){
    place(undefined);report("");
    const base=latest.current.board??blank;
    if(base.cards.length>=limits.cards){report("本画布已达便签数量上限");return}
    if(initial.length>limits.text){report("文字超过 24000 字符，请分段粘贴");return}
    const card:Card={id:uid(),x:p.x,y:p.y,w:image?340:256,h:image?250:164,text:initial.slice(0,limits.text),color:tone,...(image?{image}:{})};
    const v=camera.current??origin, host=stage.current!;
    // Bring an edge insertion into view without scrolling the stage itself.
    const right=(card.x+card.w-v.x)*v.zoom-host.clientWidth/2+24;
    const bottom=(card.y+card.h-v.y)*v.zoom-host.clientHeight/2+70;
    if(right>0||bottom>0)look({...v,x:v.x+Math.max(right,0)/v.zoom,y:v.y+Math.max(bottom,0)/v.zoom});
    record({...base,cards:[...base.cards,card]});
    setTool("select");select(card.id);
    if(!image){write(card.id);changedText.current=card.id}
  }
  async function photo(f:File,p?:XY){
    props.busy(true);
    try{
      const data=await localImage(f);
      if(!stage.current)return;
      const v=camera.current??origin;
      add(p??{x:v.x-170,y:v.y-125},data);
    }catch(e){report(e instanceof Error?e.message:"图片无法读取")}
    finally{props.busy(false)}
  }
  function offset(e:{clientX:number;clientY:number}){
    const r=stage.current!.getBoundingClientRect();
    return {x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2};
  }
  function begin(e:PE<HTMLDivElement>){
    if(gesture.current||e.button>1)return;
    place(undefined);report("");
    const el=e.target as HTMLElement;
    const start=offset(e), point=world(view,start);
    const base={pointer:e.pointerId,start,camera:view,base:current,id:""};
    let g:Gesture;
    if(tool==="hand"||e.button===1||e.altKey){
      g={...base,action:"pan"};
    }else if(tool==="marquee"){
      g={...base,action:"box",ids:e.shiftKey||e.ctrlKey||e.metaKey?ids:new Set()};
    }else if(tool==="eraser"){
      g={...base,action:"erase",last:point,erased:eraseInk(current,point,point,10/view.zoom)};
      preview(g.erased);
    }else if(tool==="note"){
      e.preventDefault();leave();add(point);return;
    }else if(tool==="arrow"||tool==="pen"){
      if(b.lines.length>=limits.lines){report("本画布已达笔迹上限");return}
      const key=uid();
      const line:Line=tool==="arrow"?{id:key,color:tone,kind:"arrow",from:anchor(point,b,source,paragraphs),to:point}:
        {id:key,color:tone,kind:"pen",points:[point]};
      g={...base,action:"line",id:key,line};
      select("");
    }else{
      const card=el.closest<HTMLElement>("[data-card]")?.dataset.card;
      const line=el.closest<SVGGElement>("[data-line]")?.dataset.line;
      if(card && el.closest("button,textarea,.fb-source")){
        if(el.closest(".fb-source"))leave();
        select(card);return;
      }
      const hit=line||card;
      const multiple=e.shiftKey||e.ctrlKey||e.metaKey;
      if(hit){
        const chosen=!multiple&&ids.has(hit)?ids:pick(b,ids,hit,multiple);
        setSelection(chosen);
        const pinned=chosen.has("source")?current.sourceLocked:members(current,chosen).some(i=>i.locked);
        if(multiple||pinned){
          e.preventDefault();leave();stage.current?.focus({preventScroll:true});return;
        }
        if(card&&el.closest(".fb-copy")&&chosen.size===1){write(card);return}
        const box=card==="source"?current.source:current.cards.find(c=>c.id===card);
        const resize=box&&el.closest("[data-resize]")&&chosen.size===1;
        g={...base,action:resize?"resize":"move",id:hit,box,ids:chosen};
      }else if(multiple)g={...base,action:"box",ids};
      else {select("");g={...base,action:"pan",blank:true}}
    }
    e.preventDefault();leave();
    e.currentTarget.focus({preventScroll:true});
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current=g;
  }
  function update(e:PE<HTMLDivElement>,end=false){
    const g=gesture.current;
    if(tool==="eraser")hover(offset(e));
    if(!g||g.pointer!==e.pointerId)return;
    const off=offset(e), point=world(g.camera,off);
    const dx=(off.x-g.start.x)/g.camera.zoom,dy=(off.y-g.start.y)/g.camera.zoom;
    let next:Board|undefined;
    if(g.action==="pan"){
      look({...g.camera,x:g.camera.x-dx,y:g.camera.y-dy});
      if(end&&g.blank&&Math.hypot(dx,dy)*view.zoom<=2)place(point);
    }else if(g.action==="box"){
      const rect=boxFrom(world(g.camera,g.start),point);
      band(end?undefined:rect);
      setSelection(marquee(b,rect,paragraphs,g.ids));
      if(end)setTool("select");
    }else if(g.action==="erase"){
      g.erased=eraseInk(g.erased!,g.last!,point,10/g.camera.zoom);
      g.last=point;
      if(g.erased!==g.base)next=g.erased;
    }else if(g.line){
      if(g.line.kind==="pen"){
        const pts=g.line.points, last=pts[pts.length-1];
        if(pts.length<limits.points&&Math.hypot(last.x-point.x,last.y-point.y)*view.zoom>=1.5)pts.push(point);
      }else g.line.to=anchor(point,b,source,paragraphs);
      if(g.line.kind==="pen"?g.line.points.length>=2:Math.hypot(dx,dy)*view.zoom>5)
        next={...g.base,lines:[...g.base.lines,{...g.line}]};
    }else if(g.action==="move" && Math.hypot(dx,dy)*view.zoom>2){
      next=moveItems(g.base,g.ids!,{x:dx,y:dy});
    }else if(g.box && Math.hypot(dx,dy)*view.zoom>2){
      const r=g.box;
      const patch={w:clamp(r.w+dx,g.id==="source"?320:160,2400),h:g.id==="source"&&expanded?r.h:clamp(r.h+dy,96,2400)};
      next=g.id==="source"?{...g.base,source:{...r,...patch}}:
        {...g.base,cards:[...g.base.cards.filter(c=>c.id!==g.id),{...g.base.cards.find(c=>c.id===g.id)!,...patch}]};
    }
    if(end){
      gesture.current=undefined;preview(undefined);
      if(next){record(next);if(g.line?.kind==="arrow"){select(g.id);setTool("select")}}
    }else preview(next);
  }

  const resize=<span className="fb-resize" title="拖动调整大小" data-resize="true"/>;
  const selectedTone=active?.color??tone;
  const hasSelection=ids.size>0&&!writing&&tool==="select"&&!rubberBand;
  const unlinked=active&&"kind" in active&&active.kind==="arrow"&&[active.from,active.to]
    .some(p=>p.paragraph&&!paragraphFor(p,paragraphs));
  return <section className="fb-root" data-full={full} aria-label="自由画布"
    onKeyDown={e=>{
      const node=e.target as HTMLElement;
      if(imeKey(e.nativeEvent))return;
      if(e.key==="Escape"){
        e.preventDefault();
        if(!writing&&!ids.size&&!pin&&full&&tool==="select")expand(false);
        choose("select");return;
      }
      if(gesture.current||node!==quick.current&&node.closest("input,textarea,[contenteditable]"))return;
      const k=e.key.toLowerCase();
      if((e.ctrlKey||e.metaKey)&&!e.altKey){
        if(k==="a"){
          e.preventDefault();choose("select");setSelection(new Set(items(current).map(i=>i.id)));
        }else if(k==="z"||k==="y"){
          e.preventDefault();history(k==="z"&&!e.shiftKey);
        }else if(k==="c"&&active){
          e.preventDefault();clip.current={board:b,ids,times:0,paragraphs};report("已复制，可在此画布按 Ctrl+V 粘贴");
        }else if(k==="v"&&clip.current){
          e.preventDefault();duplicate(true);
        }else if(k==="d"&&active){e.preventDefault();duplicate()}
        else if(k==="g"&&active){e.preventDefault();group(!e.shiftKey)}
        else if(k==="l"&&ids.size){e.preventDefault();toggleLock()}
        return;
      }
      if(k==="enter"&&pin){e.preventDefault();add(pin);return}
      if(k.startsWith("arrow")&&ids.size&&!locked){
        const step=(e.shiftKey?10:1)/view.zoom;
        e.preventDefault();
        commit(moveItems(current,ids,{x:k==="arrowleft"?-step:k==="arrowright"?step:0,
          y:k==="arrowup"?-step:k==="arrowdown"?step:0}));
      }
      if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();remove()}
    }}
    onPaste={e=>{
      const f=e.clipboardData.files[0];
      if(f){e.preventDefault();void photo(f,pin)}
      else if(pin&&e.target===quick.current){
        const plain=cleanPaste(e.clipboardData.getData("text/plain"));
        if(plain){e.preventDefault();add(pin,undefined,plain)}
      }
    }}>
    <div className="fb-bar">
      <input value={title} aria-label="笔记标题" className="fb-title" placeholder="填写笔记标题" maxLength={120}
        onChange={e=>props.rename(e.currentTarget.value)} />
      <div className="fb-tools" role="toolbar" aria-label="绘制工具">
        {toolList.map(([key,name,Icon])=><button key={key} type="button" aria-label={name} aria-pressed={tool===key}
          title={name} onClick={()=>choose(key)}><Icon/>{key!=="select"&&key!=="hand"&&<span>{name}</span>}</button>)}
        <button title="插入图片，也可拖入或粘贴" aria-label="插入画布图片" onClick={()=>file.current?.click()}><ImagePlus/></button>
        <input hidden type="file" ref={file} accept="image/png,image/webp,image/jpeg" onChange={e=>{
          const f=e.target.files?.[0];if(f)void photo(f);e.target.value="";
        }}/>
        <i/>
        {colors.map(color=><button className="fb-swatch" key={color} disabled={locked&&!!active} data-tone={color} title={tones[color]} aria-label={tones[color]}
          aria-pressed={selectedTone===color} onClick={()=>tint(color)}><span>{selectedTone===color&&<Check/>}</span></button>)}
        <i/>
        <button aria-label="撤销画布操作" title="撤销 Ctrl+Z" disabled={unified?!unified.canUndo:!past.current.length} onClick={()=>history(true)}><Undo2/></button>
        <button aria-label="重做画布操作" title="重做 Ctrl+Y" disabled={unified?!unified.canRedo:!future.current.length} onClick={()=>history(false)}><Redo2/></button>
        <button aria-label="删除选中对象" title="删除选中对象及相连箭头" disabled={!active||locked} onClick={remove}><Trash2/></button>
      </div>
      <button className="fb-wide" title={full?"退出专注画布":"展开画布"} aria-label={full?"退出专注画布":"展开画布"} onClick={()=>expand(!full)}>{full?<Shrink/>:<Expand/>}</button>
    </div>
    <div className="fb-stage" ref={stage} tabIndex={0} data-tool={tool} aria-label="画布工作区"
      style={{backgroundPosition:"calc(50% - "+(view.x*view.zoom)+"px) calc(50% - "+(view.y*view.zoom)+"px)",
        backgroundSize:Math.max(10,22*view.zoom)+"px "+Math.max(10,22*view.zoom)+"px"}}
      onPointerDownCapture={begin} onPointerMove={e=>update(e)} onPointerUp={e=>update(e,true)}
      onPointerLeave={()=>hover(undefined)}
      onLostPointerCapture={e=>{if(gesture.current?.pointer===e.pointerId)cancel()}}
      onPointerCancel={e=>{if(gesture.current?.pointer===e.pointerId)cancel()}}
      onDoubleClick={e=>{
        if(tool!=="select"||e.altKey||e.shiftKey||e.ctrlKey||e.metaKey)return;
        const hit=document.elementFromPoint(e.clientX,e.clientY);
        const card=hit?.closest<HTMLElement>("[data-card]")?.dataset.card;
        if(card&&card!=="source"&&!hit?.closest("button,textarea")&&b.cards.some(c=>c.id===card&&!c.image&&!c.locked)){
          setSelection(pick(b,ids,card,false));write(card);
        }else if(!card&&!hit?.closest("[data-line]"))add(world(view,offset(e)));
      }}
      onDragOver={e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault()}}
      onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f)void photo(f,world(view,offset(e)))}}>
      <div className="fb-world" style={{visibility:ready?"visible":"hidden",transform:"scale("+view.zoom+") translate("+(-view.x)+"px,"+(-view.y)+"px)"}}>
        {source&&<article ref={original} data-expanded={expanded} className="fb-card fb-original" data-card="source" data-selected={originalSelected} data-locked={!!b.sourceLocked} style={rectStyle(b.source)}>
          <div className="fb-handle" title="拖动原文卡"><GripHorizontal/><span>{pages[0]?.excerpt?.source||"笔记原文"}</span>
            {b.sourceLocked&&<Lock aria-label="位置已锁定"/>}
            <b>{title||"未命名"}</b>
            <button className="fb-read" aria-expanded={expanded} onClick={toggleSource} title={expanded?"恢复小卡片":"按内容自动延长，滚轮阅读全文"}>
              {expanded?<ChevronsDownUp/>:<ChevronsUpDown/>}{expanded?"收起":"展开全文"}
            </button>
            <button onClick={()=>props.open(-1)} title="在文档中查看或编辑原文"><BookOpen/>原文</button>
          </div>
          <Source expanded={expanded} text={text} pages={pages} layout={props.layout} assets={props.assets} hidden={props.hidden} sourceTop={props.sourceTop} track={track}/>
          {!b.sourceLocked&&(expanded?<span className="fb-side" title="左右拖动调整原文宽度" data-resize="true"/>:resize)}
        </article>}
        {b.cards.map(c=><article key={c.id} className="fb-card fb-sticky" data-card={c.id} data-selected={ids.has(c.id)} data-locked={!!c.locked}
          data-tone={c.color} style={rectStyle(c)}>
          <div className="fb-handle" title="拖动便签"><GripHorizontal/>
            <span>{c.image?"图片":"便签"}</span>
            {c.group&&<Group aria-label="已组合"/>}
            {c.locked&&<Lock aria-label="已锁定"/>}
            {!c.image&&!c.locked&&<button aria-label={writing===c.id?"完成便签":"编辑便签"} onClick={()=>{
              if(writing===c.id){leave();stage.current?.focus({preventScroll:true})}
              else{setSelection(pick(b,ids,c.id,false));write(c.id)}
            }}>{writing===c.id?<Check/>:<PenLine/>}</button>}
          </div>
          {c.image?<img src={c.image} draggable={false} alt="画布图片"/>:
            writing===c.id&&!c.locked?<textarea autoFocus aria-label="编辑画布文字" placeholder="写下想法，支持列表、加粗和 $公式$" maxLength={limits.text} value={c.text}
              onFocus={e=>{const n=e.currentTarget.value.length;e.currentTarget.setSelectionRange(n,n)}}
              onChange={e=>record({...current,cards:current.cards.map(item=>item.id===c.id?{...item,text:e.target.value}:item)},c.id)}/>:
            <div className="fb-copy"><CardText text={c.text}/></div>}
          {!c.locked&&(!ids.has(c.id)||ids.size===1)&&resize}
        </article>)}
        <svg className="fb-wires" width="1" height="1" aria-label="连线与笔迹">
          {b.lines.map(l=><Ink key={l.id} b={b} line={l} active={ids.has(l.id)} paragraphs={paragraphs}/>)}
        </svg>
        {rubberBand&&<div className="fb-box" style={rectStyle(rubberBand)}/>}
        {pin&&<textarea className="fb-quick" aria-label="在这里快速输入" ref={quick} rows={1}
          placeholder="直接输入…" style={locate(pin)} maxLength={limits.text}
          onBlur={()=>place(undefined)}
          onCompositionStart={()=>{composing.current=true}}
          onCompositionEnd={e=>{
            composing.current=false;
            if(e.currentTarget.value)add(pin,undefined,e.currentTarget.value);
          }}
          onChange={e=>{if(!composing.current&&e.target.value)add(pin,undefined,e.target.value)}}/>}
      </div>
      {tool==="eraser"&&eraser&&<div className="fb-rubber" style={{left:"calc(50% + "+eraser.x+"px)",top:"calc(50% + "+eraser.y+"px)"}}/>}
      {!pin&&!source&&!b.cards.length&&!b.lines.length&&<div className="fb-empty"><StickyNote/>
        <strong>从任意位置开始</strong><span>点击空白处直接输入，或拖入一张图片</span></div>}
    </div>
    {hasSelection&&<div className="fb-actions" role="toolbar" aria-label="画布选区">
      <span>{originalSelected?"原文卡":oneGroup?"组合 · "+ids.size:"已选 "+ids.size}</span>
      {active&&<>
        {canAlign&&!locked&&<>
          {alignment.map((axis,i)=>{
            const Icon=alignIcons[i];
            return <button key={axis} aria-label={alignNames[i]} title={alignNames[i]}
              onClick={()=>commit(alignItems(current,ids,axis))}><Icon/></button>;
          })}
          <i/>
        </>}
        {ids.size>1&&!locked&&!oneGroup&&<button title="组合 Ctrl+G" aria-label="组合" onClick={()=>group(true)}><Group/></button>}
        {grouped&&!locked&&<button title="取消组合 Ctrl+Shift+G" aria-label="取消组合" onClick={()=>group(false)}><Ungroup/></button>}
        <button title="复制一份 Ctrl+D" aria-label="复制一份" onClick={()=>duplicate()}><Copy/></button>
      </>}
      <button title={(locked?"解锁":"锁定")+" Ctrl+L"} aria-label={locked?"解锁":"锁定"} onClick={toggleLock}>
        {locked?<Lock/>:<LockOpen/>}{locked?"解锁":"锁定"}
      </button>
    </div>}
    {(!hasSelection||error||unlinked)&&<div className="fb-guide" data-alert={!!error||!!unlinked} aria-live="polite">
      {error || (unlinked?"未找到原段落，箭头暂按旧位置显示":tool==="marquee"?"拖出选框 · 按 Shift 追加":
        tool==="eraser"?"擦除整笔 · 保留箭头和锁定笔迹":tool==="arrow"?"拖向原文段落或卡片，箭头自动跟随":
        tool==="pen"?"按住绘制 · Esc 切换到选择":tool==="note"?"点击空白处放置便签":tool==="hand"?"按住拖动画布":
        writing?"点击空白处完成输入":expanded?"滚轮阅读 · Ctrl + 滚轮缩放":"点击写字 · Shift 框选 · 拖动平移")}
    </div>}
    {mini&&<BoardMiniMap b={b} source={source} view={view} selected={ids} paragraphs={paragraphs} stage={stage} jump={jump}/>}
    <div className="fb-view">
      {backTo&&<button title="返回上次位置" aria-label="返回上次位置" onClick={()=>{look(backTo);remember(undefined)}}><RotateCcw/></button>}
      <button title="小地图" aria-label="小地图" aria-pressed={mini} onClick={()=>map(!mini)}><MapIcon/></button>
      {source&&expanded&&<button title="收起原文" aria-label="收起原文" onClick={toggleSource}><ChevronsDownUp/></button>}
      {source&&<button aria-label="定位原文" title="定位原文" onClick={()=>{remember(view);focusSource()}}><Focus/></button>}
      <button aria-label="显示全部" title="显示全部" onClick={()=>{remember(view);overview()}}><Maximize2/></button>
      <i/>
      <button aria-label="缩小画布" onClick={()=>look({...view,zoom:clamp(view.zoom/1.2,.1,3)})}><Minus/></button>
      <button className="fb-percent" aria-label="恢复百分之百" title="恢复到 100%" onClick={()=>look({...view,zoom:1})}>{Math.round(view.zoom*100)}%</button>
      <button aria-label="放大画布" onClick={()=>look({...view,zoom:clamp(view.zoom*1.2,.1,3)})}><Plus/></button>
    </div>
  </section>
}
