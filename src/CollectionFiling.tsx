import { createPortal } from "react-dom";
import { pieceFor } from "./excerpts";
import { checkSecrets } from "./quickIntake";
import type { StudyDocument } from "./studyPages";
import { useContext, useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Sparkles, X } from "lucide-react";
import { call, native } from "./model";
import { serviceArgs, type ServiceConfig } from "./serviceConfig";
import { refileText, collectionSample, filingPrompt, withFiling } from "./collectionAI";
import type { Intake } from "./noteIntake";

import { NoteRoutes, NoteServicePicker, destination, noteService, pinnedProvider, rememberFiling, savedFiling, useNoteService, type FilingChoice, type NoteProvider } from "./NoteServicePicker";
import { filingCatalog, resolveSection } from "./sectionMatch";
import type { FilingRule } from "./noteFiling";
import type { Entry } from "./model";

export async function classify(input:Intake,service:ServiceConfig,token:string,controller:AbortController) {
  const sample=collectionSample(input);
  if(!/[\p{L}\p{N}]/u.test(sample) || !destination(service)) throw Error("无法归档");
  const reply=await askNote(filingPrompt(sample),service,token,controller);
  return withFiling(input,reply);
}

export async function askNote(prompt:string,service:ServiceConfig,token:string,controller:AbortController,image=""){
  const progress=native ? new Channel<unknown>() : undefined;
  if(progress) progress.onmessage=()=>{};
  const {signal}=controller;
  const stop=()=>{
    if(progress) void call("stop_codex",{requestId:progress.id}).catch(()=>{});
  };
  signal.addEventListener("abort",stop,{once:true});
  let cancel:()=>void;
  const stopped=new Promise<never>((_,reject)=>{cancel=()=>reject(Error("已停止"))});
  signal.addEventListener("abort",cancel!,{once:true});
  const timer=window.setTimeout(()=>controller.abort(),90000);
  try {
    const reply=await Promise.race([
      call<string>("ask",{...serviceArgs("chat",service,token),prompt,image,
        ...(progress ? {progress} : {signal,receive:()=>{}})}),
      stopped,
    ]);
    return reply;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort",stop);
    signal.removeEventListener("abort",cancel!);
  }
}

type SelectFiling=(choice:FilingChoice, selected:NoteProvider, service:ServiceConfig)=>void;

export function FilingDialog({choice,preview,choose,close,localOnce}:{
  choice?:FilingChoice;preview?:string;choose:SelectFiling;close:()=>void;localOnce?:()=>void;
}) {
  const box=useRef<HTMLDialogElement>(null);
  const route=useNoteService(pinnedProvider());
  useEffect(()=>{const el=box.current!;el.showModal();return ()=>el.close();},[]);
  return <dialog ref={box} className="zs-inbox zs-filing" aria-label="收藏归档方式" onCancel={close}>
    <header><Sparkles/><strong>收藏归档</strong><button aria-label="关闭归档方式" onClick={close}><X/></button></header>
    <div className="zs-inbox-body">
      {localOnce&&<button className="zs-local-once" onClick={localOnce}>
        本次收藏仅本机分类 <small>不调用 AI · Shift + 点击收藏回答</small>
      </button>}
      {preview && <div className="zs-sample">{preview}</div>}
      <NoteServicePicker route={route} label="归档服务"/>
      <p>启用后，只把本次收藏的文字发给所选服务，长文抽取首、中、尾。可能消耗模型额度。</p>
      <p>知时在本机匹配已有分区，找不到合适的才新建。不会把笔记目录发给模型。</p>
      <small>{choice==="local"?"当前仅在本机分类。":choice==="ai"?"当前已启用 AI 归档。":""}选择保存在本机，不改变对话模型。</small>
    </div>
    <footer><button onClick={()=>choose("local",route.selected,route.service)}>仅本机分类</button>
      <button className="primary" disabled={!!route.issue} onClick={()=>choose("ai",route.selected,route.service)}>{preview?"收藏并启用 AI 归档":"启用 AI 归档"}</button></footer>
  </dialog>;
}

export function FilingSettings(){
  const routes=useContext(NoteRoutes);
  const [open,show]=useState(false);
  const [message,tell]=useState("");
  const [choice,set]=useState<FilingChoice>();
  const selected=pinnedProvider();
  const service=noteService(routes,selected);
  useEffect(()=>{
    let live=true;
    savedFiling(service).then(next=>{if(live)set(next);});
    return ()=>{live=false;};
  },[service.provider,service.endpoint,service.model,open]);
  const choose:SelectFiling=async (mode,id,target)=>{
    try{
      await rememberFiling(mode,id,target);
      set(mode);tell("");show(false);
    }catch{show(false);tell("无法保存归档设置，请检查本机存储。");}
  };
  return <section className="ai-service zs-filing-config">
    <div className="ai-heading"><Sparkles/><h2>收藏归档</h2>
      <button onClick={()=>show(true)}>选择归档服务</button>
    </div>
    <p>{message || (choice==="local"?"仅本机分类":choice==="ai"?
      (selected==="follow"?"跟随当前问答 · ":selected==="default"?"跟随默认 · ":"固定使用 ")+destination(service):"收藏回答默认在本机分类")}</p>
    <p>可单独指定服务。优先复用本机已有分区，不影响知识问答和桌宠。</p>
    {open && <FilingDialog choice={choice} choose={choose} close={()=>show(false)}/>}
  </section>;
}

export type FilingService = {service:ServiceConfig; token:string};
export function RefileExcerpt({route,doc,apply,id,books,rules,sections,disabled}:{
  disabled:boolean;
  id:string; books:ReadonlyMap<string,Entry>; rules:FilingRule[]; sections:string[];
  route:FilingService; doc:StudyDocument; apply:(metadata:Pick<StudyDocument,"title"|"section"|"tags">)=>void;
}){
  const box=useRef<HTMLDialogElement>(null);
  const running=useRef<AbortController | undefined>(undefined);
  const [suggestion,set]=useState<Intake>();
  const [error,warn]=useState("");
  const [busy,spin]=useState(false);
  const provider=useNoteService(pinnedProvider());
  const [proposed,propose]=useState("");
  const [match,explain]=useState("");
  function reset(){
    running.current?.abort();running.current=undefined;
    set(undefined);warn("");spin(false);
  }
  useEffect(()=>()=>running.current?.abort(),[]);
  async function review(){
    if(running.current)return;
    const controller=new AbortController();
    running.current=controller;spin(true);warn("");
    try{
      const pieces=doc.pages.map(p=>{
        const text=[p.question,refileText(p.answer)].filter(Boolean).join("\n");
        checkSecrets(text);
        return pieceFor(text,"其他网页");
      });
      const catalog=filingCatalog([...books.values()],id);
      const input={title:"",category:"",tags:[],pieces};
      const next=await classify(input,provider.service,route.token,controller);
      if(running.current===controller){
        const resolved=resolveSection(catalog,next,rules,collectionSample(input));
        explain(resolved.reason);
        propose(resolved.section);
        set({...next,category:resolved.section});
      }
    }catch{
      if(running.current===controller)warn("未能生成建议。请检查文字中是否有密钥、模型配置和网络，原笔记未修改。");
    }finally{
      if(running.current===controller){running.current=undefined;spin(false);}
    }
  }
  return <>
    <button disabled={disabled} onClick={()=>{provider.select(pinnedProvider());box.current?.showModal();}}><Sparkles/>AI 重新归档</button>
    {createPortal(<dialog className="zs-inbox zs-filing" aria-label="AI 重新归档" ref={box} onClose={reset}>
      <header><Sparkles/><strong>AI 重新归档</strong><button aria-label="关闭重新归档" onClick={()=>box.current?.close()}><X/></button></header>
      <div className="zs-inbox-body">
        <div className="zs-sample">{doc.title}<br/>{doc.section || "未分类"}</div>
        {suggestion ? <>
          <strong>建议标题　{suggestion.title}</strong>
          <div className="zs-model"><label><span>目标分区</span>
            <select aria-label="目标分区" value={suggestion.category}
              onChange={e=>{set({...suggestion,category:e.target.value});explain("已手动选择分区");}}>
              {[...new Set([proposed,...sections])].map(path=>
                <option key={path} value={path}>{path}</option>)}
            </select>
          </label><small>{match}</small></div>
          <p>新标签　{suggestion.tags.map(t=>"#"+t).join("　")}</p>
          <p>应用会替换标题、分区和笔记标签。点「应用建议」后自动保存，可按 Ctrl+Z 撤销。</p>
        </> : <>
          <NoteServicePicker route={provider} label="本次归档服务" disabled={busy}/>
          <p>只发送这篇笔记各页的问答文字，长文抽取首、中、尾。目录仅在本机匹配，优先沿用已有分区。</p>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer><button onClick={()=>box.current?.close()}>取消</button>
        {suggestion ? <button className="primary" onClick={()=>{
          apply({title:suggestion.title,tags:suggestion.tags,section:suggestion.category});box.current?.close();
        }}>应用建议</button> : <button className="primary" disabled={!!provider.issue||busy} onClick={review}>{busy?"正在归档…":"发送并预览"}</button>}
      </footer>
    </dialog>,document.querySelector(".shell")||document.body)}
  </>;
}
