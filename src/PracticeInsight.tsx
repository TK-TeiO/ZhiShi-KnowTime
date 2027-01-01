import {useLayoutEffect,useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Copy,Sparkles,X} from "lucide-react";
import {askNote} from "./CollectionFiling";
import {destination,NoteServicePicker,useNoteService} from "./NoteServicePicker";
import type {MasteryRow} from "./mastery";
import {practiceBrief,reviewQuestion} from "./practiceBrief";
import "./practiceInsight.css";

type Props={
  rows:MasteryRow[];filtered:MasteryRow[];label:string;month:string;token:string;today:string;
  close:()=>void;practice:(id:string)=>void;
};

export function PracticeInsight({rows,filtered,label,month,token,today,close,practice}:Props){
  const modal=useRef<HTMLDialogElement>(null);
  const result=useRef<HTMLElement>(null),evidence=useRef<HTMLDivElement>(null),message=useRef<HTMLParagraphElement>(null);
  const [all,broaden]=useState(false);
  const [causes,include]=useState(false);
  const [question,edit]=useState(reviewQuestion);
  const [busy,lock]=useState(false);
  const [reply,answer]=useState(""),[notice,say]=useState("");
  const [source,show]=useState(0);
  const route=useNoteService(undefined,"assessment");
  const {service}=route;
  const active=useRef<AbortController|null>(null);
  const brief=useMemo(()=>practiceBrief(all?rows:filtered,today,all?"":month,question,causes,all?"范围内全部已练题":label),
    [all,rows,filtered,today,month,question,causes,label]);
  const {prompt,samples,count,issue}=brief;
  const reference=samples[source-1];
  const target=destination(service);
  const mapping=JSON.stringify(samples.map(r=>r.id));
  function stop(){
    const controller=active.current;
    active.current=null;
    controller?.abort();
  }
  useLayoutEffect(()=>{
    const dialog=modal.current!;
    dialog.showModal();
    return ()=>{stop();dialog.close()};
  },[]);
  useLayoutEffect(()=>{
    lock(false);answer("");say("");show(0);
    return stop;
  },[prompt,issue,mapping,all,causes,route.selected,target,service.model]);
  useLayoutEffect(()=>{
    const target=notice?message:source?evidence:result;
    target.current?.scrollIntoView({block:"nearest"});
  },[reply,source,notice]);
  async function send(){
    if(!prompt||active.current||route.issue)return;
    const controller=new AbortController();
    active.current=controller;
    lock(true);answer("");say("");show(0);
    try{
      const result=await askNote(prompt,service,token,controller);
      if(active.current!==controller||controller.signal.aborted||!result.trim())throw Error();
      answer(result.trim().slice(0,12000));
    }catch{
      if(active.current===controller)say(controller.signal.aborted?"等待超时，可以重试。":"未收到分析，请检查服务后重试，或复制给其他 AI。");
    }finally{
      if(active.current===controller){active.current=null;lock(false)}
    }
  }
  async function copy(){
    try{await navigator.clipboard.writeText(prompt);say("已复制预览内容，可粘贴给其他 AI。")}
    catch{say("复制失败，请展开预览手动复制。")}
  }
  return createPortal(<dialog className="insight-dialog" aria-label="AI 复盘" ref={modal}
    onCancel={e=>{e.preventDefault();close()}}>
    <div className="insight-top"><h2><Sparkles size={19}/>AI 复盘</h2>
      <button aria-label="关闭复盘" onClick={close}><X size={18}/></button></div>
    <div className="insight-scroll">
      <fieldset disabled={busy}>
        <label>分析哪些题<select value={all?"all":"selected"} onChange={e=>broaden(e.target.value==="all")}>
          <option value="selected">当前列表 · {label}</option>
          <option value="all">所选来源与考点下的全部已练题</option>
        </select></label>
        <small>汇总 {count} 道题的自评，附 {samples.length} 道样题的考点和记录。已排除仅限本机的资料。</small>
        {!all&&month&&<small>按 {month} 错题选题，逐题自评和错因只取当月。</small>}
        <label>想问什么<textarea maxLength={300} rows={2} value={question} onChange={e=>edit(e.target.value)}/></label>
        <label className="insight-option"><input type="checkbox" checked={causes} onChange={e=>include(e.target.checked)}/>
          附上错因文字（每道样题最近一条，最多 80 字）</label>
        <NoteServicePicker label="复盘服务" route={route} disabled={busy}/>
        {target&&service.provider==="api"&&<small>模型 · {service.model}</small>}
      </fieldset>
      {issue?<p role="alert">{issue}</p>:<details className="insight-preview">
        <summary>发送预览 · {prompt.length} 字符</summary><pre>{prompt}</pre>
      </details>}
      {notice&&<p role="status" ref={message}>{notice}</p>}
      {reply&&<section className="insight-result" aria-label="复盘建议" ref={result}>
        <strong>AI 建议 · 点击编号核对原题</strong>
        <p>{reply.split(/(\[[1-9]\d?\])/g).map((part,i)=>{
          const n=Number(part.slice(1,-1));
          return i%2===1&&samples[n-1]?<button key={i} aria-label={"核对第 "+n+" 题"} onClick={()=>{say("");show(n)}}>{part}</button>:part;
        })}</p>
        <label>核对记录<select value={source} onChange={e=>{say("");show(Number(e.target.value))}}>
          <option value={0}>选择样题编号</option>
          {samples.map((r,i)=><option key={r.id} value={i+1}>[{i+1}] {r.name}</option>)}
        </select></label>
        {reference&&<div className="insight-evidence" ref={evidence}>
          <b>{reference.name} · {reference.status}</b>
          <p>最近自评　{reference.history.slice(0,5).map(t=>t.day+" "+t.rating).join("　")}</p>
          <button onClick={()=>practice(reference.id)}>{reference.draft?"继续作答":"重练这题"}</button>
        </div>}
      </section>}
    </div>
    <footer>
      <small>{busy?"停止或关闭后已发出的请求仍可能计费。":"只发送预览内容，不附题干、答案或笔迹。可能计费。关闭后不保留建议，不改动进度或计划。"}</small>
      <button disabled={!prompt||busy} onClick={()=>void copy()}><Copy size={14}/>复制给其他 AI</button>
      {busy?<button onClick={()=>{stop();lock(false);say("已停止等待，已发出的请求仍可能计费。")}}>停止等待</button>:
        <button className="insight-primary" disabled={!prompt||!!route.issue} onClick={()=>void send()}>{reply?"重新分析":"确认发送并分析"}</button>}
    </footer>
  </dialog>,document.querySelector(".shell")??document.body);
}
