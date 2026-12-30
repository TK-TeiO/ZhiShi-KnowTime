import {useRef,useState,type PointerEvent} from "react";
import type {Area} from "./bookRef";
import {prose,type Run} from "./textbooks";

export function areaStyle(a:Area){
  return {left:a.x*100+"%",top:a.y*100+"%",width:a.w*100+"%",height:a.h*100+"%"};
}
function position(e:PointerEvent<HTMLDivElement>){
  const r=e.currentTarget.getBoundingClientRect();
  const clamp=(v:number)=>Math.min(1,Math.max(0,v));
  return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)};
}
export function cropPage(source:HTMLCanvasElement,area:Area,runs:Run[]){
  const {x,y,w,h}=area;
  const W=source.width,H=source.height,k=Math.min(1,1800/Math.max(w*W,h*H));
  const output=document.createElement("canvas");
  output.width=Math.max(1,Math.round(w*W*k));output.height=Math.max(1,Math.round(h*H*k));
  // Crop the original canvas only. Ink, links and search decoration are separate layers.
  output.getContext("2d")!.drawImage(source,x*W,y*H,w*W,h*H,0,0,output.width,output.height);
  const selected=runs.filter(([,l,t,width,height])=>l>=x-.002&&l+width<=x+w+.002&&t+height/2>=y&&t+height/2<=y+h);
  return {image:output.toDataURL("image/png"),text:prose(selected).slice(0,6000)};
}
export function BookSelection({choose}:{choose:(a:Area)=>void}){
  const start=useRef<{id:number;x:number;y:number}|null>(null);
  const [area,set]=useState<Area>();
  function box(e:PointerEvent<HTMLDivElement>){
    const p=start.current;
    if(!p||p.id!==e.pointerId)return;
    const q=position(e);
    return {x:Math.min(p.x,q.x),y:Math.min(p.y,q.y),w:Math.abs(p.x-q.x),h:Math.abs(p.y-q.y)};
  }
  return <div className="tb-select" aria-label="拖动框选资料" onPointerDown={e=>{
    if(start.current||e.button!==0)return;
    e.preventDefault();start.current={id:e.pointerId,...position(e)};
    e.currentTarget.setPointerCapture(e.pointerId);
  }} onPointerMove={e=>{const a=box(e);if(a)set(a)}} onPointerUp={e=>{
    const a=box(e);if(!a)return;
    start.current=null;set(undefined);
    if(a.w*e.currentTarget.clientWidth>=10&&a.h*e.currentTarget.clientHeight>=10)choose(a);
  }} onLostPointerCapture={()=>{start.current=null;set(undefined)}}>
    {area&&<div style={areaStyle(area)} className="tb-box"/>}
  </div>;
}
