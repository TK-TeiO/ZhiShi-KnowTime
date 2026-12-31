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
  const ctx=output.getContext("2d")!;
  ctx.drawImage(source,x*W,y*H,w*W,h*H,0,0,output.width,output.height);
  const selected=runs.filter(([,l,t,width,height])=>width>0&&l>=x-.002&&l+width<=x+w+.002&&t+height/2>=y&&t+height/2<=y+h);
  const image=output.toDataURL("image/png");
  // Replay only the local pen layer. Never rasterize the rest of the viewer.
  const svg=source.parentElement?.querySelector<SVGSVGElement>("svg.tb-ink");
  const paths=svg?.querySelectorAll("path");
  if(!svg||!paths?.length)return {image,text:prose(selected).slice(0,6000)};
  const view=svg.viewBox.baseVal;
  ctx.scale(output.width/(w*view.width),output.height/(h*view.height));
  ctx.translate(-x*view.width,-y*view.height);
  ctx.lineCap=ctx.lineJoin="round";
  for(const p of paths){
    ctx.strokeStyle=p.getAttribute("stroke")!;
    ctx.lineWidth=Number(p.getAttribute("stroke-width"));
    ctx.globalAlpha=Number(p.getAttribute("opacity"));
    ctx.stroke(new Path2D(p.getAttribute("d")!));
  }
  const inkImage=output.toDataURL("image/png");
  return {image,inkImage:inkImage===image?undefined:inkImage,text:prose(selected).slice(0,6000)};
}
export function BookSelection({choose,label="拖动框选资料"}:{choose:(a:Area)=>void;label?:string}){
  const start=useRef<{id:number;x:number;y:number}|null>(null);
  const [area,set]=useState<Area>();
  function box(e:PointerEvent<HTMLDivElement>){
    const p=start.current;
    if(!p||p.id!==e.pointerId)return;
    const q=position(e);
    return {x:Math.min(p.x,q.x),y:Math.min(p.y,q.y),w:Math.abs(p.x-q.x),h:Math.abs(p.y-q.y)};
  }
  return <div className="tb-select" aria-label={label} onPointerDown={e=>{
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
