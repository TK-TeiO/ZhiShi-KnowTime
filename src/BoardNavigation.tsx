import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { bounds, itemBox, pathPoints, type Selection } from "./boardActions";
import { revisionOf } from "./noteLayout";
import type { Board, Box, Camera, Paragraph } from "./noteBoard";

// Keep navigation-only changes local. Do not create an edit, sync event or
// undo step just because someone looked at a different part of the board.
const viewKey=(id:string)=>"zhishi-board-view:"+id;
export function lastBoardView(id?:string){
  if(!id)return;
  try{
    const v=JSON.parse(localStorage.getItem(viewKey(id))??"null");
    if(v && [v.x,v.y,v.zoom,v.scroll].every(n=>Number.isFinite(n)&&Math.abs(n)<=1e8)
      && v.zoom>=.1 && v.zoom<=3 && v.scroll>=0){
      return {view:{x:v.x,y:v.y,zoom:v.zoom} as Camera,scroll:v.scroll as number};
    }
  }catch{/* A blocked local store still allows the normal document view. */}
}
export function useLocalView(id:string|undefined,view:Camera,scroll:number){
  const latest=useRef({view,scroll});
  function save(){
    if(!id)return;
    const {view,scroll}=latest.current;
    try{localStorage.setItem(viewKey(id),JSON.stringify({...view,scroll}))}catch{/* optional */}
  }
  useLayoutEffect(()=>{
    latest.current={view,scroll};
    if(!id)return;
    const timer=window.setTimeout(save,250);
    return ()=>clearTimeout(timer);
  },[id,view,scroll]);
  useLayoutEffect(()=>{
    if(!id)return;
    window.addEventListener("pagehide",save);
    return ()=>{window.removeEventListener("pagehide",save);save()};
  },[id]);
}

// Positions are relative to the unscrolled source, independent of zoom and
// panning. Only the short revision, ordinal and relative point go in a note.
export function useParagraphs(original:RefObject<HTMLElement|null>,enabled:boolean){
  const [blocks,set]=useState<Paragraph[]>([]);
  useLayoutEffect(()=>{
    const root=original.current;
    if(!enabled||!root){set([]);return}
    const reader=root.querySelector<HTMLElement>(".fb-source")!;
    function measure(){
      const rect=root!.getBoundingClientRect(), scale=rect.width/root!.offsetWidth;
      if(!(scale>0))return;
      const next:Paragraph[]=[];
      for(const page of reader.querySelectorAll<HTMLElement>("[data-prose-page]")){
        const rows=Array.from(page.querySelectorAll<HTMLElement>("p,h1,h2,h3,h4,h5,h6,li,td,th"))
          .filter(el=>el.querySelector(".zs-live")&&!el.matches("li:has(p),li:has(li)"));
        rows.forEach((el,at)=>{
          const r=el.getBoundingClientRect();
          if(!r.width||!r.height)return;
          const text=Array.from(el.querySelectorAll(".zs-live"),s=>s.textContent).join("").trim();
          next.push({page:Number(page.dataset.prosePage),at,count:rows.length,key:revisionOf(text),
            x:(r.left-rect.left)/scale+reader.scrollLeft,y:(r.top-rect.top)/scale+reader.scrollTop,
            w:r.width/scale,h:r.height/scale});
        });
      }
      set(next);
    }
    let frame=0;
    function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(measure)}
    const sizing=new ResizeObserver(schedule);
    sizing.observe(root);sizing.observe(reader);
    for(const page of reader.querySelectorAll("[data-prose-page]"))sizing.observe(page);
    const changes=new MutationObserver(schedule);
    changes.observe(reader,{childList:true,subtree:true,characterData:true});
    const nestedScroll=(event:Event)=>{if(event.target!==reader)schedule()};
    reader.addEventListener("load",schedule,true);
    reader.addEventListener("scroll",nestedScroll,true);
    measure();
    return ()=>{
      changes.disconnect();sizing.disconnect();cancelAnimationFrame(frame);
      reader.removeEventListener("load",schedule,true);reader.removeEventListener("scroll",nestedScroll,true);
    };
  },[enabled,original]);
  return blocks;
}

type MapProps={
  b:Board;source:boolean;view:Camera;selected:Selection;paragraphs:Paragraph[];
  stage:RefObject<HTMLDivElement|null>;jump:(v:Camera,initial:boolean)=>void;
};
export function BoardMiniMap({b,source,view,selected,paragraphs,stage,jump}:MapProps){
  const [size,setSize]=useState({w:1,h:1});
  const [frozen,freeze]=useState<Box>();
  useLayoutEffect(()=>{
    const el=stage.current!;
    const sync=()=>setSize({w:el.clientWidth,h:el.clientHeight});
    const ro=new ResizeObserver(sync);
    ro.observe(el);sync();return ()=>ro.disconnect();
  },[stage]);
  const w=size.w/view.zoom,h=size.h/view.zoom;
  const viewport={x:view.x-w/2,y:view.y-h/2,w,h};
  const content=bounds([viewport,...(source?[b.source]:[]),...b.cards,...b.lines.map(l=>itemBox(l,b,paragraphs))]);
  const pad=Math.max(content.w,content.h)*.045;
  const area=frozen??{x:content.x-pad,y:content.y-pad,w:content.w+2*pad,h:content.h+2*pad};
  function navigate(e:React.PointerEvent<SVGSVGElement>,initial:boolean){
    const svg=e.currentTarget, matrix=svg.getScreenCTM();
    if(!matrix)return;
    if(initial){freeze(area);svg.setPointerCapture(e.pointerId)}
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    jump({x:p.x,y:p.y,zoom:view.zoom},initial);
  }
  return <svg className="fb-mini" aria-label="画布小地图" role="img"
    viewBox={[area.x,area.y,area.w,area.h].join(" ")}
    onPointerDown={e=>{if(e.button===0)navigate(e,true)}}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))navigate(e,false)}}
    onLostPointerCapture={()=>freeze(undefined)}>
    <title>点按或拖动，跳到画布上的位置</title>
    {source&&<rect x={b.source.x} y={b.source.y} width={b.source.w} height={b.source.h} className="fb-mini-source"/>}
    {b.cards.map(c=><rect key={c.id} x={c.x} y={c.y} width={c.w} height={c.h} rx={8}
      data-tone={c.color} data-selected={selected.has(c.id)} fill="var(--tone)"/>)}
    {b.lines.map(l=>{
      const pts=pathPoints(l,b,paragraphs),step=Math.ceil(pts.length/40);
      return <polyline key={l.id} fill="none" stroke="var(--tone)" data-tone={l.color}
        points={pts.filter((_,i)=>i%step===0||i===pts.length-1).map(p=>p.x+","+p.y).join(" ")}/>;
    })}
    <rect className="fb-mini-view" x={viewport.x} y={viewport.y} width={w} height={h}/>
  </svg>;
}
