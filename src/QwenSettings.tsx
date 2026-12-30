import {useCallback,useEffect,useRef,useState} from "react";
import {Check,Download,Headphones,Square,Volume2} from "lucide-react";
import {native,call} from "./model";
import {clearReadings,readAloud,stopReading,usePlayback} from "./reading";
import {qwenProfile,saveSpeaker,speakers,type Speaker} from "./qwenAudio";

type Pack={
  installed:boolean; loaded:boolean; loading:boolean;
  install:null|{active:boolean;stage?:string;percent?:number;error?:string};
};
export function useQwenPack(visible:boolean){
  const [state,set]=useState<Pack>();
  const [error,warn]=useState("");
  const last=useRef(0);
  const action=useCallback(async (action:"status"|"start"|"cancel"|"unload")=>{
    if(!native)return;
    const ticket=++last.current;
    try{
      const next=await call<Pack>("tts_pack",{action});
      if(last.current===ticket)set(next);
      if(action!=="status")warn("");
    }catch(e){warn(typeof e==="string"?e:"无法读取千问朗读包，请重新打开本地模型。");}
  },[]);
  useEffect(()=>{void action("status");},[visible,action]);
  const installing=state?.install?.active;
  useEffect(()=>{
    if(!native||(!installing&&!visible))return;
    const timer=setInterval(()=>void action("status"),installing?650:2000);
    return ()=>clearInterval(timer);
  },[action,visible,installing]);
  return {state,error,action};
}

const samples=[
  ["英语","Why does the moon look different every night?"],
  ["中文","今天的练习完成了，明天我们接着学。"],
  ["中英混读","今天就练这一句。Take your time. 慢慢来，别着急。"],
] as const;
const owner="qwen-settings";
export function QwenSettings({pack,selected,choose}:{
  pack:ReturnType<typeof useQwenPack>;selected:boolean;choose:()=>void;
}){
  const {state,error,action}=pack;
  const [profile,update]=useState(qwenProfile);
  const [sample,pick]=useState(0);
  const [issue,warn]=useState("");
  const reading=usePlayback();
  const current=reading?.owner===owner?reading:undefined;
  const playing=current&&!current.error;
  const install=state?.install;
  const problem=error||install?.error||current?.error||issue;
  useEffect(()=>()=>stopReading(owner),[]);
  function change(rev:Speaker,auto:boolean){
    try{
      saveSpeaker(rev,auto);
      if(rev!==profile.rev)clearReadings();
      update({rev,auto});warn("");
    }catch{warn("本机无法保存朗读偏好，请检查存储空间。");}
  }
  return <div className="sc-qwen sc-pack" role="group" aria-label="千问本机朗读">
    <div className="sc-title">
      <h2><Headphones size={18}/>千问朗读 <small>Qwen3-TTS 0.6B · 原权重加速版</small></h2>
      {state?.installed?<small className="qwen-state">{state.loading?"启动中":state.loaded?"已加载":"已安装 · 按需启动"}</small>
        :install?.active?<button onClick={()=>void action("cancel")}>取消安装</button>
        :<button className="primary" disabled={!native||!state} onClick={()=>void action("start")}>
          <Download size={15}/>一键下载安装</button>}
    </div>
    {state?.installed?<><p>首次朗读会自动加载模型，之后可连续点词。空闲 5 分钟后自动释放显存。</p>
      <div className="sc-title qwen-prefs">
        <label className="sc-field"><b>朗读音色</b>
          <select value={profile.rev} aria-label="朗读音色" onChange={e=>change(e.currentTarget.value as Speaker,profile.auto)}>
            {Object.entries(speakers).map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {selected?<small className="qwen-state"><Check size={15}/>已用于英语朗读</small>:
          <button className="primary" onClick={choose}>用于英语朗读</button>}
      </div>
      <div className="qwen-demo">
        <div className="sc-title">
          <div>{samples.map(([label],i)=><button key={label} aria-pressed={sample===i}
            onClick={()=>{stopReading(owner);pick(i);}}>{label}</button>)}</div>
          <button onClick={()=>playing?stopReading(owner):void readAloud(owner,samples[sample][1],1,false,"qwen")}>
            {playing?<><Square size={15}/>停止</>:<><Volume2 size={16}/>试听</>}</button>
        </div>
        <p>{samples[sample][1]}</p>
        {current?.preparing&&<small role="status">{current.stage??"正在准备读音…"}</small>}
      </div>
      <div className="sc-title">
        <label className="qwen-auto"><input type="checkbox" checked={profile.auto}
          onChange={e=>change(profile.rev,e.currentTarget.checked)}/>用千问时自动朗读改写句</label>
        {state.loaded&&<button disabled={!!playing} onClick={()=>void action("unload")}>释放显存</button>}
      </div>
    </>:<>
      <p>在电脑上读英文、中文和中英混合句。安装后点朗读就能用，无需配置接口。</p>
      {install?.active?<div role="status"><small>{install.stage} · {install.percent}%</small>
        <progress max={100} value={install.percent} aria-label="千问朗读安装进度"/></div>:
        <small>{!native?"请在 Windows 桌面版安装。":"下载约 5.47 GB，安装时请预留 17 GB。需要兼容的 NVIDIA 显卡和至少 4 GB 显存。"}</small>}
    </>}
    {problem&&<small role="alert">{problem}</small>}
  </div>;
}
