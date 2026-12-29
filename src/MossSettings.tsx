import {setVoiceRoutes,voiceRoutes,withoutLegacy} from "./voiceRoutes";
import {useEffect, useState} from "react";
import {Headphones, KeyRound, RefreshCw, Volume2} from "lucide-react";
import {call, native} from "./model";
import {clearReadings, getMoss, readAloud, stopReading, usePlayback, usePractice} from "./reading";
import type {MossProfile, MossState} from "./mossAudio";
import {ask} from "./PromptHost";

const sample = "Why does the moon look different every night?";
const models = [
  ["moss-tts-2.0-flash-preview","2.0 Flash Preview"],
  ["moss-tts-2.0-pro-preview","2.0 Pro Preview"],
];

export function MossSettings({onChange}:{onChange:(state:MossState,added:boolean)=>void}) {
  const [state,setState]=useState<MossState>();
  const [editing,edit]=useState(false);
  const [input,enter]=useState("");
  const [busy,wait]=useState(native);
  const [status,report]=useState("");
  const [error,warn]=useState("");
  const profile=state?.profile;
  const playback=usePlayback();
  const demo=playback?.owner==="moss-settings" ? playback : undefined;
  const {enabled}=usePractice();
  useEffect(()=>{
    let closed=false;
    if(native) void getMoss().then(s=>{if(!closed)setState(s);})
      .catch(()=>{if(!closed)warn("无法读取 MOSS 配置，可以重新连接或清除。");})
      .finally(()=>{if(!closed)wait(false);});
    return ()=>{closed=true;stopReading("moss-settings");};
  },[]);

  async function update(action:"save"|"env"|"refresh"|"choose"|"clear", choice?:Partial<MossProfile>) {
    if(busy)return;
    if(action==="clear" && !await ask({title:"断开 MOSS 英语朗读？",subject:"MOSS",
      icon:KeyRound,action:"断开",danger:true,
      message:"本机将移除朗读配置和缓存。不会撤销服务商的密钥，也不会删除系统环境变量。"}))return;
    wait(true);warn("");report("");
    if(action==="choose" && choice?.auto!==undefined)stopReading();
    else clearReadings();
    const args = action==="save" ? {key:input.trim()} : action==="choose" && profile ?
      {voice:profile.voice,model:profile.model,auto:profile.auto,...choice} : {};
    try {
      if (!profile && (action==="save" || action==="env")) setVoiceRoutes(withoutLegacy(voiceRoutes(),"tts"));
      const next=await call<MossState>("moss_profile",{action,rev:profile?.rev,...args});
      setState(next);
      if(action==="clear") setVoiceRoutes(withoutLegacy(voiceRoutes(),"tts"));
      onChange(next,!profile && !!next.profile);
      enter("");edit(false);
      report(action==="choose"?"已保存在本机。":action==="clear"?"已断开 MOSS。":
        "已获取 "+next.profile?.voices.length+" 个英文音色。点「试听」听当前声音。");
    } catch(e){warn(typeof e==="string"?e:"设置未保存，请重试。");}
    finally{wait(false);}
  }

  if(!native)return <p>请在知时桌面版的「AI 服务中心」里连接 MOSS 英语朗读。</p>;
  const groups=profile?[...new Set(profile.voices.map(v=>v.accent+v.gender))]:[];
  return <div className="moss-settings" role="group" aria-label="MOSS 英语朗读">
    <div className="voice-line">
      <Headphones size={18}/><strong>MOSS 英语朗读</strong>
      <span>{profile?profile.source==="environment"?"使用环境变量":"密钥已加密保存":busy?"检查中…":"未连接"}</span>
    </div>
    <p>仅把改好的英文或点选的单词发给 api.moss.cn，按 MOSS 账户计费。不附带原问题、录音或聊天记录。</p>
    {profile&&<>
      <div className="moss-controls">
        <label>朗读模型
          <select disabled={busy} value={profile.model} onChange={e=>void update("choose",{model:e.target.value})}>
            {models.map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label>英文音色
          <select disabled={busy} value={profile.voice} onChange={e=>void update("choose",{voice:e.target.value})}>
            {groups.map(group=><optgroup key={group} label={group}>
              {profile.voices.filter(v=>v.accent+v.gender===group).map(v=>
                <option key={v.id} value={v.id}>{group} · {v.name}</option>)}
            </optgroup>)}
          </select>
        </label>
      </div>
      <div className="moss-demo">
        <span lang="en">{sample}</span>
        <button type="button" className="primary" disabled={busy}
          onClick={()=>demo&&!demo.error?stopReading("moss-settings"):void readAloud("moss-settings",sample)}>
          <Volume2 size={15}/>{demo&&!demo.error?demo.preparing?"取消等待":"停止":"试听"}</button>
      </div>
      {demo?.error&&<small role="alert">{demo.error}</small>}
      <div className="en-options">
        <button type="button" className="en-switch" role="switch" aria-checked={profile.auto}
          disabled={busy||(!enabled&&!profile.auto)} onClick={()=>void update("choose",{auto:!profile.auto})}>
          <i aria-hidden="true"/>自动读改写句</button>
        <small>{enabled?profile.auto?"前台新回答会自动发给 MOSS 朗读改写句。":"仅在你点击时朗读。":"英语练习已关，自动朗读暂停。"}</small>
      </div>
      <small className="moss-help">当前窗口会暂存最近的读音。慢读和重播命中缓存时不重复请求，关闭程序后清空。</small>
    </>}
    {(!profile||editing)&&<div className="moss-connect">
      <label>MOSS API Key
        <input type="password" autoComplete="new-password" spellCheck={false} maxLength={512}
          disabled={busy} value={input} placeholder="只用于英文朗读" onChange={e=>{enter(e.target.value);warn("");report("");}}/>
      </label>
      <button type="button" className="primary" disabled={busy||!input.trim()} onClick={()=>void update("save")}>
        {busy?"检查中…":"验证并连接"}</button>
      <small>验证只查公开音色，成功后用当前 Windows 账户加密保存。连接后默认为手动朗读。</small>
      {state?.hasEnv&&<button type="button" disabled={busy} onClick={()=>void update("env")}>连接环境变量 MOSSTTS_API_KEY</button>}
    </div>}
    <div className="en-options moss-links">
      {profile&&<button type="button" disabled={busy} onClick={()=>{edit(!editing);enter("");report("");warn("");}}>
        {editing?"取消更换":"更换密钥"}</button>}
      {profile&&!editing&&<button type="button" disabled={busy} onClick={()=>void update("refresh")}>
        <RefreshCw size={14}/>刷新音色</button>}
      {(profile||(!state&&error))&&<button type="button" disabled={busy} onClick={()=>void update("clear")}>断开 MOSS</button>}
    </div>
    {profile?.source==="environment"&&!state?.hasEnv&&<small role="alert">当前进程没有读到 MOSSTTS_API_KEY，请检查环境变量或更换密钥。</small>}
    {status&&<small role="status">{status}</small>}
    {error&&<small role="alert">{error}</small>}
  </div>;
}
