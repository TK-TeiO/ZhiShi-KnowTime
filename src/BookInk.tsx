import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Eraser,Hand,Highlighter,PenLine,Redo2,Undo2} from "lucide-react";
import {data} from "./textbooks";

import {colors,markers,type Stroke} from "./ink";
import {InkSurface} from "./InkSurface";
type Tool="读"|"笔"|"标"|"擦";
const saved=new Map<string,Promise<void>>();
const pending=new Map<string,Stroke[]>();
export async function flushInk(){
  await Promise.all(saved.values());
  if(pending.size)throw Error("还有手写批注未保存，请先回到对应页重试。");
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
  function commit(next:Stroke[]){
    undo.current.push(lines);if(undo.current.length>50)undo.current.shift();redo.current=[];
    persist(next);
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
    <InkSurface svg={svg} label="手写批注" className="tb-ink" ratio={ratio} lines={lines}
      tool={ready?tool:"读"} color={color} commit={commit}/>
  </>;
}
