import {useEffect, useRef, useState, type ReactNode} from "react";
import {
  AudioLines, Cloud, Headphones, MessageCircle, Mic, Monitor, Settings2,
  Square, Volume2, Wifi, X, type LucideIcon,
} from "lucide-react";
import {call} from "./model";
import {ask} from "./PromptHost";
import {Dictation, type SpeechProfile} from "./Dictation";
import {customLabel, customService, isCustom, type CustomKind, type CustomService} from "./customServices";
import {kindInfo} from "./CustomServiceForm";
import {readAloud, stopReading, usePlayback} from "./reading";

const symbols={chat:MessageCircle,asr:Mic,tts:Headphones};
const kindNames={chat:"问答",asr:"转写",tts:"朗读"};
export type StateTone="idle"|"busy"|"ok"|"bad";
export function RowState({tone="idle",children}:{tone?:StateTone;children:ReactNode}){
  return <span className={"svc-state svc-"+tone}><i/>{children}</span>;
}

export function ServiceRow({icon:Icon,kind,name,description,usage,status,actions,manage,accent=false,children}:{
  icon?:LucideIcon;kind:CustomKind;name:string;description:string;usage:string;
  status:ReactNode;actions?:ReactNode;manage?:()=>void;accent?:boolean;children?:ReactNode;
}){
  const Symbol=Icon??symbols[kind];
  const title=<><span className={"svc-symbol svc-"+kind}><Symbol size={19}/></span>
    <span className="svc-titles"><strong>{name}</strong><small>{description}</small></span></>;
  return <div className={"svc-line"+(accent?" svc-new":"")} data-kind={kind}>
    <div className="svc-main">
      {manage?<button className="svc-service" aria-label={name} onClick={manage}>{title}</button>:<div className="svc-service">{title}</div>}
      <span className="svc-uses">{usage}</span>
      {status}
      <div className="svc-actions">{actions}
        {manage&&<button type="button" className="svc-gear" onClick={manage} aria-label={"管理 "+name} title="查看或修改设置">
          <Settings2 size={16}/><span>管理</span>
        </button>}
      </div>
    </div>
    {children}
  </div>;
}

export function TrialInput({source,finish,close}:{source:SpeechProfile|"local";finish?:()=>void;close:()=>void}){
  const target=useRef<HTMLTextAreaElement>(null);
  const [text,set]=useState("");
  return <div className="svc-trial">
    <div className="sc-title"><b>试说一句</b><button onClick={close} title="关闭试用" aria-label="关闭试用"><X size={16}/></button></div>
    <small>{source==="local"?"本机听写，声音留在这台电脑上。":"点麦克风录音，确认后才会发送给这个接口。"}这里的文字不会保存。</small>
    <textarea ref={target} rows={2} aria-label="试用转写结果" placeholder="识别的文字会出现在这里" value={text} onChange={e=>set(e.target.value)}/>
    <Dictation target={target} trial={source} change={value=>{set(value);finish?.();}}/>
  </div>;
}

export type CheckResult={tone:StateTone;text:string;message?:string};
export function NamedService({item:p,usage,manage,added,check,mark,trialLabel,disabled,group}:{
  item:CustomService|{id:string;label:string;kind:CustomKind;endpoint:string;local:boolean;model:string;
    detail:string;status:string;disabled:boolean;chatArgs?:()=>Record<string,unknown>};
  usage:string;manage?:()=>void;added?:boolean;trialLabel?:string;disabled?:boolean;group?:string;
  check?:CheckResult;mark:(s:CheckResult)=>void;
}){
  const [trial,show]=useState(false);
  const playback=usePlayback(), owner=p.id==="moss"?"moss-settings":"test-"+p.id;
  const clip=playback?.owner===owner?playback:undefined;
  const legacy="detail" in p;
  const name=legacy?p.label:customLabel(p);
  const alive=useRef(true);
  useEffect(()=>{
    alive.current=true;
    return ()=>{alive.current=false;stopReading(owner);};
  },[owner]);
  const active=clip&&!clip.error;
  const busy=check?.tone==="busy";
  let host="";
  try{if(p.endpoint)host=new URL(p.endpoint).host;}catch{ /* Unfinished legacy API address. */ }
  const info=legacy?p.detail:[kindNames[p.kind],p.label!==p.model?p.model:"",host].filter(Boolean).join(" · ");
  const error=clip?.error||check?.message;
  async function test(){
    if(busy)return;
    if(p.kind==="asr"){show(!trial);return;}
    if(active){stopReading(owner);return;}
    const speech=p.kind==="tts";
    const message=p.id==="codex"?"只发送一条简短测试，不附带聊天、笔记或图片。":speech?"只发送一句英文示例，播放返回的语音。":"只发送「请只回答 OK」，不附上聊天、笔记或图片。";
    if(!await ask({title:speech?"试听这项服务？":"测试连接？",subject:host?name+" · "+host:name,
      message:message+(p.local?"请先在电脑上启动对应服务。":"这次请求可能产生费用。"),action:speech?"发送并试听":"发送测试"}))return;
    if(!alive.current||(!legacy&&customService(p.id,p.kind)?.rev!==p.rev))return;
    if(speech){
      await readAloud(owner,"Why does the moon look different every night?",1,false,isCustom(p.id)?p.id:undefined,
        result=>mark(result?{tone:"bad",text:"试听失败",message:result}:{tone:"ok",text:"试听通过"}));
      return;
    }
    mark({tone:"busy",text:"测试中"});
    try{
      if(p.id==="codex")await call("test_codex",{});
      else{
        const args=legacy?p.chatArgs?.():{scope:"chat",provider:p.id,profileRev:p.rev,endpoint:"",model:"",key:""};
        if(!args)throw "服务信息不完整。";
        const reply=await call<string>("ask",{...args,prompt:"请只回答 OK",image:""});
        if(!reply?.trim())throw "接口没有返回有效文字。";
      }
      mark({tone:"ok",text:"测试通过"});
    }catch(e){
      const msg=typeof e==="string"?e:"没有收到有效回答，请检查模型和地址。";
      mark({tone:"bad",text:"未通过",message:msg+(p.local?" 请确认本机软件已运行并已加载模型。":"")});
    }
  }
  const Action=active?Square:p.kind==="chat"?Wifi:p.kind==="asr"?AudioLines:Volume2;
  const label=p.kind==="chat"?"测试连接":p.kind==="asr"?trial?"收起":"试转写":active?"停止":"试听";
  return <ServiceRow kind={p.kind} icon={p.kind==="chat"?(p.local?Monitor:Cloud):symbols[p.kind]} name={name}
      description={group||info}
      usage={usage} manage={manage} accent={added}
      status={group?<RowState>{legacy&&p.disabled?p.status:"可按模型试用"}</RowState>:active?<RowState tone="busy">{clip.preparing?"生成中":"播放中"}</RowState>:
        <RowState tone={check?.tone}>{check?.text??(legacy?p.status:"未测试")}</RowState>}
      actions={!group&&<button disabled={disabled||busy||(legacy&&p.disabled)} onClick={()=>void test()}><Action size={15}/>{trialLabel??label}</button>}>
    {!group&&error&&<small role="alert" className="svc-error">{error}</small>}
    {trial&&<TrialInput source={{...(!legacy?{id:p.id,rev:p.rev}:{}),endpoint:p.endpoint,model:p.model}}
      close={()=>show(false)} finish={()=>mark({tone:"ok",text:"转写通过"})}/>}
  </ServiceRow>;
}

export function ServiceChoices({local,choose}:{local:boolean;choose:(kind:CustomKind)=>void}){
  return <div className="svc-pick">
    {(["chat","asr","tts"] as const).map((kind,i)=>{
      const Icon=symbols[kind];
      const name=local?kindInfo[kind].local:kindInfo[kind].title;
      return <button key={kind} className="sc-account" aria-label={name} onClick={()=>choose(kind)}>
        <span className={"svc-symbol svc-"+kind}><Icon size={19}/></span>
        <span><b>{name}</b><small>{["问答、桌宠与笔记整理","把说话声转成文字","把单词和句子读出来"][i]}</small></span>
      </button>;
    })}
  </div>;
}
