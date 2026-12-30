import {useState,type ReactNode} from "react";
import {call,native} from "./model";
import {ask} from "./PromptHost";
import {clearReadings} from "./reading";
import {adapter,getServices,isCustom,localAddress,setServices,type AccountProfile,type CustomId,type CustomKind,type ModelOptions} from "./customServices";
import {extraOptions,ModelOptionsEditor} from "./ModelOptionsEditor";

export const kindInfo={
  chat:{title:"自定义 API",local:"本机问答",path:"chat/completions",hint:"问答、桌宠对话和笔记整理。支持 Chat Completions 格式。"},
  asr:{title:"转写 API",local:"本机转写",path:"audio/transcriptions",hint:"把录音转成文字。接口接收 WAV 文件和模型名，返回含 text 的 JSON。"},
  tts:{title:"语音合成 API（TTS）",local:"本机语音合成",path:"audio/speech",hint:"朗读英文句子和单词。接口接收文字、模型名和可选音色，直接返回 WAV 或 MP3。"},
};
export type ProfileEdit={kind:CustomKind; id?:CustomId;initial?:CustomId};
export type EditMode="edit"|"copy"|"add";
export function CustomServiceForm({kind,existing,localOnly,locked,done,removed,mode="edit",models=[],cancel,presets,hasChildren}:{
  kind:CustomKind;existing?:AccountProfile;localOnly:boolean;locked:boolean;
  done:(id:string,independent:boolean)=>void;removed:()=>void;mode?:EditMode;models?:string[];cancel?:()=>void;presets?:ReactNode;hasChildren?:boolean;
}){
  const info=kindInfo[kind];
  const example=(localOnly?"http://127.0.0.1:8000":"https://api.example.com")+"/v1/"+info.path;
  const copy=mode==="copy",add=mode==="add";
  const [endpoint,address]=useState(existing?.endpoint??(localOnly?example:""));
  const [model,choose]=useState(add?"":existing?.model??"");
  const [label,rename]=useState(add?"":copy?(existing?.label||existing?.model)+" · 副本":existing?.label??"");
  const [voice,select]=useState(add?"":existing?.voice??"");
  const [auto,toggle]=useState(!copy&&!add&&!!existing?.auto);
  const [options,setOptions]=useState<ModelOptions>(add?{}:existing?.options??{});
  const [extra,change]=useState(!add&&existing?.options?.extra?JSON.stringify(existing.options.extra):"");
  const [secret,enter]=useState("");
  const [busy,wait]=useState(false);
  const [error,warn]=useState("");
  const local=localAddress(endpoint);
  const blocked=locked||busy;
  const changed=!!existing&&endpoint.trim()!==existing.endpoint;
  const fork=copy||changed;
  const sharing=!!existing&&!fork&&(add||model.trim()!==existing.model);
  const editing=!!existing&&!sharing&&!fork;
  const official=!copy&&existing?.official;
  const fixed=!!official&&!!existing?.builtin&&!add;
  const known=adapter(official||undefined,model.trim());
  const child=existing?.account&&existing.account!==existing.id;
  const showSecret=!official&&!sharing&&(!child||fork);
  function changeModel(v:string){
    if(adapter(official||undefined,model.trim())!==adapter(official||undefined,v.trim())){
      setOptions(({timeout,historyTurns,maxTokens,stream})=>({timeout,historyTurns,maxTokens,stream}));change("");
    }
    if(existing&&mode==="edit"&&v.trim()!==existing.model&&model===existing.model){rename("");enter("");toggle(false);}
    choose(v);
  }
  async function submit(remove=false){
    if(blocked)return;
    if(remove&&(!editing||!existing||!isCustom(existing.id)||!await ask({title:child?"移除这个模型？":"移除这个服务？",subject:existing.label,
      message:(child?"此账户的密钥与其他模型保留。":"删除本机保存的这份配置和密钥。")+"原来的对话保留，相关功能需要重新选择服务。",action:"移除",danger:true})))return;
    wait(true);warn("");
    try{
      const id=editing&&existing?existing.id:"svc-"+crypto.randomUUID().replaceAll("-","");
      const input={id,kind,rev:fork?"":existing?.rev??"",from:sharing?existing?.id:undefined,
        endpoint:endpoint.trim(),model:model.trim(),label:label.trim()||(fixed?"":model.trim()),
        voice:voice.trim(),auto,localOnly,options:{} as ModelOptions};
      if(!remove){
        let url:URL;
        try{url=new URL(input.endpoint);}catch{throw "请填写完整的接口地址。";}
        if(localOnly&&!local)throw "请使用 127.0.0.1、localhost 或 [::1] 的本机接口。";
        if(!((local&&url.protocol==="http:")||url.protocol==="https:")||url.username||url.password||url.search||url.hash||url.pathname==="/")
          throw "请填完整的 HTTPS 接口地址，不含账号或查询参数。本机可用 HTTP。";
        if(!input.model)throw "请填写模型名称。";
        if(getServices().some(p=>p.id!==id&&p.kind===kind&&p.local===local&&p.label===input.label))
          throw "这个名称已使用，请换一个显示名称，便于分辨。";
        if(native&&showSecret&&!editing&&!local&&!secret.trim())throw "请填写新服务的 API 密钥。";
        if(kind==="chat")input.options={...options,extra:known?undefined:extraOptions(extra)};
        if(fork&&!await ask({title:"另存为独立服务？",subject:url.host,action:"另存服务",
          message:"原服务和旧对话保持不变。新服务仅使用本次填写的密钥，保存后仍需手动分配。"}))return;
        if(editing&&hasChildren&&secret.trim()&&!await ask({title:"替换共用密钥？",subject:url.host,action:"替换密钥",
          message:"此账户下全部模型会改用新密钥。其他服务不受影响。"}))return;
      }
      if(native){
        const profiles=await call<AccountProfile[]>("custom_service",{action:remove?"remove":"save",input,key:remove||!showSecret?"":secret.trim()});
        setServices(profiles);
      }else{
        if(!local||kind!=="chat"||secret||official||!isCustom(id))throw "请在桌面版保存密钥或配置语音。网页预览只支持免密钥的本机问答。";
        const rest=getServices().filter(p=>p.id!==id);
        const account=fork?id:existing?.account??existing?.id??id;
        if(rest.some(p=>p.account===account&&p.model===input.model))throw "此账户已有该模型。";
        setServices(remove?rest:[...rest,{...input,account,local,rev:crypto.randomUUID()}]);
      }
      if(kind==="tts")clearReadings();
      enter("");
      if(remove)removed();
      else done(id,fork);
    }catch(e){warn(typeof e==="string"?e:"未能保存设置，请检查服务配置。");}
    finally{wait(false);}
  }
  return <form className="sc-editor" autoComplete="off" onSubmit={e=>{e.preventDefault();void submit();}}>
    {!existing&&<><p>{info.hint}{localOnly?" 先在对应软件里启动模型，再填入它提供的本机地址。":""}</p>{presets}</>}
    {mode!=="edit"&&<div className="sc-title"><b>{add?"添加同账户模型":"复制为独立服务"}</b>
      <button type="button" disabled={busy} onClick={cancel}>取消</button></div>}
    {official?<div className="sm-fixed"><span>官方地址</span><code>{endpoint}</code></div>:
      <label>完整接口地址
        <input readOnly={add} disabled={blocked} required value={endpoint} placeholder={example}
          onChange={e=>{address(e.target.value.trim());enter("");toggle(false);if(existing&&!changed&&!copy)rename("");}}/>
      </label>}
    {models.length>0&&!fixed&&!changed&&!copy&&<label>从列表选择模型
      <select aria-label="从列表选择模型" value={models.includes(model)?model:""} disabled={blocked} onChange={e=>changeModel(e.target.value)}>
        <option value="">也可以在下方手动输入</option>
        {models.map(id=><option key={id} value={id}>{id}</option>)}
      </select>
    </label>}
    <div className="sc-pair">
      <label>模型名称<input readOnly={fixed} disabled={blocked} required placeholder="按服务中显示的模型名填写"
        value={model} onChange={e=>changeModel(e.target.value)}/></label>
      <label>显示名称（可选）<input disabled={blocked} value={label} placeholder={fixed?"留空使用预设名称":"默认使用模型名"} onChange={e=>rename(e.target.value)}/></label>
    </div>
    {fork&&<small className="sm-info">将创建独立服务，旧密钥不会复制。原模型、分配和对话保持不变。</small>}
    {sharing&&<small className="sm-info">沿用此账户的地址和密钥，保留原模型与分配。{official==="openrouter"?"没有 :free 后缀的模型可能收费。":""}</small>}
    {(kind==="tts"||showSecret)&&<div className={kind==="tts"&&showSecret?"sc-pair":undefined}>
      {kind==="tts"&&<label>音色 ID（可选）<input disabled={blocked} value={voice} placeholder="按服务要求填写" onChange={e=>select(e.target.value)}/></label>}
      {showSecret&&<label>API 密钥<input type="password" value={secret} disabled={blocked} autoComplete="new-password"
        placeholder={editing?"留空保留账户原密钥":local||localOnly?"本机免密钥服务可留空":"仅为此接口保存"} onChange={e=>enter(e.target.value)}/></label>}
    </div>}
    {kind==="tts"&&<label className="frame-setting"><input type="checkbox" checked={auto} disabled={blocked} onChange={e=>toggle(e.target.checked)}/>
      <span>自动朗读改写句<small>启用后，英语练习会把改写后的英文自动发给此服务。</small></span></label>}
    {kind==="chat"&&<ModelOptionsEditor locked={blocked} adapter={known} official={!!official} options={options}
      set={setOptions} extra={extra} change={change}/>}
    {!existing&&<small>{native?"配置仅保存在本机。保存后，在「功能分配」选择用途。":"网页预览只在本次页面中保留免密钥的本机问答。"}
      {local&&!localOnly?" 当前是本机地址，保存后会归入「本地模型」。":!local&&!localOnly?" 使用远程接口可能产生费用。":""}</small>}
    <div className="sc-actions">
      <button className="primary" disabled={blocked}>{fork?"另存为新服务":sharing?"保存新模型":editing?"保存更改":"保存接口"}</button>
      {editing&&!fixed&&<button type="button" className="danger" disabled={blocked||hasChildren}
        onClick={()=>void submit(true)}>{child?"移除模型":"移除服务"}</button>}
      {editing&&hasChildren&&!fixed&&<small>先移除其他模型，才能移除整个服务。</small>}
    </div>
    {error&&<small role="alert">{error}</small>}
  </form>;
}
