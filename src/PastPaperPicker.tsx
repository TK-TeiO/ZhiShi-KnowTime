import {useLayoutEffect,useRef,useState} from "react";
import {Download,FileInput} from "lucide-react";
import {subjects,subjectYears} from "./pastSubject";
import {subjectFiles,prepareSubject,years} from "./pastPapers";
import type {Bank} from "./questionBank";

export function PastPaperPicker({disabled,banks,preview}:{disabled:boolean;banks:Pick<Bank,"id">[];preview:(banks:Bank[])=>void}){
  const [subject,select]=useState("cs408");
  const [progress,say]=useState(""),[error,warn]=useState(""),[copied,mark]=useState("");
  const job=useRef<AbortController|null>(null);
  const all=years(subject),missing=subjectYears(subject,all,banks);
  const list=subjectFiles(subject,missing);
  const installed=all.length-missing.length;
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
      const bank=await prepareSubject(subject,missing,active.signal,s=>{if(!active.signal.aborted)say(s)},local);
      if(!active.signal.aborted)preview(bank);
    }catch(e){
      if(!active.signal.aborted)warn(typeof e==="string"?e:e instanceof Error?e.message:"整理失败，请检查原资料后重试。");
    }finally{
      if(job.current===active){job.current=null;say("")}
    }
  }
  return <details className="qb-panel" style={{marginBottom:14}}>
    <summary style={{cursor:"pointer"}}><strong>历年真题 · 选科下载</strong>　一次安装一科，练习时再选年份</summary>
    <div className="qb-subjects" role="group" aria-label="真题科目">
      {Object.entries(subjects).map(([key,name])=>{
        const range=years(key),left=subjectYears(key,range,banks).length;
        return <button key={key} disabled={busy} aria-pressed={key===subject} onClick={()=>{select(key);reset()}}>
          <b>{name}</b><span>{range.at(-1)}–{range[0]} · {left===0?"已装齐":left<range.length?"缺 "+left+" 年":range.length+" 年"}</span>
        </button>;
      })}
    </div>
    {!!missing.length?<><div className="qb-line">
      <button className="tb-cta" disabled={busy} onClick={()=>void prepare()}><Download/>{installed?"补齐缺少年份并预览":"整科下载并预览"}</button>
      <span>{subjects[subject]} · {missing.length} 个年份 · 约 {volume} MiB</span>
      {progress&&<button onClick={()=>{job.current?.abort();job.current=null;say("");warn("已取消整理。正在传输的文件可能仍会下载完毕，结果将丢弃。")}}>取消整理</button>}
    </div>
    {progress&&<p role="status">{progress}</p>}
    {error&&<p role="alert" style={{overflowWrap:"anywhere"}}>{error}</p>}
    <p>{installed?"跳过已装的 "+installed+" 个年份，保留原有题面和进度。":""}确认安装前不写入题库。已从其他渠道导入合订版的用户无需重复安装。</p>
    <p>从 GitHub 上的 CHNragdoll/anki-pipeline 获取{list.length>1?"历年试卷与答案合集":""}{list.length===3?"及":""}{missing.includes(2027)?subject==="cs408"?"2027 单科包":"2027 公共课合包":""}，仅在本机整理所选科目，不调用 AI。</p>
    <details><summary style={{cursor:"pointer"}}>已有原文件或下载失败？从本机选择</summary>
      <p>将下列文件下载到同一目录，保留原名，一次选中全部 {list.length} 份文件。压缩包无需解压。</p>
      {list.map(f=><div className="qb-line" key={f.name}>{f.name}<button disabled={busy} onClick={async()=>{
        try{await navigator.clipboard.writeText(f.link);mark(f.name)}catch{warn("请手动复制下载地址："+f.link)}
      }}>{copied===f.name?"已复制":"复制下载地址"}</button></div>)}
      <label className="qb-file"><FileInput/>选择原文件<input type="file" aria-label="选择真题原文件" disabled={busy} multiple={list.length>1} accept=".zip,.pdf" onChange={e=>{
        const chosen=Array.from(e.target.files??[]);e.target.value="";if(chosen.length)void prepare(chosen);
      }}/></label>
    </details></>:<p role="status">{subjects[subject]} 已装齐 {all.length} 个年份，可在「我的题库」按年练习。</p>}
    <p>{subject==="english1"?"2010 年前为英语统考。":""}2027 年为回忆版。题图采用四级灰度，客观题答案仅供参考，主观题请自行核对。请遵守原资料使用条件，未经授权请勿转发。</p>
  </details>;
}
