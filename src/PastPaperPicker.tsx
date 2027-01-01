import {useLayoutEffect,useRef,useState} from "react";
import {Download,FileInput} from "lucide-react";
import {files,label,paperBank,subjects,years} from "./pastPapers";
import type {Bank} from "./questionBank";

export function PastPaperPicker({disabled,preview}:{disabled:boolean;preview:(bank:Bank)=>void}){
  const [subject,select]=useState("english1"),[year,choose]=useState(2026);
  const [progress,say]=useState(""),[error,warn]=useState(""),[copied,mark]=useState("");
  const job=useRef<AbortController|null>(null);
  const list=files(subject,year);
  const volume=(list.reduce((n,f)=>n+f.size,0)/1048576).toFixed(1);
  const busy=disabled||!!progress;
  useLayoutEffect(()=>{
    if(disabled)say("");
    return ()=>{job.current?.abort();job.current=null};
  },[disabled]);
  function reset(){warn("");mark("")}
  async function prepare(local?:File[]){
    if(disabled||job.current)return;
    reset();
    const active=new AbortController();
    job.current=active;
    try{
      const bank=await paperBank(subject,year,active.signal,s=>{if(!active.signal.aborted)say(s)},local);
      if(!active.signal.aborted)preview(bank);
    }catch(e){
      if(!active.signal.aborted)warn(typeof e==="string"?e:e instanceof Error?e.message:"整理失败，请检查原资料后重试。");
    }finally{
      if(job.current===active){job.current=null;say("")}
    }
  }
  return <details className="qb-panel" style={{marginBottom:14}}>
    <summary style={{cursor:"pointer"}}><strong>历年真题 · 选科下载</strong>　英语、政治、数学、408</summary>
    <div className="qb-line">
      <label>科目<select aria-label="真题科目" disabled={busy} value={subject} onChange={e=>{
        const next=e.target.value;select(next);if(!years(next).includes(year))choose(2026);reset();
      }}>{Object.entries(subjects).map(([key,name])=><option value={key} key={key}>{name}{key==="english1"?"及早期统考":""}</option>)}</select></label>
      <label>年份<select aria-label="真题年份" disabled={busy} value={year} onChange={e=>{choose(Number(e.target.value));reset()}}>
        {years(subject).map(y=><option key={y} value={y}>{y}{y===2027?" · 回忆版":""}</option>)}</select></label>
      <button className="tb-cta" disabled={busy} onClick={()=>void prepare()}><Download/>下载真题并预览</button>
      {progress&&<button onClick={()=>{job.current?.abort();job.current=null;say("");warn("已取消整理。正在传输的文件可能仍会下载完毕，结果将丢弃。")}}>取消整理</button>}
    </div>
    <p>将从 GitHub 上的 CHNragdoll/anki-pipeline 下载{year===2027?(subject==="cs408"?"单科压缩包":"五科合包"):"该科历年试卷和答案合集"}（约 {volume} MiB），仅整理「{label(subject,year)} · {year}」。确认安装前不写入题库。</p>
    <p>第三方重排，答案仅供参考，主观题请自行核对。请遵守原资料使用条件，未经授权请勿转发。整理在本机完成，不调用 AI。</p>
    <details><summary style={{cursor:"pointer"}}>已有原文件或下载失败？从本机选择</summary>
      <p>可复制下列地址到浏览器下载，保留文件原名。{list.length===2?"请同时选中两份 PDF，可重复用于其他年份。":"请选择原 ZIP，无需解压。"}</p>
      {list.map(f=><div className="qb-line" key={f.name}>{f.name}<button disabled={busy} onClick={async()=>{
        try{await navigator.clipboard.writeText(f.link);mark(f.name)}catch{warn("请手动复制下载地址："+f.link)}
      }}>{copied===f.name?"已复制":"复制下载地址"}</button></div>)}
      <label className="qb-file"><FileInput/>选择原文件<input type="file" aria-label="选择真题原文件" disabled={busy} multiple={list.length>1} accept={year===2027?".zip":".pdf"} onChange={e=>{
        const chosen=Array.from(e.target.files??[]);e.target.value="";if(chosen.length)void prepare(chosen);
      }}/></label>
    </details>
    {progress&&<p role="status">{progress}</p>}
    {error&&<p role="alert" style={{overflowWrap:"anywhere"}}>{error}</p>}
  </details>;
}
