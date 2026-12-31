import {useEffect,useRef,useState} from "react";
import {RotateCcw,ZoomIn,ZoomOut} from "lucide-react";
import {recognizeLines} from "./textbooks";
import {areaStyle} from "./BookSelection";
import type {Area} from "./bookRef";
import "./selectionProof.css";

type Row={original:string;value:string;checked:boolean;area:Area;column:string};
type Props={image:string;title:string;existing:string;accept:(value:string)=>void;close:()=>void};
const digits=["0123456789","⁰¹²³⁴⁵⁶⁷⁸⁹","₀₁₂₃₄₅₆₇₈₉"];

// Split pixels before OCR: Windows may already have joined words across the gutter.
async function readCrop(image:string,percent:number,signal:AbortSignal){
  const bitmap=new Image();bitmap.src=image;
  await bitmap.decode();
  const w=bitmap.naturalWidth,h=bitmap.naturalHeight;
  const cut=Math.round(w*percent/100);
  const edges=percent?[0,cut,w]:[0,w];
  const rows:Row[]=[];
  for(let i=0;i<edges.length-1;i++){
    signal.throwIfAborted();
    const x=edges[i],width=edges[i+1]-x;
    if(!width)throw Error("选区太窄，请重新框选。");
    const canvas=document.createElement("canvas");
    canvas.width=width;canvas.height=h;
    canvas.getContext("2d")!.drawImage(bitmap,x,0,width,h,0,0,width,h);
    const lines=await recognizeLines(canvas,signal);
    for(const {text,area} of lines){
      rows.push({original:text,value:text,checked:true,column:percent?(i?"右栏":"左栏"):"",
        area:{...area,x:(x+area.x*width)/w,w:area.w*width/w}});
    }
  }
  return rows;
}

// Corrections stay local to this crop. Only the confirmed text leaves the dialog.
export function SelectionProof({image,title,existing,accept,close}:Props){
  const modal=useRef<HTMLDialogElement>(null);
  const [rows,change]=useState<Row[]>([]);
  const [split,setSplit]=useState(0),[preview,adjust]=useState(0);
  const [busy,reading]=useState(true);
  const drafts=useRef(new Map<number,Row[]>());
  const lastCut=useRef(50);
  function switchLayout(next:number){
    if(busy)return;
    if(!issue)drafts.current.set(split,rows);
    if(next)lastCut.current=next;
    focus(0);hint("");warn("");adjust(0);setSplit(next);
    const saved=drafts.current.get(next);
    change(saved??[]);reading(!saved);
  }
  const [focused,focus]=useState(0),[zoom,enlarge]=useState(false);
  const [issue,warn]=useState("");
  const [tip,hint]=useState("");
  const highlight=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const node=modal.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  useEffect(()=>{
    if(!busy)return;
    const ctrl=new AbortController();
    void readCrop(image,split,ctrl.signal).then(lines=>{
      if(!ctrl.signal.aborted)change(lines);
    }).catch(e=>{if(!ctrl.signal.aborted)warn(String(e))})
      .finally(()=>{if(!ctrl.signal.aborted)reading(false)});
    return ()=>ctrl.abort();
  },[image,split,busy]);
  useEffect(()=>{highlight.current?.scrollIntoView({block:"nearest",inline:"nearest"})},[focused,zoom,rows.length,split,preview]);
  useEffect(()=>{modal.current?.querySelector(".proof-copy .proof-scroll")?.scrollTo(0,0)},[split]);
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
  const disabled=busy||!!preview||!result||result.length>6000;
  const all=rows.every(r=>r.checked);
  const missing=split&&rows.length?["左栏","右栏"].find(side=>!rows.some(r=>r.column===side)):undefined;
  return <dialog ref={modal} className="tb-proof" aria-label="核对识别文字" onCancel={e=>{e.preventDefault();close()}}>
    <div className="proof-shell">
      <div className="proof-top"><strong>核对识别文字</strong><small>{title}</small></div>
      <div className="proof-columns">
        <div className="proof-source">
          <div className="proof-bar"><b>框选原图</b>
            <div className="proof-layout">
              <button disabled={busy} aria-pressed={!split&&!preview} onClick={()=>split||issue?switchLayout(0):adjust(0)}>整块</button>
              <button disabled={busy} aria-pressed={!!(preview||split)} onClick={()=>adjust(split||lastCut.current)}>{split?"调整分栏":"手动分栏"}</button>
            </div>
            <button onClick={()=>enlarge(!zoom)}>{zoom?<ZoomOut/>:<ZoomIn/>}{zoom?"适应宽度":"放大原图"}</button>
          </div>
          {!!preview&&<div className="proof-cut">
            <label>分栏线 {preview}%<input type="range" min={10} max={90} value={preview} aria-label="分栏位置"
              onChange={e=>adjust(Number(e.target.value))}/></label>
            <button onClick={()=>adjust(0)}>取消</button>
            <button className="tb-cta" onClick={()=>preview===split&&!issue?adjust(0):switchLayout(preview)}>
              {(preview===split&&!issue)||drafts.current.has(preview)?"查看分栏结果":"分栏识别"}
            </button>
          </div>}
          <div className="proof-scroll">
            <div className="proof-image" style={{width:zoom?"180%":"100%"}}>
              <img src={image} alt="识别所用的原图"/>
              {!!(preview||split)&&<div className="proof-divider" style={{left:(preview||split)+"%"}}/>}
              {!preview&&rows.map((row,i)=><button key={i} className="proof-target" tabIndex={-1}
                aria-label={"定位第 "+(i+1)+" 行"} style={areaStyle(row.area)}
                onClick={()=>modal.current?.querySelectorAll("textarea")[i]?.focus()}/>)}
              {!preview&&rows[focused]&&<div className="proof-highlight" style={areaStyle(rows[focused].area)} ref={highlight}/>}
            </div>
          </div>
          <small>{preview?"把分栏线移到两栏空隙处。右侧仍是上次结果。":split?"先读左栏，再读右栏。切回整块可继续之前的校对。":"点原图中的文字可定位到识别行。"}</small>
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
            {issue?<p role="alert">{issue}</p>:busy?<p role="status">{split?"正在逐栏识别…":"正在识别选区…"}</p>:
              !rows.length?<p role="status">没有识别到文字。可保留题图，或回到摘录手动填写。</p>:
              missing?<p role="alert">{missing}未识别到文字，请检查分栏位置或手动补充。</p>:null}
            {rows.map((r,i)=><div key={i} className="proof-row" data-active={i===focused} onFocus={()=>{if(focused!==i)hint("");focus(i)}}>
              <label><input type="checkbox" aria-label={"选取第 "+(i+1)+" 行"} checked={r.checked} onChange={e=>update(i,{checked:e.target.checked})}/>{r.column}{i+1}</label>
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
