import {useContext} from "react";
import {EditHistory} from "./useNoteSession";
import { memo, useLayoutEffect, useRef, useState, type PointerEvent as PE, type RefObject } from "react";
import { ArrowUpRight, BookOpen, ChevronsDownUp, ChevronsUpDown, Check, Expand, Focus, GripHorizontal, Hand, ImagePlus, Maximize2, Minus, MousePointer2, PenLine, Plus, Redo2, Shrink, StickyNote, Trash2, Undo2 } from "lucide-react";
import { anchor, clamp, colors, emptyBoard, erase, frameAll, limits, origin, resolveAnchor, world, zoomHere,
  type Board, type Box, type Camera, type Card, type Line, type Tone, type XY } from "./noteBoard";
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
type Tool = "select" | "hand" | "note" | "arrow" | "pen";
type Gesture = {
  pointer:number; start:XY; camera:Camera; base:Board; action:"move"|"resize"|"pan"|"line";
  id:string; line?:Line; box?:Box;
};
const tones = { jade:"松绿", blue:"海蓝", amber:"琥珀", rose:"蔷薇" };
const toolList = [
  ["select","选择", MousePointer2], ["hand","漫游",Hand], ["note","便签",StickyNote],
  ["arrow","箭头",ArrowUpRight], ["pen","画笔",PenLine],
] as const;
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

function Ink({line,b,active}:{line:Line;b:Board;active:boolean}) {
  let path="", head;
  if(line.kind==="pen"){
    path="M"+line.points.map(p=>p.x+" "+p.y).join(" L");
  }else{
    const a=resolveAnchor(line.from,b), z=resolveAnchor(line.to,b);
    const ang=Math.atan2(z.y-a.y,z.x-a.x)*180/Math.PI;
    path="M"+a.x+" "+a.y+" L"+z.x+" "+z.y;
    head=<g transform={"translate("+z.x+" "+z.y+") rotate("+ang+")"}>
      <path d="M1 0 L-14 -7 L-10 0 L-14 7Z" fill="currentColor"/>
    </g>;
  }
  return <g data-line={line.id} data-tone={line.color} className="fb-ink">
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
  const [id,select]=useState("");
  const [writing,write]=useState("");
  const [full,expand]=useState(false);
  const [error,report]=useState("");
  const [view,move]=useState<Camera>(camera.current??b.view??origin);
  const [ready,show]=useState(false);
  const changedText=useRef("");
  const latest=useRef(props);latest.current=props;
  const active=b.cards.find(c=>c.id===id)??b.lines.find(l=>l.id===id);
  function look(v:Camera){camera.current=v;move(v)}
  function overview(){
    const el=stage.current!;
    look(frameAll(b,source,el.clientWidth,el.clientHeight));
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
      select(hit.id);look({x:hit.x+hit.w/2,y:hit.y+hit.h/2,zoom:1});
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
    return ()=>el.removeEventListener("wheel",wheel);
  },[]);
  function leave(){write("");changedText.current=""}
  function choose(t:Tool){setTool(t);leave();report("");select("");stage.current?.focus({preventScroll:true})}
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
    if(!active)return;
    record(erase(current,id));choose("select");
  }
  function tint(color:Tone){
    setTone(color);
    if(active)record({...current,cards:current.cards.map(c=>c.id===id?{...c,color}:c),
      lines:current.lines.map(l=>l.id===id?{...l,color}:l)});
  }
  function add(p:XY,image?:string){
    const group=latest.current.board??blank;
    if(group.cards.length>=limits.cards){report("本画布已达便签数量上限");return}
    const card:Card={id:uid(),x:p.x,y:p.y,w:image?340:256,h:image?250:164,text:"",color:tone,...(image?{image}:{})};
    const v=camera.current??origin, host=stage.current!;
    // Bring an edge insertion into view without scrolling the stage itself.
    const right=(card.x+card.w-v.x)*v.zoom-host.clientWidth/2+24;
    const bottom=(card.y+card.h-v.y)*v.zoom-host.clientHeight/2+70;
    if(right>0||bottom>0)look({...v,x:v.x+Math.max(right,0)/v.zoom,y:v.y+Math.max(bottom,0)/v.zoom});
    record({...group,cards:[...group.cards,card]});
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
    const el=e.target as HTMLElement;
    const start=offset(e), point=world(view,start);
    const base={pointer:e.pointerId,start,camera:view,base:current,id:""};
    let g:Gesture;
    if(tool==="hand"||e.button===1||e.altKey){
      g={...base,action:"pan"};
    }else if(tool==="note"){
      e.preventDefault();leave();add(point);return;
    }else if(tool==="arrow"||tool==="pen"){
      if(b.lines.length>=limits.lines){report("本画布已达笔迹上限");return}
      const key=uid();
      const line:Line=tool==="arrow"?{id:key,color:tone,kind:"arrow",from:anchor(point,b,source),to:point}:
        {id:key,color:tone,kind:"pen",points:[point]};
      g={...base,action:"line",id:key,line};
      select("");
    }else{
      const card=el.closest<HTMLElement>("[data-card]")?.dataset.card;
      const line=el.closest<SVGGElement>("[data-line]")?.dataset.line;
      if(card&&el.closest(".fb-copy")){select(card);write(card);return}
      if(card && el.closest("button,textarea,.fb-source")){
        if(el.closest(".fb-source"))leave();
        select(card);return;
      }
      select(line||card||"");
      if(line){leave();stage.current?.focus();return}
      if(card){
        const box=card==="source"?current.source:b.cards.find(c=>c.id===card)!;
        g={...base,action:el.closest("[data-resize]")?"resize":"move",id:card,box};
      }else g={...base,action:"pan"};
    }
    e.preventDefault();leave();
    e.currentTarget.focus({preventScroll:true});
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current=g;
  }
  function update(e:PE<HTMLDivElement>,end=false){
    const g=gesture.current;
    if(!g||g.pointer!==e.pointerId)return;
    const off=offset(e), point=world(g.camera,off);
    const dx=(off.x-g.start.x)/g.camera.zoom,dy=(off.y-g.start.y)/g.camera.zoom;
    let next:Board|undefined;
    if(g.action==="pan"){
      look({...g.camera,x:g.camera.x-dx,y:g.camera.y-dy});
    }else if(g.line){
      if(g.line.kind==="pen"){
        const pts=g.line.points, last=pts[pts.length-1];
        if(pts.length<limits.points&&Math.hypot(last.x-point.x,last.y-point.y)*view.zoom>=1.5)pts.push(point);
      }else g.line.to=anchor(point,b,source);
      if(g.line.kind==="pen"?g.line.points.length>=2:Math.hypot(dx,dy)*view.zoom>5)
        next={...g.base,lines:[...g.base.lines,{...g.line}]};
    }else if(g.box && Math.hypot(dx,dy)*view.zoom>2){
      const r=g.box;
      const patch=g.action==="resize"?{w:clamp(r.w+dx,g.id==="source"?320:160,2400),h:g.id==="source"&&expanded?r.h:clamp(r.h+dy,96,2400)}:
        {x:r.x+dx,y:r.y+dy};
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
  return <section className="fb-root" data-full={full} aria-label="自由画布"
    onKeyDown={e=>{
      const node=e.target as HTMLElement;
      if(e.key==="Escape"){e.preventDefault();if(!writing&&full&&tool==="select")expand(false);choose("select");return}
      if(node.closest("input,textarea,[contenteditable]"))return;
      if(e.key==="Delete"&&id==="source")return;
      if((e.ctrlKey||e.metaKey)&&["z","y"].includes(e.key.toLowerCase())){
        e.preventDefault();history(e.key.toLowerCase()==="z"&&!e.shiftKey);
      }
      if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();remove()}
    }}
    onPaste={e=>{
      const f=e.clipboardData.files[0];
      if(f){e.preventDefault();void photo(f)}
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
        {colors.map(color=><button className="fb-swatch" key={color} data-tone={color} title={tones[color]} aria-label={tones[color]}
          aria-pressed={selectedTone===color} onClick={()=>tint(color)}><span>{selectedTone===color&&<Check/>}</span></button>)}
        <i/>
        <button aria-label="撤销画布操作" title="撤销 Ctrl+Z" disabled={unified?!unified.canUndo:!past.current.length} onClick={()=>history(true)}><Undo2/></button>
        <button aria-label="重做画布操作" title="重做 Ctrl+Y" disabled={unified?!unified.canRedo:!future.current.length} onClick={()=>history(false)}><Redo2/></button>
        <button aria-label="删除选中对象" title="删除选中对象及相连箭头" disabled={!active} onClick={remove}><Trash2/></button>
      </div>
      <button className="fb-wide" title={full?"退出专注画布":"展开画布"} aria-label={full?"退出专注画布":"展开画布"} onClick={()=>expand(!full)}>{full?<Shrink/>:<Expand/>}</button>
    </div>
    <div className="fb-stage" ref={stage} tabIndex={0} data-tool={tool} aria-label="画布工作区"
      style={{backgroundPosition:"calc(50% - "+(view.x*view.zoom)+"px) calc(50% - "+(view.y*view.zoom)+"px)",
        backgroundSize:Math.max(10,22*view.zoom)+"px "+Math.max(10,22*view.zoom)+"px"}}
      onPointerDownCapture={begin} onPointerMove={e=>update(e)} onPointerUp={e=>update(e,true)}
      onLostPointerCapture={e=>{if(gesture.current?.pointer===e.pointerId){gesture.current=undefined;preview(undefined)}}}
      onDoubleClick={e=>{
        if(tool!=="select"||e.altKey)return;
        const hit=document.elementFromPoint(e.clientX,e.clientY);
        const card=hit?.closest<HTMLElement>("[data-card]")?.dataset.card;
        if(card&&card!=="source"&&!hit?.closest("button,textarea")&&!b.cards.find(c=>c.id===card)?.image){
          select(card);write(card);
        }else if(!card&&!hit?.closest("[data-line]"))add(world(view,offset(e)));
      }}
      onDragOver={e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault()}}
      onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f)void photo(f,world(view,offset(e)))}}>
      <div className="fb-world" style={{visibility:ready?"visible":"hidden",transform:"scale("+view.zoom+") translate("+(-view.x)+"px,"+(-view.y)+"px)"}}>
        {source&&<article ref={original} data-expanded={expanded} className="fb-card fb-original" data-card="source" data-selected={id==="source"} style={rectStyle(b.source)}>
          <div className="fb-handle" title="拖动原文卡"><GripHorizontal/><span>{pages[0]?.excerpt?.source||"笔记原文"}</span>
            <b>{title||"未命名"}</b>
            <button className="fb-read" aria-expanded={expanded} onClick={toggleSource} title={expanded?"恢复小卡片":"按内容自动延长，滚轮阅读全文"}>
              {expanded?<ChevronsDownUp/>:<ChevronsUpDown/>}{expanded?"收起":"展开全文"}
            </button>
            <button onClick={()=>props.open(-1)} title="在文档中查看或编辑原文"><BookOpen/>原文</button>
          </div>
          <Source expanded={expanded} text={text} pages={pages} layout={props.layout} assets={props.assets} hidden={props.hidden} sourceTop={props.sourceTop} track={track}/>
          {expanded?<span className="fb-side" title="左右拖动调整原文宽度" data-resize="true"/>:resize}
        </article>}
        {b.cards.map(c=><article key={c.id} className="fb-card fb-sticky" data-card={c.id} data-selected={id===c.id}
          data-tone={c.color} style={rectStyle(c)}>
          <div className="fb-handle" title="拖动便签"><GripHorizontal/>
            <span>{c.image?"图片":"便签"}</span>
            {!c.image&&<button aria-label={writing===c.id?"完成便签":"编辑便签"} onClick={()=>{
              if(writing===c.id)leave();else{select(c.id);write(c.id)}
            }}>{writing===c.id?<Check/>:<PenLine/>}</button>}
          </div>
          {c.image?<img src={c.image} draggable={false} alt="画布图片"/>:
            writing===c.id?<textarea autoFocus aria-label="编辑画布文字" placeholder="写下想法，支持列表、加粗和 $公式$" maxLength={limits.text} value={c.text}
              onChange={e=>record({...current,cards:current.cards.map(item=>item.id===c.id?{...item,text:e.target.value}:item)},c.id)}/>:
            <div className="fb-copy"><CardText text={c.text}/></div>}
          {resize}
        </article>)}
        <svg className="fb-wires" width="1" height="1" aria-label="连线与笔迹">
          {b.lines.map(l=><Ink key={l.id} b={b} line={l} active={id===l.id}/>)}
        </svg>
      </div>
      {!source&&!b.cards.length&&!b.lines.length&&<div className="fb-empty"><StickyNote/>
        <strong>从任意位置开始</strong><span>双击空白处写便签，或拖入一张图片</span></div>}
    </div>
    <div className="fb-guide" aria-live="polite">{error || (tool==="arrow"?"拖出箭头，起点和终点可连到卡片":tool==="pen"?"按住绘制 · Esc 切换到选择":tool==="note"?"点击空白处放置便签":tool==="hand"?"按住拖动画布":writing?"点击空白处完成输入":expanded?"滚轮阅读 · Ctrl + 滚轮缩放": "双击写字 · 拖动空白处平移 · 滚轮缩放")}</div>
    <div className="fb-view">
      {source&&expanded&&<button title="收起原文" aria-label="收起原文" onClick={toggleSource}><ChevronsDownUp/></button>}
      {source&&<button aria-label="定位原文" title="定位原文" onClick={focusSource}><Focus/></button>}
      <button aria-label="显示全部" title="显示全部" onClick={overview}><Maximize2/></button>
      <i/>
      <button aria-label="缩小画布" onClick={()=>look({...view,zoom:clamp(view.zoom/1.2,.1,3)})}><Minus/></button>
      <button className="fb-percent" aria-label="恢复百分之百" title="恢复到 100%" onClick={()=>look({...view,zoom:1})}>{Math.round(view.zoom*100)}%</button>
      <button aria-label="放大画布" onClick={()=>look({...view,zoom:clamp(view.zoom*1.2,.1,3)})}><Plus/></button>
    </div>
  </section>
}
