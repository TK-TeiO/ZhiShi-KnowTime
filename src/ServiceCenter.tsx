import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronRight, CirclePlus, Cpu, Headphones, KeyRound, Mic, Monitor, SlidersHorizontal, Sparkles } from "lucide-react";
import { call, native } from "./model";
import { AccountEditor, labels, options, PetCodexOptions, useConnections, type AccountProps } from "./Services";
import {
  assignedPet, chatOnly, credentialTab, customReady, defaultAI, newChatService,
  petFrames, serviceName, type Assignments, type ModelId, type PetModel, type ServiceConfig,
} from "./serviceConfig";
import { getSpeech, type SpeechProfile } from "./Dictation";
import { getMoss, clearReadings } from "./reading";
import { resolveVoice, setVoiceRoutes, voiceRoutes, type VoiceRoutes } from "./voiceRoutes";
import { MossSettings } from "./MossSettings";
import { SpeechSettings } from "./SpeechSettings";
import { VoiceSettings } from "./VoiceSettings";
import { FilingSettings } from "./CollectionFiling";
import { ask } from "./PromptHost";
import "./serviceCenter.css";

const tabs = [
  ["assign","功能分配",SlidersHorizontal],
  ["accounts","我的服务",KeyRound],
  ["local","本地模型",Monitor],
] as const;
type Tab=typeof tabs[number][0];
const accountNames = {...labels, moss:"MOSS 英语朗读", speech:"转写 API",
  "pet-deepseek":"DeepSeek · 桌宠独立账户", "pet-api":"自定义 API · 桌宠独立账户"};
type Account=keyof typeof accountNames;
type Props={
  chat:AccountProps;
  pet:AccountProps;
  petModels:PetModel[];
  current:ServiceConfig;
  fromChat?:boolean;
};
const modelName=(d:ServiceConfig)=>serviceName(d.provider,d);
const learning=[
  ["notes","笔记整理","整理笔记、提炼回答、笔记问答和分区分析"],
  ["cards","AI 制卡","扫描笔记和手动选材制卡"],
  ["assessment","学习成果检测","教会伙伴时的提问与反馈"],
] as const;
const describe:Record<Account,string>={
  codex:"使用本机 CLI 的登录与额度",deepseek:"DeepSeek Flash",kimi:"Kimi K3.2 Flash",
  glm:"GLM 文字、看图共用一个账户",openrouter:"GLM-5.3 免费文字模型",
  api:"兼容 Chat Completions 的本机或远程服务",
  speech:"将麦克风录音转成文字",moss:"整句朗读、慢读和单词发音",
  "pet-api":"单独设置桌宠使用的接口","pet-deepseek":"仅供桌宠使用的独立密钥",
};

function Field({title,hint,value,choose,children,disabled,icon:Icon}:{
  title:string;hint?:string;value:string;choose:(v:string)=>void;children:ReactNode;
  disabled?:boolean;icon?:typeof Mic;
}) {
  return <label className="sc-field">
    <span><b>{Icon&&<Icon size={17}/>}{title}</b>{hint&&<small>{hint}</small>}</span>
    <select aria-label={title} value={value} disabled={disabled} onChange={event=>choose(event.currentTarget.value)}>
      {children}
    </select>
  </label>;
}

export function ServiceCenter({chat,pet,current,petModels,fromChat=false}:Props) {
  const {d}=chat;
  const routes=d.aiRoutes??{};
  const catalog=useConnections(d,chat.token);
  const {ready,checked}=catalog;
  const [tab,page]=useState<Tab>(fromChat?"accounts":"assign");
  const [account,show]=useState<Account|undefined>(()=>{
    const id=credentialTab(current.provider);
    return fromChat && options.some(p=>p===id) ? id as Account : undefined;
  });
  const [adding,add]=useState(false);
  const [speech,setSpeech]=useState<SpeechProfile|null>();
  const [moss,setMoss]=useState<boolean>();
  const [local,setLocal]=useState<boolean>();
  const [audio,record]=useState(voiceRoutes);
  const [error,warn]=useState("");
  const [offer,prompt]=useState<ModelId|"speech"|"moss">();
  const [notice,report]=useState("");
  const resolved=resolveVoice(audio,!!speech,!!moss);
  const global=defaultAI(d);
  const next=newChatService(d);
  const live=assignedPet(d,pet.d);
  const isReady=(id:string)=>ready.some(p=>p===id);
  const legacy=pet.d.provider==="deepseek"?"pet-deepseek":pet.d.provider==="api"?"pet-api":"codex";
  const petSelection=routes.pet??legacy;
  const known:Record<Account,boolean>={
    codex:isReady("codex"),deepseek:isReady("deepseek"),kimi:isReady("kimi"),glm:isReady("glm"),
    openrouter:isReady("openrouter"),api:isReady("api"),"pet-deepseek":!!catalog.keys["pet-deepseek"],
    "pet-api":customReady(pet.d,pet.token),speech:!!speech,moss:!!moss,
  };
  const all:Account[]=[...options,"speech","moss","pet-deepseek","pet-api"];
  const linked=all.filter(a=>known[a]);
  const label=(id:string)=>serviceName(id,d);
  const defaultLabel=global.provider==="none"?"未设置":modelName(global)+(checked&&!isReady(global.provider)?" · 未连接":"");
  const waiting=!checked||speech===undefined||moss===undefined;
  useEffect(()=>{
    let closed=false;
    if(!native){setSpeech(null);setMoss(false);setLocal(false);return;}
    const fail=()=>{if(!closed)warn("部分语音配置未能读取，请到对应服务检查。");};
    getSpeech().then(p=>{if(!closed)setSpeech(p);},fail);
    getMoss().then(s=>{if(!closed)setMoss(!!s.profile);},fail);
    call<{asr:boolean}>("voice_status").then(s=>{if(!closed)setLocal(s.asr);},fail);
    return ()=>{closed=true;};
  },[tab]);
  function navigate(target:Tab,id?:Account){
    page(target);show(id);add(false);prompt(undefined);report("");
    if(target!=="local")void catalog.refresh();
    record(voiceRoutes());
  }
  function route(change:Assignments){
    chat.patch({aiRoutes:{...routes,...change}});
  }
  function voice(change:VoiceRoutes){
    try{
      if(change.tts||change.english)clearReadings();
      record(setVoiceRoutes(change));
      return true;
    }catch{warn("无法保存语音选择，请检查本机存储。原选择已保留。");return false;}
  }
  function applyDefault(id:NonNullable<typeof offer>){
    if(id==="speech"||id==="moss"){
      if(!voice(id==="speech"?{asr:"api"}:{tts:"moss"}))return;
    }else route({ai:id});
    report("已设为默认。只有选择了「跟随默认」的功能会随之切换。");prompt(undefined);
  }
  function choosePet(id:string){
    if(id==="pet-api"||id==="pet-deepseek"){
      pet.patch({provider:id==="pet-api"?"api":"deepseek"});
      route({pet:undefined});
    }else route({pet:id as Assignments["pet"]});
  }
  function modelOptions(value:string,forPet=false){
    const models=ready.filter(id=>!forPet||!chatOnly(id));
    const keep=value && !["default","follow","recent","pet-deepseek","pet-api"].includes(value) && !models.some(id=>id===value);
    return <>
      {keep&&<option disabled value={value}>{label(value)} · {checked?"未连接":"检查中"}</option>}
      {models.map(id=><option key={id} value={id}>{id==="api"?"自定义 · ":""}{label(id)}</option>)}
    </>;
  }
  const follow=<option value="default">跟随默认 · {defaultLabel}</option>;
  const asrOptions=<>
    <option value="local">本机千问 ASR{local===false?" · 待安装":""}</option>
    {(speech||resolved.asr==="api"||resolved.input==="api")&&
      <option disabled={!speech} value="api">转写 API · {speech?.model??"未连接"}</option>}
  </>;
  const ttsOptions=<>
    <option value="off">不使用</option>
    {(moss||resolved.tts==="moss"||resolved.english==="moss")&&<option value="moss" disabled={!moss}>
      MOSS 英语朗读{!moss?" · 未连接":""}</option>}
  </>;
  const chatSelection=d.newChatMode==="fixed"?d.provider:d.newChatMode??"recent";
  const includePet=!chatOnly(global.provider);
  const canUnify=isReady(global.provider)&&(chatSelection!=="default" ||
    (includePet && routes.pet!=="default") || learning.some(([task])=>routes[task]!=="default"));
  async function useDefaultForLearning(){
    if(!canUnify || pet.busy)return;
    const tasks=includePet?"新对话、桌宠对话、笔记整理、AI 制卡和学习成果检测":"新对话、笔记整理、AI 制卡和学习成果检测";
    if(!await ask({
      title:"让这些功能跟随默认 AI？",subject:defaultLabel,action:"确认跟随",
      message:tasks+"将使用这个模型，今后会随默认 AI 一起改变。"+
        (includePet?"原桌宠独立账户会保留。":"这个模型不支持桌宠，桌宠设置保持原样。")+
        "旧对话、收藏归档和语音设置不变。使用时可能计费。",
    }))return;
    chat.patch({newChatMode:"default",aiRoutes:{
      ...routes,notes:"default",cards:"default",assessment:"default",...(includePet?{pet:"default"}:{}),
    }});
  }
  function assignments(){
    const canShare=live.provider==="deepseek"||live.provider==="api";
    const petIssue=live.provider==="none"&&global.provider!=="none"?"当前默认模型不支持桌宠，请单独选择。":
      petSelection==="pet-deepseek"||petSelection==="pet-api" ? "仅使用桌宠独立账户。" :
      canShare?"共用「我的服务」中的配置，无需重复填写密钥。":"模型选择与桌宠外观相互独立。";
    return <>
      <section className="sc-defaults" aria-label="默认模型">
        <div className="sc-title"><h2>默认模型</h2>
          <button onClick={()=>navigate("accounts")}><CirclePlus size={16}/>管理服务</button>
        </div>
        <div className="sc-default-grid">
          <Field title="默认 AI 模型" icon={Sparkles} value={routes.ai??""} disabled={pet.busy&&routes.pet==="default"}
            choose={id=>route({ai:id?id as ModelId:undefined})}>
            <option value="">请选择模型</option>{modelOptions(routes.ai??"")}
          </Field>
          <Field title="默认语音识别" icon={Mic} value={resolved.asr} disabled={speech===undefined}
            choose={id=>voice({asr:id as VoiceRoutes["asr"]})}>{asrOptions}</Field>
          <Field title="默认语音合成" icon={Headphones} value={resolved.tts} disabled={moss===undefined}
            choose={id=>voice({tts:id as VoiceRoutes["tts"]})}>{ttsOptions}</Field>
        </div>
        <small>{!checked?"正在读取本机配置…":!ready.length?"还没连接问答模型。先在「我的服务」添加，或配置本机接口。":
          "更改默认项只影响跟随它的功能。旧对话保留原模型，服务不可用时不会自动换用其他账户。"}</small>
      </section>
      <section className="sc-rows ai-service" aria-label="问答与学习">
        <div className="sc-title"><h2>问答与学习</h2>
          {canUnify&&<button disabled={pet.busy} onClick={()=>void useDefaultForLearning()}>一键跟随默认</button>}
        </div>
        <Field title="知识问答" value={chatSelection} hint={"下次新对话 · "+modelName(next)}
          choose={id=>chat.patch(id==="recent"||id==="default"?{newChatMode:id}:{newChatMode:"fixed",provider:id})}>
          {follow}<option value="recent">记住上次使用的模型</option>{modelOptions(chatSelection)}
        </Field>
        <div id="pet-service">
          <Field title="桌宠对话" value={petSelection} disabled={pet.busy}
            hint={pet.busy?"请先停止实时陪伴，再调整桌宠服务。":petIssue} choose={choosePet}>
            <option value="default">跟随默认 · {chatOnly(global.provider)?"暂不支持":defaultLabel}</option>
            {modelOptions(petSelection,true)}
            {(["pet-deepseek","pet-api"] as const).filter(id=>known[id]||petSelection===id).map(id=>
              <option key={id} value={id}>{accountNames[id]}{known[id]?"":" · 未连接"}</option>)}
          </Field>
          {live.provider==="codex"&&<details><summary>桌宠模型与思考强度</summary>
            <PetCodexOptions d={live} petModels={petModels} patch={pet.patch} locked={pet.busy}/></details>}
          {canShare&&<label className="frame-setting">
            <input type="checkbox" checked={petFrames(live)} disabled={pet.busy} onChange={event=>{
              const yes=event.target.checked;
              if(routes.pet)route(live.provider==="api"?{sharedApiFrames:yes}:{sharedDeepseekFrames:yes});
              else pet.patch(live.provider==="api"?{apiFrames:yes}:{deepseekFrames:yes});
            }}/>
            <span>发送画面拼图<small>需要支持图片的模型。关闭后只传提问和相关文字。</small></span>
          </label>}
        </div>
        {learning.map(([task,title,hint])=><Field key={task} title={title} value={routes[task]??"follow"} hint={hint}
          choose={value=>route({[task]:value})}>
          {follow}<option value="follow">跟随当前问答 · {modelName(current)}</option>{modelOptions(routes[task]??"follow")}
        </Field>)}
        <FilingSettings/>
      </section>
      <section className="sc-rows" aria-label="语音">
        <div className="sc-title"><h2>语音</h2><button onClick={()=>navigate("local")}>本地模型<ChevronRight size={15}/></button></div>
        <Field title="语音输入" hint="录音转文字。使用 API 时，每段录音发送前都要确认。" value={audio.input??"default"}
          choose={id=>voice({input:id as VoiceRoutes["input"]})} disabled={speech===undefined}>
          <option value="default">跟随默认 · {resolved.asr==="api"?"转写 API":"本机千问"}</option>{asrOptions}
        </Field>
        <Field title="英语朗读" hint="把改写句或单词读出来，可单独关闭。" value={audio.english??"default"}
          choose={id=>voice({english:id as VoiceRoutes["english"]})} disabled={moss===undefined}>
          <option value="default">跟随默认 · {resolved.tts==="moss"?"MOSS":"不使用"}</option>{ttsOptions}
        </Field>
        <small>实时陪伴的连续听写仅在本机进行。{!moss?"可在「我的服务」添加 MOSS。":""}</small>
      </section>
    </>;
  }
  function accounts(){
    const usage=(id:Account)=>{
      if(!known[id])return describe[id];
      if(id==="moss")return resolved.english==="moss"?"正在用于英语朗读":"未分配到英语朗读";
      if(id==="speech")return (resolved.input==="api"?"正在用于语音输入 · ":"未分配 · ")+speech?.model;
      const tasks:string[]=[];
      if(credentialTab(global.provider)===id)tasks.push("默认 AI");
      if(credentialTab(next.provider)===id)tasks.push("新对话");
      if((routes.pet?live.provider:legacy)===id)tasks.push("桌宠对话");
      for(const [task,title] of learning){
        const target=routes[task]??"follow";
        const provider=target==="follow"?current.provider:target==="default"?global.provider:target;
        if(credentialTab(provider)===id)tasks.push(title);
      }
      return (id==="api"?d.model+" · ":id==="pet-api"?pet.d.model+" · ":"")+
        (tasks.length?tasks.join("、"):"可在功能分配中选择");
    };
    const list=(ids:Account[])=>ids.map(id=>
      <button className="sc-account" key={id} aria-label={accountNames[id]}
        onClick={()=>{show(id);add(false);report("");prompt(undefined);}}>
        <span><b>{accountNames[id]}</b><small>{usage(id)}</small></span>
        {known[id]&&<em><Check size={14}/>{id==="codex"?"已登录":id.endsWith("api")?"已填写":"已配置"}</em>}
        <ChevronRight size={16}/>
      </button>);
    if(!account){
      const unlinked=all.filter(id=>!known[id]&&!id.startsWith("pet-"));
      return <section aria-label="服务列表">
        <div className="sc-title"><h2>{adding?"添加服务":"我的服务"}</h2>
          <button className={adding?"":"primary"} onClick={()=>add(!adding)}>
            {!adding&&<CirclePlus size={16}/>}{adding?"返回我的服务":"添加服务"}
          </button>
        </div>
        <p>{adding?"只需在此连接一次，再到「功能分配」选择用途。":"已配置的服务可以重复选择。切换或查看账户不会更改模型。"}</p>
        {waiting&&!error?<small>正在检查本机配置…</small>:
          !adding?linked.length?list(linked):<div className="sc-empty">还没有连接服务。可以添加已有账户，或使用本机接口。</div>:
          <>
            {unlinked.some(id=>id!=="speech"&&id!=="moss")&&<h3>问答与学习</h3>}
            {list(unlinked.filter(id=>id!=="speech"&&id!=="moss"))}
            {unlinked.some(id=>id==="speech"||id==="moss")&&<h3>语音</h3>}
            {list(unlinked.filter(id=>id==="speech"||id==="moss"))}
            {!unlinked.length&&<small>支持的服务都已添加，可以返回管理账户。</small>}
            {(!known["pet-api"]||!known["pet-deepseek"])&&<details>
              <summary>给桌宠使用不同的账户</summary>
              {list(all.filter(id=>id.startsWith("pet-")&&!known[id]))}
            </details>}
          </>}
      </section>;
    }
    const independent=account.startsWith("pet-");
    const active=account.replace(/^pet-/,"") as keyof typeof labels;
    const locked=pet.busy&&(independent||live.provider===active);
    return <section className="ai-service" aria-label="服务详情" key={account}>
      <div className="sc-title">
        <h2>{accountNames[account]}</h2>
        <button onClick={()=>navigate("accounts")}>返回列表</button>
      </div>
      {locked&&<p>请先停止实时陪伴，再修改正在使用的服务。</p>}
      {account==="speech"?<SpeechSettings onChange={(p,added)=>{
        setSpeech(p);record(voiceRoutes());prompt(added?"speech":undefined);
      }}/>:account==="moss"?<MossSettings onChange={(s,added)=>{
        setMoss(!!s.profile);record(voiceRoutes());if(added||!s.profile)prompt(added?"moss":undefined);
      }}/>:<>
        <AccountEditor {...(independent?pet:chat)} active={active} scope={independent?"pet":"chat"}
          busy={locked} connections={catalog}
          changed={ok=>{
            void catalog.refresh();
            prompt(ok&&!independent&&!routes.ai?active:undefined);
          }}/>
        {independent&&<p>这份配置仅供桌宠使用，其他功能仍使用原账户。</p>}
      </>}
      {notice&&<p className="settingOk" role="status">{notice}</p>}
      {((offer&&offer===account)||(!independent&&!routes.ai&&account!=="speech"&&account!=="moss"&&known[account]))&&
        <div className="sc-offer">
          <span>{account==="speech"?"用于默认语音识别？":account==="moss"?"用于默认语音合成？":"用 "+label(active)+" 作为默认 AI？"}</span>
          <button className="primary" disabled={pet.busy&&routes.pet==="default"&&account!=="speech"&&account!=="moss"}
            onClick={()=>applyDefault(offer??active)}>设为默认</button>
        </div>}
    </section>;
  }
  return <div className="sc-center">
    <nav aria-label="AI 服务中心">
      {tabs.map(([key,text,Icon])=><button key={key} aria-pressed={tab===key}
        onClick={()=>navigate(key)}><Icon size={16}/>{text}</button>)}
    </nav>
    {error&&<small role="alert">{error}</small>}
    {tab==="assign"?assignments():tab==="accounts"?accounts():<>
      <VoiceSettings/>
      <section>
        <div className="sc-title"><h2><Cpu size={18}/> 本机问答模型</h2>
          <button onClick={()=>navigate("accounts","api")}>配置本机接口<ChevronRight size={15}/></button>
        </div>
        <p>如果你已经用本机软件运行了模型，在自定义 API 中填入回环地址和模型名，就可以在「功能分配」中选择。</p>
        <small>本机千问 ASR 负责听写。英语朗读可在「我的服务」中连接 MOSS。</small>
      </section>
    </>}
  </div>;
}
