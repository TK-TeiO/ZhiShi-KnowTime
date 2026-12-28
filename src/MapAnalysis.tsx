import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Sparkles, X } from "lucide-react";
import { askNote } from "./CollectionFiling";
import { NoteServicePicker, useNoteService } from "./NoteServicePicker";
import { mapSources, relationPlan, type Relation } from "./mapAI";
import { pairKey, type Graph } from "./sectionMap";

export function MapAnalysis({g,token,apply,close}:{g:Graph;token:string;apply:(v:Relation[])=>void;close:()=>void}){
  const box=useRef<HTMLDialogElement>(null), active=useRef<AbortController|null>(null);
  const route=useNoteService();
  const [include,allow]=useState(false);
  const [result,show]=useState<(Relation&{keep:boolean})[]>();
  const [problem,warn]=useState("");
  const [step,progress]=useState(0);
  const all=useMemo(()=>mapSources(g),[g]);
  const privateCount=all.filter(n=>n.restricted&&n.body).length;
  const plan=useMemo(()=>relationPlan(all,include),[all,include]);
  const chosen=result?.filter(l=>l.keep&&l.label.trim());
  useEffect(()=>{
    const el=box.current!;
    el.showModal();
    return ()=>{active.current?.abort();active.current=null;el.close()};
  },[]);
  useEffect(()=>{active.current?.abort();active.current=null;progress(0);show(undefined);warn("")},[g]);
  async function run(){
    if(active.current)return;
    const job=new AbortController();
    active.current=job;warn("");progress(1);
    let count=0;
    try{
      const rows=await plan.generate(async prompt=>{
        if(job.signal.aborted)throw Error();
        progress(++count);
        try{return await askNote(prompt,route.service,token,job)}
        catch{throw Error("生成中断或服务未响应，请核对配置、网络和额度。")}
      });
      if(active.current===job)show(rows.map(r=>({...r,keep:true})));
    }catch(e){
      if(active.current===job)warn(e instanceof Error?e.message:"生成失败，原图未变。");
    }finally{if(active.current===job){active.current=null;progress(0)}}
  }
  return createPortal(<dialog className="zs-inbox zs-filing sm-analyze" aria-label="AI 生成导图" ref={box}
    onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><Sparkles/><strong>AI 生成导图 · {g.root.title}</strong><button aria-label="关闭生成窗口" onClick={close}><X/></button></header>
    <div className="zs-inbox-body">
      {!result?<><NoteServicePicker route={route} label="导图服务" disabled={!!step}/>
        {!!privateCount&&<label className="sm-permit"><input type="checkbox" disabled={!!step} checked={include} onChange={e=>allow(e.target.checked)}/>
          本次也允许发送 {privateCount} 篇本机摘录的文字</label>}
        <p>将向所选服务发送本分区及下级分区的标题、正文、问答、知识点和便签文字。图片、手绘和交互程序不发送。可能消耗模型额度。</p>
        <details><summary>发送 {plan.sources.length} / {all.length} 篇 · {plan.sources.length>=2?plan.count:0} 次请求</summary>
          {plan.sources.map(s=><p key={s.id}>{s.title} · {s.body.length} 字</p>)}
        </details>
        {all.some(n=>!n.body)&&<small>缺少可分析文字的笔记会跳过。</small>}
        {plan.sources.length<2&&<p>至少需要两篇允许分析的文字笔记。</p>}
        {!!step&&<p role="status">正在提取知识关系 · {step} / {plan.count}</p>}
        {problem&&<p role="alert">{problem}</p>}</>:<>
        <p>{result.length?"核对方向和依据，可修改连线文字。应用后保留手动布局，更新选中笔记对的关系。":"没有找到证据充分的关联，原图保持不变。"}</p>
        {result.map((r,i)=>{
          const revise=(v:Partial<typeof r>)=>show(result.map((l,j)=>i===j?{...l,...v}:l));
          return <div key={pairKey(r.a,r.b)} className="sm-suggest">
            <label><input type="checkbox" checked={r.keep} onChange={e=>revise({keep:e.target.checked})}/>
              {g.nodes.get(r.a)?.title} → {g.nodes.get(r.b)?.title}</label>
            <input aria-label={"关系文字 "+(i+1)} maxLength={24} value={r.label} onChange={e=>revise({label:e.target.value})}/>
            <small>{r.reason}</small>
          </div>
        })}
      </>}
    </div>
    <footer>
      <button onClick={close}>{step?"停止生成":"取消"}</button>
      {result?<><button onClick={()=>show(undefined)}>重新选择</button>
        <button className="primary" disabled={!chosen?.length} onClick={()=>apply(chosen!.map(({a,b,label,reason})=>({a,b,label:label.trim(),reason})))}>
          应用 {chosen?.length} 条关联</button></>:
        <button className="primary" disabled={!!step||!!route.issue||plan.sources.length<2} onClick={run}>发送并生成</button>}
    </footer>
  </dialog>,document.querySelector(".shell")??document.body);
}