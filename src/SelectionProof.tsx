import {useEffect,useRef,useState} from "react";
import {RotateCcw,ZoomIn,ZoomOut} from "lucide-react";
import {recognizeLines} from "./textbooks";
import {areaStyle} from "./BookSelection";
import type {Area} from "./bookRef";
import "./selectionProof.css";

type Row={original:string;value:string;checked:boolean;area:Area};
type Props={image:string;title:string;existing:string;accept:(value:string)=>void;close:()=>void};
const digits=["0123456789","⁰¹²³⁴⁵⁶⁷⁸⁹","₀₁₂₃₄₅₆₇₈₉"];

// Corrections stay local to this crop. Only the confirmed text leaves the dialog.
export function SelectionProof({image,title,existing,accept,close}:Props){
  const modal=useRef<HTMLDialogElement>(null);
  const [rows,change]=useState<Row[]>([]);
  const [focused,focus]=useState(0),[zoom,enlarge]=useState(false);
  const [issue,warn]=useState("");
  const [tip,hint]=useState("");
  const highlight=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const node=modal.current!,ctrl=new AbortController();
    node.showModal();
    async function read(){
      const bitmap=new Image();bitmap.src=image;
      await bitmap.decode();
      ctrl.signal.throwIfAborted();
      const canvas=document.createElement("canvas");
      canvas.width=bitmap.width;canvas.height=bitmap.height;
      canvas.getContext("2d")!.drawImage(bitmap,0,0);
      const lines=await recognizeLines(canvas,ctrl.signal);
      if(ctrl.signal.aborted)return;
      if(!lines.length)warn("没有识别到文字。可保留题图，或回到摘录手动填写。");
      change(lines.map(({text,area})=>({original:text,value:text,area,checked:true})));
    }
    void read().catch(e=>{if(!ctrl.signal.aborted)warn(String(e))});
    return ()=>{ctrl.abort();node.close()};
  },[image]);
  useEffect(()=>{highlight.current?.scrollIntoView({block:"nearest",inline:"nearest"})},[focused,zoom,rows.length]);
  const update=(i:number,fields:Partial<Row>)=>change(list=>list.map((r,j)=>i===j?{...r,...fields}:r));
  function insert(symbol:string,mode?:number){
    const box=modal.current?.querySelectorAll("textarea")[focused];
    if(!box)return;
    const {selectionStart:a,selectionEnd:b,value}=box;
    let replacement=symbol;
    if(mode!==undefined){
      const selected=Array.from(value.slice(a,b));
      const positions=selected.map(c=>Math.max(...digits.map(s=>s.indexOf(c))));
      if(!positions.length||positions.some(i=>i<0)){
        hint("请先在第 "+(focused+1)+" 行选中要转换的数字。");
        box.focus();return;
      }
      replacement=positions.map(i=>digits[mode][i]).join("");
    }
    hint("");
    update(focused,{value:value.slice(0,a)+replacement+value.slice(b)});
    box.focus();
    requestAnimationFrame(()=>box.setSelectionRange(mode===undefined?a+replacement.length:a,a+replacement.length));
  }
  const selected=rows.filter(r=>r.checked&&r.value.trim());
  const result=selected.map(r=>r.value.trim()).join("\n");
  const appended=existing+(existing.endsWith("\n")?"":"\n")+result;
  const disabled=!result||result.length>6000;
  const all=rows.every(r=>r.checked);
  return <dialog ref={modal} className="tb-proof" aria-label="核对识别文字" onCancel={e=>{e.preventDefault();close()}}>
    <div className="proof-shell">
      <div className="proof-top"><strong>核对识别文字</strong><small>{title}</small></div>
      <div className="proof-columns">
        <div className="proof-source">
          <div className="proof-bar"><b>框选原图</b>
            <button onClick={()=>enlarge(!zoom)}>{zoom?<ZoomOut/>:<ZoomIn/>}{zoom?"适应宽度":"放大原图"}</button>
          </div>
          <div className="proof-scroll">
            <div className="proof-image" style={{width:zoom?"180%":"100%"}}>
              <img src={image} alt="识别所用的原图"/>
              {rows[focused]&&<div className="proof-highlight" style={areaStyle(rows[focused].area)} ref={highlight}/>}
            </div>
          </div>
        </div>
        <div className="proof-copy">
          <div className="proof-bar"><b>Windows 本机识别</b>
            {!!rows.length&&<button onClick={()=>change(rows.map(r=>({...r,checked:!all})))}>{all?"取消全选":"全选"}</button>}
          </div>
          <p>点文字对照原图，选中数字可改上下标。仅写入勾选的文字，原图完整保留。</p>
          {!!rows.length&&<div className="proof-symbols" role="group" aria-label="公式校正" onMouseDown={e=>e.preventDefault()}>
            {[["上标",1],["下标",2],["普通",0]].map(([name,mode])=><button key={name} onClick={()=>insert("",Number(mode))}>{name}</button>)}
            {[".","×","÷","≤","≥","≠","±"].map(s=><button key={s} onClick={()=>insert(s)}>{s}</button>)}
          </div>}
          {tip&&<small role="status">{tip}</small>}
          <div className="proof-scroll">
            {issue?<p role="alert">{issue}</p>:!rows.length?<p role="status">正在识别选区…</p>:null}
            {rows.map((r,i)=><div key={i} className="proof-row" data-active={i===focused} onFocus={()=>{if(focused!==i)hint("");focus(i)}}>
              <label><input type="checkbox" aria-label={"选取第 "+(i+1)+" 行"} checked={r.checked} onChange={e=>update(i,{checked:e.target.checked})}/>{i+1}</label>
              <textarea aria-label={"识别第 "+(i+1)+" 行"} rows={1} value={r.value} spellCheck={false}
                onSelect={()=>hint("")} onChange={e=>update(i,{value:e.target.value})}/>
              {r.value!==r.original&&<button title="恢复本行识别结果" aria-label={"恢复第 "+(i+1)+" 行"} onClick={()=>update(i,{value:r.original})}><RotateCcw/></button>}
            </div>)}
          </div>
        </div>
      </div>
      <div className="proof-actions">
        <small>{selected.length} 行 · {result.length} / 6000 字{result.length>6000?"，请减少勾选":existing&&appended.length>6000?"，追加会超限":""}</small>
        <button onClick={close}>忽略</button>
        {existing&&<button disabled={disabled} onClick={()=>accept(result)}>替换摘录文字</button>}
        <button className="tb-cta" disabled={disabled||!!existing&&appended.length>6000}
          onClick={()=>accept(existing?appended:result)}>{existing?"追加到摘录":"写入摘录"}</button>
      </div>
    </div>
  </dialog>;
}
