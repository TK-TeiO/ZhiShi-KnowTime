import { createPortal } from "react-dom";
import { pieceFor } from "./excerpts";
import { checkSecrets } from "./quickIntake";
import type { StudyDocument } from "./studyPages";
import { useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Sparkles, X } from "lucide-react";
import { call, native } from "./model";
import { serviceName, serviceArgs, type ServiceConfig } from "./serviceConfig";
import { collectionSample, filingPrompt, withFiling } from "./collectionAI";
import type { Intake } from "./noteIntake";

export function filingDestination(service:ServiceConfig) {
  const name=serviceName(service.provider,service);
  if(service.provider==="api") {
    try {
      const url=new URL(service.endpoint);
      if(!service.model.trim() || url.username || url.password || !["http:","https:"].includes(url.protocol)) return "";
      return name+" · "+url.host;
    } catch {return "";}
  }
  return ["codex","deepseek"].includes(service.provider) ? name : "";
}

export async function classify(input:Intake,service:ServiceConfig,token:string,controller:AbortController) {
  const sample=collectionSample(input);
  if(!/[\p{L}\p{N}]/u.test(sample) || !filingDestination(service)) throw Error("无法归档");
  const progress=native ? new Channel<unknown>() : undefined;
  if(progress) progress.onmessage=()=>{};
  const {signal}=controller;
  const stop=()=>{
    if(progress) void call("stop_codex",{requestId:progress.id}).catch(()=>{});
  };
  signal.addEventListener("abort",stop,{once:true});
  const timer=window.setTimeout(()=>controller.abort(),90000);
  try {
    const reply=await Promise.race([
      call<string>("ask",{...serviceArgs("chat",service,token),prompt:filingPrompt(sample),image:"",
        ...(progress ? {progress} : {signal,receive:()=>{}})}),
      new Promise<never>((_,reject)=>signal.addEventListener("abort",()=>reject(Error("已停止")),{once:true})),
    ]);
    return withFiling(input,reply);
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort",stop);
  }
}

export type FilingChoice="ai"|"local";
export function FilingDialog({destination,choice,preview,choose,close}:{
  destination:string;choice?:FilingChoice;preview?:string;choose:(choice:FilingChoice)=>void;close:()=>void;
}) {
  const box=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=box.current!;el.showModal();return ()=>el.close();},[]);
  return <dialog ref={box} className="zs-inbox zs-filing" aria-label="收藏归档方式" onCancel={close}>
    <header><Sparkles/><strong>收藏后如何归档？</strong><button aria-label="关闭归档方式" onClick={close}><X/></button></header>
    <div className="zs-inbox-body">
      {preview && <div className="zs-sample">{preview}</div>}
      <strong>{destination || "请先在内置问答中配置模型"}</strong>
      <p>启用后，每次收藏会把这次摘录的文字发给上面的服务，生成标题、分区和标签。长文选取首、中、尾，笔记仍保存完整原文。可能消耗模型额度。</p>
      <p>仅本机分类会使用关键词。选择会记在本机，可在收藏旁的下拉菜单中更改。{choice && "当前使用"+(choice==="ai"?" AI 归档。":"本机分类。")}</p>
    </div>
    <footer><button onClick={()=>choose("local")}>仅本机分类</button>
      <button className="primary" disabled={!destination} onClick={()=>choose("ai")}>{preview?"收藏并启用 AI 归档":"启用 AI 归档"}</button></footer>
  </dialog>;
}

export type FilingService = {service:ServiceConfig; token:string};
export function RefileExcerpt({route,doc,apply}:{
  route:FilingService; doc:StudyDocument; apply:(metadata:Pick<StudyDocument,"title"|"section"|"tags">)=>void;
}){
  const box=useRef<HTMLDialogElement>(null);
  const running=useRef<AbortController | undefined>(undefined);
  const [suggestion,set]=useState<Intake>();
  const [error,warn]=useState("");
  const [busy,spin]=useState(false);
  const destination=filingDestination(route.service);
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
        const text=[p.question,p.answer].filter(Boolean).join("\n");
        checkSecrets(text);
        return pieceFor(text,"其他网页");
      });
      const next=await classify({title:"",category:"",tags:[],pieces},route.service,route.token,controller);
      if(running.current===controller)set(next);
    }catch{
      if(running.current===controller)warn("未能生成建议。请检查文字中是否有密钥、模型配置和网络，原笔记未修改。");
    }finally{
      if(running.current===controller){running.current=undefined;spin(false);}
    }
  }
  return <>
    <button onClick={()=>box.current?.showModal()}><Sparkles/>AI 重新归档</button>
    {createPortal(<dialog className="zs-inbox zs-filing" aria-label="AI 重新归档" ref={box} onClose={reset}>
      <header><Sparkles/><strong>AI 重新归档</strong><button aria-label="关闭重新归档" onClick={()=>box.current?.close()}><X/></button></header>
      <div className="zs-inbox-body">
        <div className="zs-sample">{doc.title}<br/>{doc.section || "未分类"}</div>
        {suggestion ? <>
          <strong>建议标题　{suggestion.title}</strong>
          <p>新分区　{suggestion.category}</p>
          <p>新标签　{suggestion.tags.map(t=>"#"+t).join("　")}</p>
          <p>应用会替换标题、分区和笔记标签。核对后点「保存修改」才会写入。</p>
        </> : <p>{destination ? "只将当前笔记各页的问答文字发送给 "+destination+"，长文抽取首、中、尾。图片不发送，正文保持原样。":"请先在内置问答中配置模型。"}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer><button onClick={()=>box.current?.close()}>取消</button>
        {suggestion ? <button className="primary" onClick={()=>{
          apply({title:suggestion.title,tags:suggestion.tags,section:suggestion.category});box.current?.close();
        }}>应用建议</button> : <button className="primary" disabled={!destination||busy} onClick={review}>{busy?"正在归档…":"发送并预览"}</button>}
      </footer>
    </dialog>,document.querySelector(".shell")||document.body)}
  </>;
}
