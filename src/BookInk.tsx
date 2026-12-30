import {useEffect,useRef,useState,type PointerEvent} from "react";
import {createPortal} from "react-dom";
import {Eraser,Hand,Highlighter,PenLine,Redo2,Undo2} from "lucide-react";
import {data} from "./textbooks";

type Tool="读"|"笔"|"标"|"擦";
type Point=[number,number];
type Stroke={points:Point[];color:string;marker:boolean};
const colors=["#265ccb","#c43f32","#128363","#252934"];
const markers=["#ffda30","#80e6ad","#fd92bd","#79c7ff"];
const saved=new Map<string,Promise<void>>();
const pending=new Map<string,Stroke[]>();
export async function flushInk(){
  await Promise.all(saved.values());
  if(pending.size)throw Error("还有手写批注未保存，请先回到对应页重试。");
}
function path(points:Point[],ratio:number){
  return "M"+points.map(([x,y])=>x+" "+y*ratio).join(" L")+(points.length===1?" l.01 0":"");
}
function near([x,y]:Point,stroke:Stroke,ratio:number){
  return stroke.points.some(([a,b],i)=>{
    const [u,v]=stroke.points[Math.max(0,i-1)];
    const dx=a-u,dy=(b-v)*ratio,px=x-u,py=(y-v)*ratio;
    const fraction=Math.min(1,Math.max(0,(px*dx+py*dy)/(dx*dx+dy*dy||1)));
    return Math.hypot(px-fraction*dx,py-fraction*dy)<(stroke.marker?20:10);
  });
}
export function useInk(id:string,n:number,clipping=false,exitClip?:()=>void){
  const [bar,setBar]=useState<HTMLDivElement|null>(null);
  const [tool,select]=useState<Tool>("读"),[pen,setPen]=useState(0),[marker,setMarker]=useState(0);
  const highlight=tool==="标";
  const [revision,refresh]=useState(0);
  return {revision,read:()=>select("读"),bar:<div className="tb-ink-bar" ref={setBar}/>,layer:<InkPage key={id+n} {...{id,n,bar}} changed={()=>refresh(i=>i+1)} tool={clipping?"读":tool}
    select={t=>{exitClip?.();select(t)}}
    color={(highlight?markers:colors)[highlight?marker:pen]} choose={highlight?setMarker:setPen}/>};
}
function InkPage({id,n,bar,tool,select,color,choose,changed}:{
  changed:()=>void;
  id:string;n:number;bar:HTMLDivElement|null;tool:Tool;select:(t:Tool)=>void;color:string;choose:(i:number)=>void;
}){
  const key=id+"-"+n,svg=useRef<SVGSVGElement>(null);
  const [ratio,resize]=useState(1),[lines,show]=useState<Stroke[]>([]),[ready,enable]=useState(false);
  const [status,say]=useState(""),undo=useRef<Stroke[][]>([]),redo=useRef<Stroke[][]>([]);
  const drag=useRef<{pointer:number;original:Stroke[];result:Stroke[];stroke:Stroke;erase:boolean}|null>(null);
  const live=useRef(false);
  useEffect(()=>{
    let disposed=false;live.current=true;
    const el=svg.current!;
    const observe=new ResizeObserver(()=>{if(el.clientWidth&&el.clientHeight)resize(el.clientHeight/el.clientWidth)});
    observe.observe(el);
    void (async()=>{
      await saved.get(key);
      const initial=pending.get(key)??await data<Stroke[]>("ink",{id,n});
      if(!disposed){show(initial);enable(true);if(pending.has(key))say("未保存")}
    })().catch(()=>{if(!disposed)say("读取失败")});
    return ()=>{disposed=true;live.current=false;observe.disconnect()};
  },[key]);
  function persist(next:Stroke[]){
    show(next);say("保存中");pending.set(key,next);
    const job=(saved.get(key)??Promise.resolve()).then(async()=>{
      try{
        await data("save_ink",{id,n,lines:next});
        if(pending.get(key)===next){pending.delete(key);changed();if(live.current)say("已保存")}
      }catch{if(live.current)say("未保存")}
    });
    saved.set(key,job);
    void job.then(()=>{if(saved.get(key)===job)saved.delete(key)});
  }
  function step(back:boolean){
    const source=back?undo:redo,target=back?redo:undo;
    const prior=source.current.pop();
    if(prior){target.current.push(lines);persist(prior)}
  }
  function move(e:PointerEvent<SVGSVGElement>){
    const d=drag.current;
    if(!d||d.pointer!==e.pointerId)return;
    const rect=e.currentTarget.getBoundingClientRect();
    const pos=(v:number)=>Math.round(Math.min(1,Math.max(0,v))*10000)/10;
    const point:Point=[pos((e.clientX-rect.left)/rect.width),pos((e.clientY-rect.top)/rect.height)];
    if(d.erase){
      const rest=d.result.filter(l=>!near(point,l,ratio));
      if(rest.length!==d.result.length)d.result=rest;
    }else{
      const prev=d.stroke.points.at(-1);
      if(prev&&Math.hypot(prev[0]-point[0],(prev[1]-point[1])*ratio)<.6)return;
      d.stroke.points.push(point);
      d.result=[...d.original,d.stroke];
    }
    show(d.result);
  }
  function end(e:PointerEvent<SVGSVGElement>){
    const d=drag.current;
    if(!d||d.pointer!==e.pointerId)return;
    drag.current=null;
    if(d.result===d.original)return;
    undo.current.push(d.original);if(undo.current.length>50)undo.current.shift();redo.current=[];
    persist(d.result);
  }
  const tools=[["读","阅读",Hand],["笔","画笔",PenLine],["标","荧光笔",Highlighter],["擦","橡皮擦",Eraser]] as const;
  return <>
    {bar&&createPortal(<>
      {tools.map(([key,label,Icon])=><button key={key} aria-label={label} title={label} aria-pressed={tool===key}
        disabled={!ready&&key!=="读"} onClick={()=>select(key)}><Icon/><span>{label}</span></button>)}
      {(tool==="笔"||tool==="标")&&(tool==="标"?markers:colors).map((c,i)=><button key={c} aria-label={(tool==="标"?["黄色","绿色","粉色","蓝色"]:["蓝色","红色","绿色","黑色"])[i]}
        className="tb-swatch" aria-pressed={c===color} onClick={()=>choose(i)}><i style={{background:c}}/></button>)}
      <button aria-label="撤销批注" title="撤销批注" disabled={!undo.current.length} onClick={()=>step(true)}><Undo2/></button>
      <button aria-label="重做批注" title="重做批注" disabled={!redo.current.length} onClick={()=>step(false)}><Redo2/></button>
      {status==="未保存"?<button onClick={()=>persist(lines)}>未保存 · 重试</button>:<small>{status|| (lines.length?lines.length+" 笔":"")}</small>}
    </>,bar)}
    <svg ref={svg} aria-label="手写批注" className="tb-ink" viewBox={"0 0 1000 "+1000*ratio} preserveAspectRatio="none"
      style={{pointerEvents:!ready||tool==="读"?"none":"auto",touchAction:"none",cursor:tool==="擦"?"cell":"crosshair"}}
      onPointerDown={e=>{
        if(!ready||drag.current||tool==="读"||e.button!==0&&e.button!==5)return;
        e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={pointer:e.pointerId,original:lines,result:lines,stroke:{points:[],color,marker:tool==="标"},erase:tool==="擦"||e.button===5};move(e);
      }} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
      {lines.map((l,i)=><path key={i} d={path(l.points,ratio)} fill="none" stroke={l.color} strokeWidth={l.marker?24:3}
        opacity={l.marker?.43:1} strokeLinecap="round" strokeLinejoin="round"/>)}
    </svg>
  </>;
}
