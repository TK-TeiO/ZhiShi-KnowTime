import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Crop, RotateCcw } from "lucide-react";
import { cropBetween, fullPhoto, moveCrop, type CropBox } from "./richBlocks";

export function PhotoView({src,alt,crop,onError,large=false}:{
  src:string;alt:string;crop?:CropBox;onError?:()=>void;large?:boolean;
}){
  const [ratio,setRatio]=useState<number>();
  if(!crop)return <img loading="lazy" draggable={false} src={src} alt={alt} onError={onError}/>;
  const aspect=ratio&&ratio*crop.w/crop.h;
  return <span className="ni-window" style={{
    aspectRatio:aspect||1,visibility:aspect?"visible":"hidden",
    width:large?"min(88vw, "+(80*(aspect||1))+"dvh)":"100%",
    maxWidth:large?undefined:(78*(aspect||1))+"dvh"
  }}>
    <img loading="lazy" draggable={false} src={src} alt={alt} onError={onError}
      onLoad={e=>setRatio(e.currentTarget.naturalWidth/e.currentTarget.naturalHeight)}
      style={{width:100000/crop.w+"%",transform:"translate("+(-crop.x/10)+"%,"+(-crop.y/10)+"%)"}}/>
  </span>;
}

type Gesture={x:number;y:number;box:CropBox;move:boolean;id:number;startX:number;startY:number};
const corners=[["nw","左上"],["ne","右上"],["sw","左下"],["se","右下"]] as const;
export function PhotoCrop({src,initial,apply,close}:{
  src:string;initial?:CropBox;apply:(crop?:CropBox)=>void;close:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const drag=useRef<Gesture|undefined>(undefined);
  const [box,set]=useState(initial??fullPhoto);
  const [size,measure]=useState<{w:number;h:number}>();
  useLayoutEffect(()=>{dialog.current?.showModal()},[]);
  function point(e:PointerEvent<HTMLDivElement>){
    const r=e.currentTarget.getBoundingClientRect();
    return {x:(e.clientX-r.left)*1000/r.width,y:(e.clientY-r.top)*1000/r.height};
  }
  function start(e:PointerEvent<HTMLDivElement>){
    if(e.button!==0||drag.current||!size)return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>(".nc-box")?.focus({preventScroll:true});
    const corner=(e.target as HTMLElement).dataset.corner;
    const move=(e.target as HTMLElement).classList.contains("nc-box");
    const p=point(e);
    if(corner){
      p.x=box.x+(corner.endsWith("w")?box.w:0);
      p.y=box.y+(corner.startsWith("n")?box.h:0);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={...p,box,move,id:e.pointerId,startX:e.clientX,startY:e.clientY};
  }
  function update(e:PointerEvent<HTMLDivElement>){
    const d=drag.current;
    if(!d||d.id!==e.pointerId)return;
    if(Math.hypot(e.clientX-d.startX,e.clientY-d.startY)<2){set(d.box);return}
    const p=point(e);
    set(d.move?moveCrop(d.box,p.x-d.x,p.y-d.y):cropBetween(d.x,d.y,p.x,p.y));
  }
  return <dialog ref={dialog} className="nc-dialog" aria-label="裁剪图片"
    onClose={close} onKeyDown={e=>e.stopPropagation()}>
    <header><Crop/>裁剪图片
      {size&&<output>{Math.max(1,Math.round(size.w*box.w/1000))} × {Math.max(1,Math.round(size.h*box.h/1000))} 像素</output>}
    </header>
    <p>拖动四角调整范围，拖动框内移动。方向键微调，按住 Shift 调整大小。</p>
    <div className="nc-area">
      <div className="nc-image" onPointerDown={start} onPointerMove={update}
        onPointerUp={e=>{update(e);drag.current=undefined}}
        onLostPointerCapture={()=>{drag.current=undefined}}
        onPointerCancel={()=>{if(drag.current)set(drag.current.box);drag.current=undefined}}>
        <img src={src} alt="裁剪原图" draggable={false} onLoad={e=>measure({
          w:e.currentTarget.naturalWidth,h:e.currentTarget.naturalHeight
        })}/>
        <div className="nc-box" tabIndex={0} aria-label="裁剪范围"
          style={{left:box.x/10+"%",top:box.y/10+"%",width:box.w/10+"%",height:box.h/10+"%"}}
          onKeyDown={e=>{
            if(!e.key.startsWith("Arrow"))return;
            e.preventDefault();
            const dx=e.key==="ArrowLeft"?-5:e.key==="ArrowRight"?5:0;
            const dy=e.key==="ArrowUp"?-5:e.key==="ArrowDown"?5:0;
            set(e.shiftKey?cropBetween(box.x,box.y,box.x+box.w+dx,box.y+box.h+dy):moveCrop(box,dx,dy));
          }}>
          {corners.map(([k,name])=><i key={k} data-corner={k} title={"拖动"+name+"角"}/>)}
        </div>
      </div>
    </div>
    <p>仅调整显示范围。笔记、同步和导出仍含完整原图，请勿用于遮盖隐私。</p>
    <footer>
      <button onClick={()=>set(fullPhoto)}><RotateCcw/>还原全图</button>
      <span className="spacer"/>
      <button onClick={()=>dialog.current?.close()}>取消</button>
      <button className="primary" disabled={!size} onClick={()=>{
        dialog.current?.close();
        apply(box.w===1000&&box.h===1000?undefined:box);
      }}>应用裁剪</button>
    </footer>
  </dialog>;
}
