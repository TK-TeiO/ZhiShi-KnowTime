import {useRef,useState,type PointerEvent,type Ref} from "react";
import {near,path,type Stroke,type Point} from "./ink";

export function InkPaths({lines,ratio}:{lines:Stroke[];ratio:number}){
  return <>{lines.map((l,i)=><path key={i} d={path(l.points,ratio)} fill="none" stroke={l.color} strokeWidth={l.marker?24:3}
        opacity={l.marker?.43:1} strokeLinecap="round" strokeLinejoin="round"/>)}</>;
}
type Props={
  label:string;className:string;svg?:Ref<SVGSVGElement>;ratio:number;lines:Stroke[];
  tool:"读"|"笔"|"标"|"擦";color:string;commit:(lines:Stroke[])=>void;
};
export function InkSurface({label,className,svg,ratio,lines,tool,color,commit}:Props){
  const [preview,show]=useState<Stroke[]>();
  const drag=useRef<{pointer:number;original:Stroke[];result:Stroke[];stroke:Stroke;erase:boolean}|null>(null);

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
    drag.current=null;show(undefined);
    if(d.result===d.original)return;

    commit(d.result);
  }
  return <svg ref={svg} aria-label={label} className={className} viewBox={"0 0 1000 "+1000*ratio} preserveAspectRatio="none"
      style={{pointerEvents:tool==="读"?"none":"auto",touchAction:"none",cursor:tool==="擦"?"cell":"crosshair"}}
      onPointerDown={e=>{
        if(drag.current||tool==="读"||e.button!==0&&e.button!==5)return;
        e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={pointer:e.pointerId,original:lines,result:lines,stroke:{points:[],color,marker:tool==="标"},erase:tool==="擦"||e.button===5};move(e);
      }} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>

    <InkPaths lines={preview??lines} ratio={ratio}/>
  </svg>;
}
