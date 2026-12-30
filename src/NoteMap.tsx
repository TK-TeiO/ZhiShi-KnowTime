import {imeKey} from "./noteKeys";
import {sources,type BookRef} from "./bookRef";
import { MapAnalysis } from "./MapAnalysis";
import { Sparkles,ArrowDown,ArrowRight } from "lucide-react";
import {rotateMap} from "./sectionMap";
import { memo, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as PE } from "react";
import { BookOpen, ChevronsDownUp, ChevronsUpDown, Expand, FolderOpen, GitFork, Link2, Maximize2, Minus, Network, Plus, Redo2, Shrink, Trash2, Undo2, X } from "lucide-react";
import type { Entry } from "./model";
import { BoardContent, CardText } from "./FreeBoard";
import { clamp, origin, world, zoomHere, type Camera, type XY } from "./noteBoard";
import { notePreview } from "./noteFormat";
import { labelPositions, arrangeMap, mapLinks, pairKey, sectionGraph, toggleLink, type Link, type MapNode, type SectionLayout } from "./sectionMap";
import "./sectionMap.css";

type Props={
  openBook?:(ref:BookRef)=>void;
  token:string;scope:string|null; entries:Entry[]; saved?:SectionLayout; camera?:Camera;
  remember:(v:Camera)=>void; change:(value:SectionLayout)=>void; open:(n:Entry)=>void;
};
const empty:SectionLayout={};
const palette=["#298b7c","#5179c9","#b27736","#9361bd","#b85073"];
const Detail=memo(function Detail({entry}:{entry:Entry}){
  const d=entry.document;
  return <div className="sm-detail nb-markdown fb-source">
    <BoardContent text={entry.text} layout={d?.layout} pages={d?.pages??[]} assets={d?.assets??{}}/>
    {d?.board?.cards.map(c=><div key={c.id} data-tone={c.color} className="sm-sticky">
      {c.image?<img src={c.image} alt="画布图片"/>:<CardText text={c.text}/>}
    </div>)}
    {!!d?.board?.lines.length&&<div className="sm-original">{d.board.lines.length} 处手绘或箭头可在原画布查看</div>}
  </div>;
});
function Measured({id,onSize,children}:{id:string;onSize:(id:string,h:number)=>void;children:React.ReactNode}){
  const el=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const node=el.current!;
    const measure=()=>onSize(id,node.offsetHeight+2);
    const ro=new ResizeObserver(measure);
    ro.observe(node);measure();
    return ()=>ro.disconnect();
  },[id]);
  return <div ref={el}>{children}</div>;
}

function curve(a:MapNode,b:MapNode,kind:Link["kind"],down?:boolean){
  if(down&&kind==="tree"&&b.y>a.y+a.h){
    const x=a.x+a.w/2,u=b.x+b.w/2,y=a.y+a.h,mid=(y+b.y)/2;
    return "M"+x+" "+y+" C"+x+" "+mid+" "+u+" "+mid+" "+u+" "+b.y;
  }
  const mid=(r:MapNode)=>r.y+Math.min(73,r.h/2);
  const y=mid(a), v=mid(b);
  const side=a.x+a.w+24<b.x||b.x+b.w+24<a.x;
  if(side){
    const x=a.x<b.x?a.x+a.w:a.x, u=a.x<b.x?b.x:b.x+b.w, cx=(x+u)/2;
    return "M"+x+" "+y+" C"+cx+" "+y+" "+cx+" "+v+" "+u+" "+v;
  }
  const right=kind!=="tree";
  const x=right?a.x+a.w:a.x, u=right?b.x+b.w:b.x;
  const bow=right?Math.max(x,u)+Math.min(105,42+Math.abs(v-y)/11):Math.min(x,u)-58;
  return "M"+x+" "+y+" C"+bow+" "+y+" "+bow+" "+v+" "+u+" "+v;
}
type Action={type:"move"|"pan"|"connect";pointer:number;start:XY;camera:Camera;id:string;box?:MapNode};

export function SectionMap({token,entries,scope,saved=empty,change,open,remember,camera,openBook}:Props){
  const g=useMemo(()=>sectionGraph(entries,scope),[entries,scope]);
  const [heights,measure]=useState<Record<string,number>>({});
  const positions=useMemo(()=>arrangeMap(g,saved,heights),[g,saved,heights]);
  const links=useMemo(()=>mapLinks(g,saved),[g,saved]);
  const expanded=useMemo(()=>new Set(saved.expanded),[saved.expanded]);
  const all=g.leaves.length>0&&g.leaves.every(n=>expanded.has(n.id));
  const stage=useRef<HTMLDivElement>(null);
  const [view,setView]=useState(camera??origin);
  const live=useRef(view);
  const [analyzing,analyze]=useState(false);
  const [full,expand]=useState(false);
  const [linking,connect]=useState(false);
  const [start,source]=useState("");
  const [hover,over]=useState("");
  const [selected,select]=useState("");
  const [picked,pick]=useState("");
  const line=links.find(l=>l.id===picked);
  const [drag,preview]=useState<MapNode>();
  const [end,trace]=useState<XY>();
  const action=useRef<Action|null>(null);
  const past=useRef<SectionLayout[]>([]),future=useRef<SectionLayout[]>([]);
  const pending=useRef("");
  const boxes=new Map(positions);
  if(drag)boxes.set(drag.id,drag);
  const nodes=[...boxes.values()];
  const ai=links.filter(l=>l.kind==="ai");
  const labels=labelPositions(ai,boxes);
  const automatic=links.filter(l=>l.kind==="tag"||l.kind==="reference").length;

  function look(v:Camera){live.current=v;setView(v);remember(v)}
  function overview(initial=false){
    const el=stage.current!;
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
    for(const b of boxes.values()){
      left=Math.min(left,b.x);top=Math.min(top,b.y);right=Math.max(right,b.x+b.w);bottom=Math.max(bottom,b.y+b.h);
    }
    for(const p of labels.values()){top=Math.min(top,p.y-39);bottom=Math.max(bottom,p.y+39)}
    const w=el.clientWidth-70,h=el.clientHeight-104;
    const margin=ai.length?293:90;
    const scale=Math.min(w/(right-left+margin),h/(bottom-top),1.08);
    const zoom=Math.max(initial ? .53 : .005,scale);
    look({x:Math.min((left+right+margin-20)/2,left+w/(2*zoom)),y:Math.min((top+bottom)/2,top+h/(2*zoom))+18/zoom,zoom});
  }
  const fitLatest=useRef(overview);fitLatest.current=overview;
  function focus(node:MapNode){
    const el=stage.current!,zoom=clamp((el.clientWidth-72)/node.w,.15,1);
    look({zoom,x:node.x+node.w/2,y:node.y+Math.min(node.h/2+22/zoom,(el.clientHeight/2-30)/zoom)});
  }
  const focusLatest=useRef<(id:string)=>void>(()=>{});
  focusLatest.current=id=>{const node=boxes.get(id);if(node)focus(node)};
  useLayoutEffect(()=>{
    const id=pending.current;
    if(id==="fit"){overview();requestAnimationFrame(()=>{if(stage.current)fitLatest.current()})}
    else if(id&&boxes.has(id)){
      focus(boxes.get(id)!);
      requestAnimationFrame(()=>{if(stage.current)focusLatest.current(id)});
    }
    pending.current="";
  },[positions]);
  useLayoutEffect(()=>{
    if(!camera)overview(true);
    const el=stage.current!;
    function wheel(e:WheelEvent){
      if(action.current)return;
      const preview=(e.target as Element).closest(".sm-preview");
      if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&preview&&preview.scrollHeight>preview.clientHeight)return;
      e.preventDefault();
      const v=live.current;
      if(!e.ctrlKey&&!e.metaKey&&(e.shiftKey||(e.target as Element).closest(".sm-expanded"))){
        const d=e.deltaY*(e.deltaMode===1?18:e.deltaMode===2?el.clientHeight:1)/v.zoom;
        look({...v,x:v.x+(e.shiftKey?d:e.deltaX/v.zoom),y:v.y+(e.shiftKey?0:d)});
        return;
      }
      look(zoomHere(v,offset(e),v.zoom*Math.exp(-clamp(e.deltaY,-160,160)*.0018),.005));
    }
    el.addEventListener("wheel",wheel,{passive:false});
    return ()=>el.removeEventListener("wheel",wheel);
  },[]);
  function clear(){
    action.current=null;preview(undefined);trace(undefined);over("");pick("");select("");source("");connect(false);
  }
  function record(layout:SectionLayout){
    if(layout===saved)return;
    past.current=[...past.current.slice(-39),saved];future.current=[];
    change(layout);
  }
  function undo(back:boolean){
    const a=back?past:future,b=back?future:past;
    if(!a.current.length||action.current)return;
    const next=a.current.pop()!;
    if(next.expanded!==saved.expanded||next.moved!==saved.moved)pending.current="fit";
    b.current.push(saved);clear();change(next);
  }
  function toggle(id:string){
    const next=new Set(expanded);
    if(next.has(id))next.delete(id);else next.add(id);
    pending.current=id;select(id);pick("");
    record({...saved,expanded:[...next]});
  }
  function overviewAfter(){
    pending.current="fit";
    measure({});
  }
  function toggleAll(){
    clear();
    if(all)overviewAfter();
    else{
      // Start reading at a legible scale. Only the explicit overview fits the entire map.
      const id=boxes.get(selected)?.note?selected:g.leaves[0].id;
      select(id);pending.current=id;
    }
    record({...saved,expanded:all?[]:g.leaves.map(n=>n.id)});
  }
  function remove(){
    if(!line)return;
    record(toggleLink(g,saved,line.a,line.b));pick("");
  }
  function pair(a:string,b:string){
    if(a===b||!b)return;
    const id=pairKey(a,b);
    if(!links.some(l=>l.id===id))record(toggleLink(g,saved,a,b));
    clear();pick(id);
  }
  function offset(e:{clientX:number;clientY:number}){
    const r=stage.current!.getBoundingClientRect();
    return {x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2};
  }
  const nodeAt=(el:Element|null)=>el?.closest<HTMLElement>("[data-node]")?.dataset.node??"";
  function begin(e:PE<HTMLDivElement>){
    if(action.current||e.button>1)return;
    const el=e.target as Element,id=nodeAt(el),box=boxes.get(id);
    const pan=e.altKey||e.button===1;
    const edge=el.closest<SVGElement>("[data-edge]")?.dataset.edge;
    if(!pan&&!linking&&el.closest("button:not(.sm-port),.sm-detail"))return;
    e.preventDefault();e.currentTarget.focus({preventScroll:true});
    if(!pan&&edge&&!linking){pick(edge);select("");return}
    const draw=!pan&&!!box&&(linking||!!el.closest(".sm-port"));
    if(draw&&start){pair(start,id);if(start===id)source("");return}
    if(draw){source(id);connect(true)}
    if(!box)source("");
    pick("");select(id);e.currentTarget.setPointerCapture(e.pointerId);
    action.current={type:pan||!box?"pan":draw?"connect":"move",pointer:e.pointerId,id,box,start:offset(e),camera:view};
  }
  function update(e:PE<HTMLDivElement>,done=false){
    const a=action.current;
    if(!a||a.pointer!==e.pointerId)return;
    const p=offset(e),v=a.camera,dx=(p.x-a.start.x)/v.zoom,dy=(p.y-a.start.y)/v.zoom;
    const moved=Math.hypot(dx,dy)*v.zoom>3;
    if(a.type==="pan"){
      look({...v,x:v.x-dx,y:v.y-dy});
    }else if(a.type==="connect"){
      const id=nodeAt(document.elementFromPoint(e.clientX,e.clientY));
      if(done){
        if(id&&id!==a.id)pair(a.id,id);
        else if(moved)clear();
      }else{trace(world(v,p));over(id)}
    }else if(a.box&&moved){
      const pos={x:a.box.x+dx,y:a.box.y+dy};
      if(done)record({...saved,moved:{...saved.moved,[a.id]:pos}});
      else preview({...a.box,...pos});
    }
    if(done){preview(undefined);trace(undefined);over("");action.current=null}
  }
  const a=boxes.get(start);
  const chosen=boxes.get(selected);
  const jump=(id:string)=>{
    const node=boxes.get(id);
    if(node){clear();select(node.id);focus(node)}
  };
  return <div className="fb-root sm-root" data-full={full} aria-label="分区思维导图"
    onKeyDown={e=>{
      if(imeKey(e.nativeEvent))return;
      if((e.target as Element).closest("input,textarea,[contenteditable],.sm-detail"))return;
      if(e.key==="Escape"){if(!linking&&!picked&&full)expand(false);clear()}
      if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();remove()}
      if((e.ctrlKey||e.metaKey)&&["z","y"].includes(e.key.toLowerCase())){
        e.preventDefault();undo(e.key.toLowerCase()==="z"&&!e.shiftKey)
      }
    }}>
    {analyzing&&<MapAnalysis g={g} token={token} close={()=>analyze(false)} apply={rows=>{
      const updates=new Set(rows.map(l=>pairKey(l.a,l.b)));
      const ai=[...(saved.ai??[]).filter(l=>!updates.has(pairKey(l.a,l.b))),...rows];
      clear();analyze(false);pending.current="fit";
      record({...saved,ai,hidden:saved.hidden?.filter(id=>!updates.has(id))});
    }}/>}
    <div className="fb-bar sm-top">
      <div className="sm-heading"><strong title={scope??"全部笔记"}>{g.root.title}</strong>
        <small>{g.root.count} 篇笔记 · {automatic} 条自动关联{ai.length>0&&" · "+ai.length+" 条 AI 关联"}</small></div>
      <div className="fb-tools">
        <button className="sm-generate" onClick={()=>analyze(true)}><Sparkles/>AI 生成导图</button>
        <button aria-pressed={linking} onClick={()=>{clear();connect(!linking)}} title="依次点击两张卡片，或从卡片右侧圆点拖线"><Link2/>连线</button>
        <button disabled={!g.leaves.length} onClick={toggleAll}>{all?<ChevronsDownUp/>:<ChevronsUpDown/>}{all?"全部收起":"全部展开"}</button>
        <button onClick={()=>{clear();overviewAfter();record({...saved,moved:{}})}} title="重新摆放节点，保留自定义连线"><GitFork/>自动布局</button>
        <button title="切换布局，分别保留两个方向的手动位置" onClick={()=>{clear();overviewAfter();record(rotateMap(saved))}}>
          {saved.down?<><ArrowRight/>左右布局</>:<><ArrowDown/>上下布局</>}
        </button>
        <i/>
        <button aria-label="撤销导图修改" title="撤销" disabled={!past.current.length} onClick={()=>undo(true)}><Undo2/></button>
        <button aria-label="重做导图修改" title="重做" disabled={!future.current.length} onClick={()=>undo(false)}><Redo2/></button>
      </div>
      <button title={full?"退出专注导图":"展开导图"} aria-label={full?"退出专注导图":"展开导图"} onClick={()=>expand(!full)}>{full?<Shrink/>:<Expand/>}</button>
    </div>
    <div className="fb-stage sm-stage" ref={stage} tabIndex={0} data-linking={linking} data-moving={!!drag}
      onPointerDown={begin} onPointerMove={e=>update(e)} onPointerUp={e=>update(e,true)}
      onLostPointerCapture={e=>{if(action.current?.pointer===e.pointerId)clear()}}
      style={{backgroundPosition:"calc(50% - "+view.x*view.zoom+"px) calc(50% - "+view.y*view.zoom+"px)",
        backgroundSize:Math.max(10,22*view.zoom)+"px "+Math.max(10,22*view.zoom)+"px"}}>
      <div className="fb-world" style={{transform:"scale("+view.zoom+") translate("+(-view.x)+"px,"+(-view.y)+"px)"}}>
        <svg className="fb-wires sm-wires" width="1" height="1" aria-label="笔记连线">
          {links.map(l=>{
            const first=boxes.get(l.a)!,last=boxes.get(l.b)!;
            const y=first.y+Math.min(73,first.h/2),v=last.y+Math.min(73,last.h/2);
            const x=first.x+first.w,u=last.x+last.w;
            const {x:cx,y:cy}=labels.get(l.id)??origin;
            const path=l.kind==="ai"?"M"+x+" "+y+" C"+cx+" "+y+" "+cx+" "+y+" "+cx+" "+cy+
              " S"+cx+" "+v+" "+u+" "+v:curve(first,last,l.kind,saved.down);
            return <g key={l.id} data-edge={l.id} data-kind={l.kind} data-active={picked===l.id}
              style={{color:l.kind==="tree"?palette[last.tone]:""}}><title>{first.title} · {l.label} · {last.title}</title>
              <path d={path} fill="none" className="sm-path" stroke="currentColor"/>
              {l.kind==="ai"&&<path fill="currentColor" d={"M"+u+" "+v+" l13 -6 v12 Z"}/>}
              <path d={path} fill="none" className="sm-hit" stroke="transparent" strokeWidth={Math.max(14,12/view.zoom)}/>
            </g>
          })}
          {a&&end&&<path d={"M"+(a.x+a.w)+" "+(a.y+Math.min(73,a.h/2))+" L"+end.x+" "+end.y} fill="none" stroke="var(--green)" strokeDasharray="6 5" strokeWidth="3"/>}
        </svg>
        {ai.map(l=>{
          const f=boxes.get(l.a)!,t=boxes.get(l.b)!;
          const {x,y}=labels.get(l.id)!;
          return <button key={l.id} className="sm-relation" aria-pressed={picked===l.id}
            style={{left:x,top:y}} title={f.title+" → "+t.title+" · "+l.reason}
            onClick={()=>{clear();pick(l.id)}}>{f.y<t.y?"↓ ":"↑ "}{l.label}</button>
        })}
        {nodes.map(n=>{
          const item=n.note,isOpen=item&&expanded.has(n.id);
          const refs=sources(item?.document);
          const port=<button className="sm-port" title="拖到另一张卡片创建关联" aria-label={"从「"+n.title+"」连线"}
            onClick={e=>{if(e.detail===0){if(start)pair(start,n.id);else{connect(true);source(n.id)}}}}/>;
          return <div key={n.id} data-node={n.id} data-picked={[start,hover,selected].includes(n.id)}
            className={"sm-node "+(item?isOpen?"sm-note sm-expanded":"sm-note":n.depth?"sm-folder":"sm-center")}
            style={{left:n.x,top:n.y,width:n.w,height:isOpen?"auto":n.h,"--branch":palette[n.tone],
              zIndex:drag?.id===n.id?5:selected===n.id?3:1} as React.CSSProperties}>
            {port}
            {!item?<>{n.depth?<FolderOpen/>:<Network/>}<strong title={n.title}>{n.title}</strong><small>{n.count}</small></>:
              isOpen?<Measured id={n.id} onSize={(id,h)=>measure(old=>old[id]===h?old:{...old,[id]:h})}>
                <div className="sm-head"><strong title={n.title}>{n.title}</strong>
                  <button onClick={()=>open(item)}><BookOpen/>原笔记</button>
                  <button onClick={()=>toggle(n.id)}><ChevronsDownUp/>收起</button></div>
                {openBook&&refs.map((ref,i)=><button className="sm-book-link" key={i} onClick={()=>openBook(ref)}>
                  回到原文 {i+1} · {ref.label||"第 "+ref.page+" 页"}</button>)}
                <Detail entry={item}/>
              </Measured>:<>
                <strong title={n.title}>{n.title}</strong>
                <div className="sm-preview">{notePreview(item).excerpt||item.document?.pages[0]?.question||"打开查看笔记"}</div>
                <div className="sm-bottom">
                  {openBook&&refs.length?<button title={refs.length===1?refs[0].label:"展开全部资料出处"} onClick={()=>refs.length===1?openBook(refs[0]):toggle(n.id)}>
                    {refs.length===1?"原文":refs.length+" 处原文"}</button>:<small title={n.tags.join(" · ")}>{n.tags.length?"#"+n.tags[0]:item.day}</small>}
                  <button onClick={()=>open(item)} title="打开原笔记"><BookOpen/>原笔记</button>
                  <button onClick={()=>toggle(n.id)}><ChevronsUpDown/>展开</button>
                </div>
              </>}
          </div>
        })}
      </div>
      {line&&<div className="sm-linebar" onPointerDown={e=>e.stopPropagation()}>
        <span>{boxes.get(line.a)?.title}</span><b>{line.label} →</b><span>{boxes.get(line.b)?.title}</span>
        {line.reason&&<div className="sm-reason">{line.reason}</div>}
        <button onClick={remove} title="只移除导图中的线"><Trash2/>移除连线</button>
        <button onClick={()=>pick("")} aria-label="取消选线"><X/></button>
      </div>}
    </div>
    {!linking&&(expanded.size>0||g.leaves.length>6)?<div className="sm-locate">
      <select aria-label="定位笔记" title="直接跳到导图中的笔记" value={chosen?.note?chosen.id:""}
        onChange={e=>jump(e.target.value)}>
        <option value="" disabled>定位笔记</option>
        {g.leaves.map(n=><option key={n.id} value={n.id}>{n.title} · {n.note?.document?.section||"未分类"}</option>)}
      </select>
      {chosen?.note&&<button onClick={()=>toggle(selected)}>{expanded.has(selected)?"收起当前":"展开当前"}</button>}
    </div>:<div className="fb-guide" aria-live="polite">{linking?start?"再点一张卡片 · Esc 取消":"选择起点 · Esc 取消":"拖动排布 · 从圆点拖线 · 虚线表示关联"}</div>}
    <div className="fb-view">
      {expanded.size>0&&<button aria-label="折叠全部笔记" onClick={()=>{clear();overviewAfter();record({...saved,expanded:[]})}} title="折叠全部笔记"><ChevronsDownUp/></button>}
      <button aria-label="导图全览" title="显示整张导图" onClick={()=>overview()}><Maximize2/></button>
      <i/>
      <button aria-label="缩小导图" onClick={()=>look({...view,zoom:Math.max(.005,view.zoom/1.25)})}><Minus/></button>
      <button className="fb-percent" title="原始大小" onClick={()=>look({...view,zoom:1})}>{Math.round(view.zoom*100)}%</button>
      <button aria-label="放大导图" onClick={()=>look({...view,zoom:Math.min(3,view.zoom*1.25)})}><Plus/></button>
    </div>
  </div>
}
