import {useEffect,useState} from "react";
import {Volume2} from "lucide-react";
import {call,native} from "./model";
import {ask} from "./PromptHost";
import {clearReadings,readAloud,stopReading,usePlayback} from "./reading";
import {getServices,localAddress,setServices,type CustomId,type CustomKind,type CustomService} from "./customServices";

export const kindInfo={
  chat:{title:"自定义 API",local:"本机问答",path:"chat/completions",hint:"问答、桌宠对话和笔记整理。支持 Chat Completions 格式。"},
  asr:{title:"转写 API",local:"本机转写",path:"audio/transcriptions",hint:"把录音转成文字。接口接收 WAV 文件和模型名，返回含 text 的 JSON。"},
  tts:{title:"语音合成 API（TTS）",local:"本机语音合成",path:"audio/speech",hint:"朗读英文句子和单词。接口接收文字、模型名和可选音色，直接返回 WAV 或 MP3。"},
};
export type ProfileEdit={kind:CustomKind; id?:CustomId};
export function CustomServiceForm({kind,existing,localOnly,locked,done,removed}:{
  kind:CustomKind;existing?:CustomService;localOnly:boolean;locked:boolean;
  done:(id:CustomId)=>void;removed:()=>void;
}){
  const info=kindInfo[kind];
  const example=(localOnly?"http://127.0.0.1:8000":"https://api.example.com")+"/v1/"+info.path;
  const [endpoint,address]=useState(existing?.endpoint??(localOnly?example:""));
  const [model,choose]=useState(existing?.model??"");
  const [label,rename]=useState(existing?.label??"");
  const [voice,select]=useState(existing?.voice??"");
  const [auto,toggle]=useState(!!existing?.auto);
  const [secret,enter]=useState("");
  const [busy,wait]=useState(false);
  const [error,warn]=useState("");
  const local=localAddress(endpoint);
  const play=usePlayback();
  const preview=play?.owner==="service-preview"?play:undefined;
  useEffect(()=>()=>stopReading("service-preview"),[]);
  const blocked=locked||busy;
  async function submit(remove=false){
    if(blocked)return;
    if(remove&&(!existing||!await ask({title:"移除这个服务？",subject:existing.label,
      message:"删除本机保存的这份配置和密钥。原来的对话保留，相关功能需要重新选择服务。",action:"移除",danger:true})))return;
    wait(true);warn("");
    try{
      const id:CustomId=existing?.id??`svc-${crypto.randomUUID().replaceAll("-","")}`;
      const input={id,kind,rev:existing?.rev??"",endpoint:endpoint.trim(),model:model.trim(),
        label:label.trim()||model.trim(),voice:voice.trim(),auto,localOnly};
      if(!remove){
        let url:URL;
        try{url=new URL(input.endpoint);}catch{throw "请填写完整的接口地址。";}
        if(localOnly&&!local)throw "请使用 127.0.0.1、localhost 或 [::1] 的本机接口。";
        if(!((local&&url.protocol==="http:")||url.protocol==="https:")||url.username||url.password||url.search||url.hash||url.pathname==="/")
          throw "请填完整的 HTTPS 接口地址，不含账号或查询参数。本机可用 HTTP。";
        if(!input.model)throw "请填写模型名称。";
        if(getServices().some(p=>p.id!==id&&p.kind===kind&&p.local===local&&p.label===input.label))
          throw "这个名称已使用，请换一个显示名称，便于分辨。";
      }
      if(native){
        const profiles=await call<CustomService[]>("custom_service",{action:remove?"remove":"save",input,key:remove?"":secret.trim()});
        setServices(profiles);
      }else{
        if(!local||kind!=="chat"||secret)throw "请在桌面版保存密钥或配置语音。网页预览只支持免密钥的本机问答。";
        const rest=getServices().filter(p=>p.id!==id);
        setServices(remove?rest:[...rest,{...input,local,rev:crypto.randomUUID()}]);
      }
      if(kind==="tts")clearReadings();
      enter("");
      if(remove)removed();
      else done(id);
    }catch(e){warn(typeof e==="string"?e:"未能保存设置，请检查服务配置。");}
    finally{wait(false);}
  }
  return <form className="sc-editor" autoComplete="off" onSubmit={e=>{e.preventDefault();void submit();}}>
    <p>{info.hint}{localOnly?" 先在对应软件里启动模型，再填入它提供的本机地址。":""}</p>
    <label>完整接口地址
      <input readOnly={!!existing} disabled={blocked} required value={endpoint} placeholder={example}
        onChange={e=>{address(e.target.value.trim());enter("");}}/>
    </label>
    <div className="sc-pair">
      <label>模型名称<input readOnly={!!existing} disabled={blocked} required placeholder="按服务中显示的模型名填写"
        value={model} onChange={e=>choose(e.target.value)}/></label>
      <label>显示名称（可选）<input disabled={blocked} value={label} placeholder="默认使用模型名" onChange={e=>rename(e.target.value)}/></label>
    </div>
    <div className={kind==="tts"?"sc-pair":undefined}>
      {kind==="tts"&&<label>音色 ID（可选）<input disabled={blocked} value={voice} placeholder="按服务要求填写" onChange={e=>select(e.target.value)}/></label>}
      <label>API 密钥<input type="password" value={secret} disabled={blocked} autoComplete="new-password"
        placeholder={existing?"留空保留原密钥":local||localOnly?"本机免密钥服务可留空":"仅为此接口保存"} onChange={e=>enter(e.target.value)}/></label>
    </div>
    {kind==="tts"&&<label className="frame-setting"><input type="checkbox" checked={auto} disabled={blocked} onChange={e=>toggle(e.target.checked)}/>
      <span>自动朗读改写句<small>启用后，英语练习会把改写后的英文自动发给此服务。</small></span></label>}
    <small>{existing?"更换地址或模型请另加服务，旧对话仍使用原配置。":native?"配置仅保存在本机。保存后，在「功能分配」选择用途。":"网页预览只在本次页面中保留免密钥的本机问答。"}
      {local&&!localOnly?" 当前是本机地址，保存后会归入「本地模型」。":!local&&!localOnly?" 使用远程接口可能产生费用。":""}</small>
    <div className="sc-actions">
      <button className="primary" disabled={blocked}>保存接口</button>
      {existing&&kind==="tts"&&<button type="button" disabled={blocked||existing.voice!==voice.trim()||!!secret}
        onClick={()=>void readAloud("service-preview","Why does the moon look different every night?",1,false,existing.id)}>
        <Volume2 size={16}/>{preview?.preparing?"准备中…":"试听"}</button>}
      {existing&&<button type="button" disabled={blocked} onClick={()=>void submit(true)}>移除服务</button>}
    </div>
    {(error||preview?.error)&&<small role="alert">{error||preview?.error}</small>}
  </form>;
}
