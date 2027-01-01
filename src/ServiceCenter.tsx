import {ModelManager} from "./ModelManager";
import {customLabel,customService,isCustom,localAddress,officialProfile,type AccountProfile,type CustomKind,type CustomService} from "./customServices";
import {NamedService,ServiceChoices,type CheckResult} from "./ServiceDirectory";
import {CustomServiceForm,kindInfo,type ProfileEdit} from "./CustomServiceForm";
import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronRight, CirclePlus, Cpu, Headphones, KeyRound, Mic, Monitor, SlidersHorizontal, Sparkles } from "lucide-react";
import { call, native } from "./model";
import { AccountEditor, labels, options, PetCodexOptions, useConnections, type AccountProps } from "./Services";
import {
  assignedPet, textOnly, credentialTab, defaultAI, newChatService,
  petFrames, serviceArgs, serviceName, type Assignments, type ModelId, type PetModel, type ServiceConfig,
} from "./serviceConfig";
import { getSpeech, type SpeechProfile } from "./Dictation";
import { getMoss, clearReadings } from "./reading";
import { resolveVoice, setVoiceRoutes, voiceRoutes, type VoiceRoutes } from "./voiceRoutes";
import { MossSettings } from "./MossSettings";
import { SpeechSettings } from "./SpeechSettings";
import { QwenSettings, useQwenPack } from "./QwenSettings";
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
const accountNames = {...labels, moss:"MOSS 英语朗读", speech:"转写 API"};
type Account=keyof typeof accountNames;
type Props={
  chat:AccountProps;
  pet:Pick<AccountProps,"busy"|"d"|"patch">;
  petModels:PetModel[];
  current:ServiceConfig;
  fromChat?:boolean;
};
const modelName=(d:ServiceConfig)=>serviceName(d.provider,d);
const learning=[
  ["notes","笔记整理","整理笔记、提炼回答、笔记问答和分区分析"],
  ["cards","AI 制卡","扫描笔记和手动选材制卡"],
  ["assessment","学习成果检测","练习辅助、AI 复盘与伙伴检测"],
] as const;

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
  const [tab,page]=useState<Tab>(()=>!fromChat?"assign":customService(current.provider,"chat")?.local
    ||(current.provider==="api"&&localAddress(current.endpoint))?"local":"accounts");
  const [checks,setChecks]=useState<Record<string,CheckResult>>({});
  const [accountChange,resetChecks]=useState(0);
  const [account,show]=useState<Account>();
  const [edit,open]=useState<ProfileEdit|undefined>(()=>{
    if(!fromChat)return;
    const p=customService(current.provider,"chat");
    const owner=p?.account;
    return p?{kind:p.kind,id:isCustom(owner)?owner:p.id,initial:p.id}:undefined;
  });
  const [adding,add]=useState(false);
  const [speech,setSpeech]=useState<SpeechProfile|null>();
  const [moss,setMoss]=useState<boolean>();
  const [local,setLocal]=useState<boolean>();
  const qwen=useQwenPack(tab==="local");
  const [audio,record]=useState(voiceRoutes);
  const [error,warn]=useState("");
  const [offer,prompt]=useState<ModelId|"speech"|"moss">();
  const [notice,report]=useState("");
  const resolved=resolveVoice(audio,!!speech,!!moss);
  const global=defaultAI(d);
  const next=newChatService(d);
  const live=assignedPet(d,pet.d);
  const isReady=(id:string)=>ready.some(p=>p===id);
  const petSelection=routes.pet??(pet.d.provider==="codex"?"codex":"");
  const profiles=catalog.profiles;
  const linked:Account[]=options.filter(id=>isReady(id)||!!officialProfile(id)?.rev||(id==="glm"&&!!officialProfile("glm-vision")?.rev)||(id==="api"&&d.provider==="api"&&!!d.model));
  if(speech)linked.push("speech");
  if(moss)linked.push("moss");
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
    if(account)setChecks(current=>{const next={...current};delete next[account];return next;});
    page(target);show(id);open(undefined);add(false);prompt(undefined);report("");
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
    if(id==="speech"||id==="moss"||isCustom(id)){
      const profile=profiles.find(p=>p.id===id);
      if(id==="speech"){if(!voice({asr:"api"}))return;}
      else if(id==="moss"){if(!voice({tts:"moss"}))return;}
      else if(profile?.kind==="asr"){if(!voice({asr:profile.id}))return;}
      else if(profile?.kind==="tts"){if(!voice({tts:profile.id}))return;}
      else if(profile?.kind==="chat")route({ai:profile.id});
      else return;
    }else route({ai:id});
    report("已设为默认，只有跟随默认的功能会随之切换。");prompt(undefined);
  }
  function modelOptions(value:string){
    const keep=value && !["default","follow","recent"].includes(value) && !isReady(value);
    return <>
      {keep&&<option disabled value={value}>{label(value)} · {checked?"未连接":"检查中"}</option>}
      {ready.map(id=><option key={id} value={id}>{id==="api"?"自定义 · ":""}{label(id)}</option>)}
    </>;
  }
  const follow=<option value="default">跟随默认 · {defaultLabel}</option>;
  const builtIn=<option value="local">内置千问 ASR{local===false?" · 待安装":""}</option>;
  function speechName(id:string){
    const p=profiles.find(p=>p.id===id);
    return p?customLabel(p):id==="api"?"转写 API":id==="local"?"内置千问":id==="qwen"?"本机千问朗读":id==="moss"?"MOSS":id==="off"?"不使用":"服务不可用";
  }
  function namedOptions(kind:CustomKind,localOnly=false){
    const items=profiles.filter(p=>p.kind===kind&&(!localOnly||p.local));
    const selected=localOnly?[audio.live]:kind==="asr"?[resolved.asr,resolved.input]:[resolved.tts,resolved.english];
    return <>
      {Array.from(new Set(selected)).filter(isCustom).filter(id=>!items.some(p=>p.id===id)).map(id=>
        <option disabled key={id} value={id}>服务不可用，请重新选择</option>)}
      {items.map(p=><option key={p.id} value={p.id}>{customLabel(p)}</option>)}
    </>;
  }
  const asrOptions=<>{builtIn}{namedOptions("asr")}
    {(speech||resolved.asr==="api"||resolved.input==="api")&&
      <option disabled={!speech} value="api">转写 API · {speech?.model??"未连接"}</option>}
  </>;
  const ttsOptions=<>
    <option value="off">不使用</option>{namedOptions("tts")}
    {(qwen.state?.installed||resolved.tts==="qwen"||resolved.english==="qwen")&&
      <option value="qwen" disabled={!qwen.state?.installed}>本机千问朗读{qwen.state?.installed?"":" · 请安装"}</option>}
    {(moss||resolved.tts==="moss"||resolved.english==="moss")&&<option value="moss" disabled={!moss}>
      MOSS 英语朗读{!moss?" · 未连接":""}</option>}
  </>;
  const chatSelection=d.newChatMode==="fixed"?d.provider:d.newChatMode??"recent";
  const canUnify=isReady(global.provider)&&(chatSelection!=="default" ||
    routes.pet!=="default" || learning.some(([task])=>routes[task]!=="default"));
  async function useDefaultForLearning(){
    if(!canUnify || pet.busy)return;
    if(!await ask({
      title:"让这些功能跟随默认 AI？",subject:defaultLabel,action:"确认跟随",
      message:"新对话、桌宠对话、笔记整理、AI 制卡和学习成果检测将随默认 AI 一起改变。旧对话、收藏归档和语音设置不变。使用时可能计费。",
    }))return;
    chat.patch({newChatMode:"default",aiRoutes:{
      ...routes,notes:"default",cards:"default",assessment:"default",pet:"default",
    }});
  }
  function assignments(){
    const canShare=isReady(live.provider)&&live.provider!=="codex"&&!textOnly(live.provider);
    const petIssue=petSelection?"使用已添加的问答模型。":"请选择已配置的问答模型。";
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
            hint={pet.busy?"请先停止实时陪伴，再调整桌宠服务。":petIssue} choose={id=>route({pet:id as Assignments["pet"]})}>
            {petSelection===""&&<option value="" disabled>请选择服务</option>}
            {follow}{modelOptions(petSelection)}
          </Field>
          {live.provider==="codex"&&<details><summary>桌宠模型与思考强度</summary>
            <PetCodexOptions d={live} petModels={petModels} patch={pet.patch} locked={pet.busy}/></details>}
          {canShare&&<label className="frame-setting">
            <input type="checkbox" checked={petFrames(live)} disabled={pet.busy} onChange={event=>{
              const yes=event.target.checked;
              route({framesByModel:{...routes.framesByModel,[live.provider]:yes}});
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
          <option value="default">跟随默认 · {speechName(resolved.asr)}</option>{asrOptions}
        </Field>
        <Field title="英语朗读" hint="把改写句或单词读出来，可单独关闭。" value={audio.english??"default"}
          choose={id=>voice({english:id as VoiceRoutes["english"]})} disabled={moss===undefined}>
          <option value="default">跟随默认 · {speechName(resolved.tts)}</option>{ttsOptions}
        </Field>
        <Field title="实时陪伴听写" hint="连续听写仅限本机，用于麦克风和共享声音。" value={audio.live??"local"}
          choose={id=>voice({live:id as VoiceRoutes["live"]})} disabled={pet.busy}>
          {builtIn}{namedOptions("asr",true)}
        </Field>
      </section>
    </>;
  }
  function usage(id:string){
    const tasks:string[]=[];
    if(global.provider===id)tasks.push("默认 AI");
    if(next.provider===id)tasks.push("新对话");
    if(live.provider===id)tasks.push("桌宠对话");
    for(const [task,title] of learning){
      const target=routes[task]??"follow";
      const provider=target==="follow"?current.provider:target==="default"?global.provider:target;
      if(provider===id)tasks.push(title);
    }
    const asrId=id==="speech"?"api":id;
    if(id!=="api"&&asrId===resolved.asr)tasks.push("默认识别");
    if(id!=="api"&&asrId===resolved.input)tasks.push("语音输入");
    if(id===(audio.live??"local"))tasks.push("实时陪伴听写");
    if(id===resolved.tts)tasks.push("默认朗读");
    if(id===resolved.english)tasks.push("英语朗读");
    return tasks.length?tasks.join("、"):"尚未分配";
  }
  function familyFor(id:string):AccountProfile[]{
    const root=officialProfile(id)??profiles.find(p=>p.id===id);
    if(!root)return [];
    const parent=root.official?credentialTab(root.official):root.account??root.id;
    const preset=officialProfile(parent);
    const first=preset??profiles.find(p=>p.id===parent);
    if(!first)return [];
    return [first,...(parent==="glm"?[officialProfile("glm-vision")!]:[]),
      ...profiles.filter(p=>p.id!==parent&&p.account&&credentialTab(p.account)===parent)];
  }
  function familyUsage(id:string){
    const family=familyFor(id);
    if(family.length<2)return usage(id);
    const used=family.filter(p=>usage(p.id)!=="尚未分配");
    if(!used.length)return "尚未分配";
    const count=new Set(used.flatMap(p=>usage(p.id).split("、"))).size;
    return used.length+" 个模型用于 "+count+" 项功能";
  }
  function groupDescription(id:string){
    const family=familyFor(id);
    if(family.length<2)return;
    const active=family.find(p=>p.id===(p.kind==="chat"?routes.ai:p.kind==="asr"?resolved.asr:resolved.tts));
    const suffix=active?"默认使用 "+(active.label||active.model):family.slice(0,2).map(p=>p.model).join("、")+(family.length>2?" 等":"");
    return family.length+" 个模型 · "+suffix;
  }
  function namedRow(p:CustomService){
    return <NamedService key={p.id+p.rev} item={p} group={groupDescription(p.id)} usage={familyUsage(p.id)}
      manage={()=>{open({kind:p.kind,id:p.id});report("");prompt(undefined);}} added={offer===p.id}
      check={checks[p.rev]} mark={value=>setChecks(previous=>({...previous,[p.rev]:value}))}/>;
  }
  function oldLocal(id:Account){
    return id==="api"?localAddress(d.endpoint):id==="speech"&&!!speech&&localAddress(speech.endpoint);
  }
  function legacyRow(id:Account){
    const kind=id==="speech"?"asr":id==="moss"?"tts":"chat";
    const info=id==="api"?d.model:id==="speech"?speech?.model:id==="moss"?"英文示范与点词":
      id==="codex"?"共用本机的 Codex 登录":label(id);
    const disabled=(id==="api"||!!officialProfile(id))&&!isReady(id);
    const status=id==="codex"?"已登录":disabled?"需补充密钥":"未测试";
    return <NamedService key={id} item={{
      id,kind,label:accountNames[id],detail:info||"已保存的接口",status,disabled,
      model:id==="speech"?speech?.model??"":id==="api"?d.model:"",
      endpoint:id==="api"?d.endpoint:id==="speech"?speech?.endpoint??"":"",
      local:oldLocal(id),chatArgs:()=>serviceArgs("chat",{...d,provider:id},chat.token),
    }} group={groupDescription(id)} usage={familyUsage(id)} manage={()=>navigate(oldLocal(id)?"local":"accounts",id)}
      check={checks[id]} mark={value=>setChecks(previous=>({...previous,[id]:value}))}/>;
  }
  function confirmation(){
    const saved=profiles.find(p=>p.id===offer);
    return notice&&<div className="svc-receipt" role="status">
      <span><Check size={16}/>{notice}</span>
      {saved&&<div className="svc-actions">
        {(saved.kind==="chat"?routes.ai:saved.kind==="asr"?resolved.asr:resolved.tts)!==saved.id&&
          <button disabled={saved.kind==="chat"&&pet.busy&&routes.pet==="default"}
            onClick={()=>applyDefault(saved.id)}>设为默认</button>}
        <button onClick={()=>navigate("assign")}>去分配<ChevronRight size={14}/></button>
      </div>}
    </div>;
  }
  function catalogPage(isLocal:boolean){
    const saved=profiles.filter(p=>p.local===isLocal&&(!p.account||p.id===p.account)).sort((a,b)=>Number(b.id===offer)-Number(a.id===offer));
    const accounts=linked.filter(id=>oldLocal(id)===isLocal);
    const empty=!saved.length&&!accounts.length;
    const heading=isLocal?"本地模型":"我的服务";
    const title=isLocal?"添加本机接口":"添加服务";
    const SectionIcon=isLocal?Cpu:KeyRound;
    const group=(speechGroup:boolean)=>{
      const old=accounts.filter(id=>(id==="speech"||id==="moss")===speechGroup);
      const items=saved.filter(p=>(p.kind!=="chat")===speechGroup);
      if(!old.length&&!items.length)return null;
      return <div className="svc-group">
        <h3>{speechGroup?"语音":"问答与学习"}</h3>
        {old.map(legacyRow)}{items.map(namedRow)}
      </div>;
    };
    return <>
      <section className="svc-directory" aria-label={isLocal?"本地服务":"服务列表"}>
        <div className="sc-title">
          <h2><SectionIcon size={18}/>{heading}</h2>
          <button className={adding?"":"primary"} aria-expanded={adding} onClick={()=>{add(!adding);prompt(undefined);report("");}}>
            {!adding&&<CirclePlus size={16}/>}{adding?"取消添加":title}
          </button>
        </div>
        <p className="svc-sub">{isLocal?"接入 Ollama 等软件提供的接口。使用前，请先在对应软件里启动模型。":
          "管理云端 API 和登录账户。电脑上运行的模型在「本地模型」里。"}</p>
        {adding&&<ServiceChoices local={isLocal} choose={kind=>open({kind})}/>}
        {confirmation()}
        {waiting&&!error?<small>正在读取服务…</small>:empty?!adding&&
          <div className="svc-blank">
            <b>{isLocal?"还没有接入其他软件":"还没有添加云端服务"}</b>
            <small>{isLocal?"只用下面的内置模型，可以跳过这一步。":"有 API 密钥时点「添加服务」，保存后就能分配给问答、桌宠或语音。"}</small>
            {!isLocal&&<button onClick={()=>navigate("local")}>查看本地模型<ChevronRight size={14}/></button>}
          </div>:<>{group(false)}{group(true)}</>}
      </section>
      {isLocal&&<section className="svc-directory svc-builtins" aria-label="内置模型">
        <div className="sc-title"><h2><Monitor size={18}/>知时内置</h2><small>使用时自动启动</small></div>
        <QwenSettings pack={qwen} usage={usage("qwen")} selected={resolved.english==="qwen"} choose={()=>voice({english:"qwen"})}/>
        <VoiceSettings usage={usage("local")} onInstalled={setLocal}
          selectInput={resolved.input==="local"?undefined:()=>voice({input:"local"})}/>
      </section>}
    </>;
  }
  function offerDefault(id:NonNullable<typeof offer>,kind:CustomKind){
    return <div className="sc-offer">
      <span>设为默认{kind==="chat"?" AI":kind==="tts"?"语音合成":"语音识别"}？</span>
      <button className="primary" disabled={kind==="chat"&&pet.busy&&routes.pet==="default"}
        onClick={()=>applyDefault(id)}>设为默认</button>
    </div>;
  }
  const mossEditor=<MossSettings onChange={(s,added)=>{
    setMoss(!!s.profile);record(voiceRoutes());if(added||!s.profile)prompt(added?"moss":undefined);
  }}/>;
  function savedService(id:string,kind:CustomKind){
    if(!isCustom(id))return;
    const saved=customService(id,kind);
    navigate(saved?.local?"local":"accounts");prompt(id);
    report("已保存「"+(saved?.label??"服务")+"」，没有发送请求。");chat.clearError();
  }
  function manager(id:string){
    const family=familyFor(id);
    if(!family.length)return null;
    const root=family[0];
    const kind=root.kind;
    const locked=pet.busy&&family.some(p=>p.id===live.provider||p.id===audio.live);
    return <>
      {locked&&<small>请先停止实时陪伴，再修改正在使用的服务。</small>}
      <ModelManager key={root.id} family={family} initial={id} accountChange={accountChange}
        current={kind==="chat"?routes.ai:kind==="asr"?resolved.asr:resolved.tts}
        ready={!root.official||isReady(root.id)} locked={locked} canDefault={kind!=="chat"||!pet.busy||routes.pet!=="default"}
        title={model=>kind==="chat"?label(model):speechName(model)} usage={usage}
        assign={()=>navigate("assign")} makeDefault={model=>applyDefault(model as ModelId)}
        saved={model=>savedService(model,kind)} removed={()=>{navigate(tab);report("已移除服务，原有分配不会自动换成其他服务。");}}/>
    </>;
  }
  function editor({kind,id,initial}:ProfileEdit){
    const p=id?customService(id,kind):undefined;
    const root=p?familyFor(p.id)[0]:undefined;
    const presets=kind==="chat"&&!p&&tab==="accounts"&&native?<details className="sm-presets">
      <summary>使用官方预设</summary>
      <div className="svc-actions">{(["deepseek","kimi","glm","openrouter"] as const).map(id=>
        <button type="button" key={id} onClick={()=>navigate("accounts",id)}>{accountNames[id]}</button>)}</div>
      <small>使用官方地址与专属思考模式。其他服务可直接填写下方表单。</small>
    </details>:undefined;
    return <section className="ai-service" aria-label="自定义服务">
      <div className="sc-title">
        <h2>{p?root?.official?accountNames[credentialTab(root.official) as Account]:customLabel(root as CustomService):tab==="local"?kindInfo[kind].local:kindInfo[kind].title}</h2>
        <button onClick={()=>navigate(tab)}>返回列表</button>
      </div>
      {id?p?manager(initial&&customService(initial,kind)?initial:p.id):<p>服务已移除。</p>:<CustomServiceForm key={kind} kind={kind} presets={presets}
        localOnly={tab==="local"} locked={false} done={next=>savedService(next,kind)} removed={()=>navigate(tab)}/>}
      {notice&&<p role="status">{notice}</p>}
      {kind==="tts"&&!p&&tab==="accounts"&&native&&!moss&&<details>
        <summary>使用 MOSS 专用音色库</summary>{mossEditor}
      </details>}
      {offer==="moss"&&offerDefault("moss","tts")}
    </section>;
  }
  function accounts(){
    if(!account)return catalogPage(tab==="local");
    const builtin=!!officialProfile(account);
    const locked=pet.busy&&(credentialTab(live.provider)===account||familyFor(account).some(p=>p.id===live.provider));
    return <section className="ai-service" aria-label="服务详情" key={account}>
      <div className="sc-title"><h2>{accountNames[account]}</h2>
        <button onClick={()=>navigate(tab)}>返回列表</button>
      </div>
      {locked&&!builtin&&<p>请先停止实时陪伴，再修改正在使用的服务。</p>}
      {account==="speech"?<SpeechSettings onChange={(p,added)=>{
        setSpeech(p);record(voiceRoutes());prompt(added?"speech":undefined);
      }}/>:account==="moss"?mossEditor:<AccountEditor {...chat} active={account}
        busy={locked} connections={catalog} changed={ok=>{
          resetChecks(n=>n+1);setChecks({});void catalog.refresh();prompt(ok&&!routes.ai&&!builtin?account:undefined);report("");
        }}/>}
      {builtin&&manager(account)}
      {notice&&<p className="settingOk" role="status">{notice}</p>}
      {!builtin&&(offer===account||(!routes.ai&&account!=="speech"&&account!=="moss"&&isReady(account)))&&
        offerDefault(account,account==="speech"?"asr":account==="moss"?"tts":"chat")}
    </section>;
  }
  return <div className="sc-center">
    <nav aria-label="AI 服务中心">
      {tabs.map(([key,text,Icon])=><button key={key} aria-pressed={tab===key}
        onClick={()=>navigate(key)}><Icon size={16}/>{text}</button>)}
    </nav>
    {error&&<small role="alert">{error}</small>}
    {edit?editor(edit):tab==="assign"?assignments():accounts()}
  </div>;
}
