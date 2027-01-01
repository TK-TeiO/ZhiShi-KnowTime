import { useEffect, useState } from "react";
import { Download, Mic } from "lucide-react";
import {ServiceRow,RowState,TrialInput} from "./ServiceDirectory";
import { call, native } from "./model";

const names={q5:"千问 1.7B Q5",moss:"MOSS 0.9B Q5",small:"千问 0.6B"};
type Id=keyof typeof names;
type LocalInfo=Record<Id,boolean>&{model:Id;device:string;hints:number;ms:number;peak:number};
type Pack = {
  local?:LocalInfo;
  asr: boolean;
  asrState?: "loaded"|"busy"|"idle"|"error";
  install?: null | { active: false; error: string } |
    { active: true; stage: string; percent: number; bytes: number; total: number };
};

export function VoiceDevice(){
  const [info,set]=useState<LocalInfo>();
  useEffect(()=>{
    if(!native)return;
    let stopped=false,timer:number;
    async function poll(){
      try{
        const next=await call<Pack>("voice_status");
        if(!stopped)set(next.local);
      }catch{/* Device status is optional */}
      if(!stopped)timer=window.setTimeout(poll,1700);
    }
    void poll();return ()=>{stopped=true;clearTimeout(timer)};
  },[]);
  if(!info)return null;
  return <small className="voice-device">{names[info.model]} · {info.model==="small"?"CPU":info.device}
    {info.device.startsWith("Vulkan")&&info.peak>0?" · 显存峰值 "+info.peak+" MiB":""}
    {info.hints>0&&info.model!=="small"?" · 上次带入 "+info.hints+" 个热词":""}</small>;
}

export function VoiceSettings({ compact = false, usage, selectInput, onInstalled }: {
  compact?: boolean;usage?:string;selectInput?:()=>void;onInstalled?:(ok:boolean)=>void;
}) {
  const [trial,show]=useState(false);
  const [pack, setPack] = useState<Pack>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = pack?.install?.active === true;
  useEffect(() => {
    if (!native || busy) return;
    let stopped = false;
    let timer: number;
    async function refresh() {
      try {
        const next = await call<Pack>("voice_status");
        if (stopped) return;
        setPack(next);
        if (next.install?.active || usage) timer = window.setTimeout(refresh, next.install?.active?500:2500);
      } catch {
        if (!stopped) setError("无法检查语音包，请重新打开设置。");
      }
    }
    void refresh();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [busy, active, !!usage]);
  useEffect(()=>{if(pack)onInstalled?.(pack.asr);},[pack?.asr,onInstalled]);

  async function change(cancel: boolean,id?:Id) {
    setBusy(true);
    setError("");
    try {
      if(id&&pack?.local?.[id]&&!cancel) await call("voice_select",{model:id});
      else await call("install_voice", { cancel,model:id==="small"?undefined:id });
      setPack(await call<Pack>("voice_status"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const local=pack?.local;
  const chosen=local?.model??"small";
  const info=local&&chosen!=="small"?local.device:"CPU";
  const label=names[chosen]+" · "+info;
  if (compact && !pack) return null;
  const progress = pack?.install;
  const message = error || (!progress?.active && progress?.error);
  const options=local&&<details className="asr-models">
    <summary>{compact?label:"选择听写模型"} · {active?"安装中":"下载与切换"}</summary>
    {(["q5","moss","small"] as const).map(id=><div key={id}>
      <span>{names[id]}<small>{id==="q5"?"高精度 · 1.52 GB":id==="moss"?"轻量显卡 · 700 MB":"CPU 备用 · 887 MB"}</small></span>
      <button type="button" aria-label={names[id]+(local[id]?chosen===id?" 已选":" 使用":" 下载")}
        disabled={active||busy||trial||(chosen===id&&local[id])} onClick={()=>void change(false,id)}>
        {local[id]?chosen===id?"已选":"使用":"下载"}</button>
    </div>)}
    <small>Q5 首次另下载 18 MB 运行库。下载完成后点「使用」，本机输入与陪伴共用。优先独显，显存紧张时转 CPU。临时字幕会修正，MOSS 在 CPU 上只出整句。首次预热可能需要几十秒。</small>
    {active&&<button type="button" disabled={busy} onClick={()=>void change(true)}>取消安装</button>}
  </details>;
  const controls = native && (!pack?.asr||active||message) && (
    <div className="voice-install">
      {progress?.active && (
        <div role="status">
          <span>{progress.stage} · {progress.percent}%</span>
          <progress max={100} value={progress.percent} aria-label="语音包安装进度" />
          <small>{Math.floor(progress.bytes / 1000000)} / {Math.ceil(progress.total / 1000000)} MB · 可以切换页面，请保持知时运行</small>
        </div>
      )}
      {!active && !pack?.asr && <small>从 GitHub 下载千问听写模型和运行库，约 887 MB。安装时请预留 2.2 GB 空间。</small>}
      {message && <span role="alert">{message}</span>}
      {pack && !pack.asr && !active && <button type="button" className={active ? "" : "primary"} disabled={busy}
        onClick={() => void change(active)}>
        {!active && <Download size={16} />}
        {active ? "取消安装" : message ? "重新下载安装" : "一键下载安装"}
      </button>}
    </div>
  );
  if(usage){
    const state=pack?.asrState;
    const status=!native?"仅桌面版":active?"安装中":!pack?"检查中":!pack.asr?"未安装":
      state==="busy"?"使用中":state==="loaded"?"已加载":state==="error"?"需要重启":"已安装 · 按需启动";
    return <ServiceRow kind="asr" name="本机听写" description={label} usage={pack?.asr?usage:"把录音转成文字"}
      status={<RowState tone={state==="busy"||active?"busy":state==="loaded"?"ok":state==="error"?"bad":"idle"}>{status}</RowState>}
      actions={pack?.asr?<><button aria-expanded={trial} onClick={()=>show(!trial)}><Mic size={15}/>{trial?"收起":"试转写"}</button>
        {selectInput&&<button onClick={selectInput}>用于语音输入</button>}</>:native&&pack?
        <button className="svc-install" disabled={busy} onClick={()=>void change(active)}>
          {!active&&<Download size={15}/>}{active?"取消安装":"一键下载安装"}</button>:null}>
      {options}
      {trial&&pack?.asr&&<TrialInput source="local" close={()=>show(false)}/>}
      {progress?.active?<div className="svc-download" role="status"><small>{progress.stage} · {progress.percent}%</small>
        <progress value={progress.percent} max={100} aria-label="听写安装进度"/></div>:
        !pack?.asr&&native&&<small className="svc-download">下载约 887 MB，安装时请预留 2.2 GB。安装不会开启麦克风。</small>}
      {message&&<small className="svc-error" role="alert">{message}</small>}
    </ServiceRow>;
  }
  if (compact) return <>{options}{controls}</>;
  return (
    <section className="ai-service" aria-label="本机听写">
      <div className="ai-heading">
        <Mic />
        <h2>本机听写</h2>
        <span role="status">{!native ? "仅桌面版" : active ? "安装中" :
          pack?.asr ? label : !pack && !error ? "检查中…" : "缺少语音包"}</span>
      </div>
      {options}{controls}
      <p>安装后可在输入框旁点麦克风使用本机听写，也可在「实时陪伴」连续听写。安装不会开启麦克风。</p>
    </section>
  );
}
