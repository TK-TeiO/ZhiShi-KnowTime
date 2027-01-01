import {customService,isCustom,localAddress} from "./customServices";
import {useLayoutEffect, useRef, useState, type RefObject} from "react";
import { LoaderCircle, Mic, Square, X } from "lucide-react";
import { call, native } from "./model";
import { ClipRecorder, encode } from "./audioTap";
import { insertSpeech } from "./englishPractice";
import { stopReading } from "./reading";
import {resolveVoice, voiceRoutes} from "./voiceRoutes";
import { PartialText } from "./localSpeech";
import { uploadSeconds } from "./voiceVad";

export type SpeechProfile = {endpoint:string; model:string; id?:string; rev?:string};
export const getSpeech = () => call<SpeechProfile|null>("speech_profile", {action:"get"});
type Target = RefObject<HTMLTextAreaElement | null>;
type Recording = {area:HTMLTextAreaElement; original:string; start:number; end:number};
type Props = {target:Target; trial?:SpeechProfile|"local"; disabled?:boolean; placeholderText?:string; change?:(value:string)=>void};

export function Dictation(props: Props) {
  const [opened, open] = useState<Recording>();
  useLayoutEffect(()=>{ if(props.disabled) open(undefined); },[props.disabled]);
  function begin(){
    const area = props.target.current;
    if(!area || area.disabled || area.readOnly) return;
    const preset = props.placeholderText === area.value;
    stopReading();
    open({area,original:area.value,start:preset?0:area.selectionStart,end:preset?area.value.length:area.selectionEnd});
  }
  if (opened && !props.disabled)
    return <RecordingBar {...props} recording={opened} close={()=>open(undefined)}/>;
  return <button type="button" className="voice-trigger file" title="语音输入" aria-label="语音输入"
    disabled={props.disabled} onClick={begin}><Mic size={17}/><span>语音输入</span></button>;
}

function clock(seconds:number) {
  return Math.floor(seconds/60)+":"+String(Math.floor(seconds%60)).padStart(2,"0");
}

function RecordingBar({recording,change,target,close,trial}:Props & {recording:Recording;close:()=>void}){
  const bar = useRef<HTMLDivElement>(null);
  const job = useRef<ClipRecorder | undefined>(undefined);
  const alive = useRef(false);
  const clip = useRef<Int16Array | undefined>(undefined);
  const pending = useRef(Promise.resolve(""));
  const [stage, setStage] = useState<"init"|"record"|"confirm"|"wait"|"error">("init");
  const [meter, show] = useState({time:0,level:0});
  const [profile, route] = useState<SpeechProfile|null>(null);
  const [error, warn] = useState("");
  const [dictated, recover] = useState("");
  const [draft,showDraft]=useState("");
  const preview=useRef(new PartialText(pcm=>call<string>("voice_input",{pcm:encode(pcm),preview:true}),text=>{
    if(alive.current)showDraft(text);
  }));
  function stop(){
    preview.current.clear();
    alive.current = false;
    job.current?.stop();
    clip.current = undefined;
  }
  function quit(){
    stop();
    close();
  }
  function fail(text:string, partial=""){
    if(!alive.current) return;
    stop();
    recover(partial);
    warn(text);
    setStage("error");
  }

  // Only one local recognition call at a time. Stop drains the last part,
  // cancel invalidates both the in-flight result and any queued samples.
  function enqueue(part:Int16Array) {
    preview.current.clear();showDraft("");
    pending.current = pending.current.then(async previous=>{
      if(!alive.current) return "";
      try {
        const text=(await call<string>("voice_input",{pcm:encode(part)})).trim();
        return insertSpeech(previous,previous.length,previous.length,text,-1)?.text ?? previous;
      } catch(e) {
        fail(typeof e==="string"?e:"本机听写失败，请检查语音包。",previous);
        return "";
      }
    });
  }

  function write(result:string, atCursor=false) {
    const {area,original,start,end}=recording;
    const updated=atCursor
      ? insertSpeech(area.value,area.selectionStart,area.selectionEnd,result,area.maxLength)
      : insertSpeech(original,start,end,result,area.maxLength);
    if (!updated || area !== target.current || !area.isConnected || (!atCursor && area.value!==original) || area.disabled || area.readOnly) {
      const warning=updated?"原文已变化，已保留你的编辑。":"文字超出输入框长度，请复制需要的部分。";
      if (atCursor) warn(warning);
      else fail(warning,result);
      return;
    }
    const focus = document.activeElement;
    const restore = focus===area || focus===document.body || bar.current?.contains(focus);
    if (change) change(updated.text);
    else {
      area.value=updated.text;
      area.dispatchEvent(new Event("input",{bubbles:true}));
    }
    quit();
    if (restore) requestAnimationFrame(()=>{
      if(area===target.current && area.isConnected && area.value===updated.text &&
        (document.activeElement===document.body || document.activeElement===area)){
        area.focus({preventScroll:true});
        area.setSelectionRange(updated.cursor,updated.cursor);
      }
    });
  }

  async function convert(p:SpeechProfile|null) {
    const sound = clip.current;
    if (!alive.current || (p && !sound)) return;
    clip.current = undefined;
    setStage("wait");
    try {
      const result = p && sound
        ? (await call<string>("transcribe_clip",{...p,pcm:encode(sound)})).trim()
        : await pending.current;
      if (!alive.current) return;
      if (!result) return fail("没有听清，请检查麦克风后再试。");
      write(result);
    } catch(e){
      fail(typeof e==="string"?e:"听写失败，请检查转写设置。");
    }
  }

  function finish(p:SpeechProfile|null) {
    if (!alive.current || !job.current) return;
    preview.current.clear();
    const data=job.current.stop(true);
    job.current=undefined;
    if (!p) return void convert(null);
    if (!data) return fail("没有录到清晰的声音，请检查麦克风后再试。");
    clip.current=data;
    setStage("confirm");
  }

  useLayoutEffect(()=>{
    alive.current=true;
    const recorder=job.current=new ClipRecorder();
    let cancelled=false;
    async function start(){
      if(!native) return fail("请在知时 Windows 版使用语音输入。这里也可以用 Win + H。");
      try{
        const config=voiceRoutes();
        const choice=trial==="local"?"local":config.input&&config.input!=="default"?config.input:config.asr;
        const named=trial&&trial!=="local"?trial:isCustom(choice)?customService(choice,"asr"):undefined;
        const p:SpeechProfile|null=named?{id:named.id,rev:named.rev,endpoint:named.endpoint,model:named.model}
          :choice==="local"||isCustom(choice)?null:await getSpeech();
        if(!p && !trial && resolveVoice(config,false,false).input!=="local"){
          if(!cancelled)fail("所选转写 API 尚未配置。请在「AI 服务中心」重新选择听写服务。");
          return;
        }
        if (cancelled) return;
        route(p);
        if(!p && !(await call<{asr:boolean}>("voice_status")).asr){
          if(!cancelled) fail("请到「设置 → AI 服务中心 → 本地模型」安装本机听写模型，或设置转写 API。也可以在输入框按 Win + H。");
          return;
        }
        if(cancelled) return;
        if(!p)void call("voice_input",{pcm:"",warm:true}).catch(()=>{});
        await recorder.start((time,level)=>{
          if(!cancelled) {show({time,level}); setStage("record");}
        },()=>{if(!cancelled)finish(p);},p?undefined:enqueue,p?undefined:part=>preview.current.push(part));
      }catch(e){
        if(cancelled) return;
        if(typeof e==="string") fail(e);
        else if(e instanceof DOMException && e.name==="NotAllowedError") fail("未获得麦克风权限。请在 Windows 隐私设置中允许桌面应用使用麦克风。");
        else fail(e instanceof Error && !(e instanceof DOMException) && e.message.includes("麦克风")
          ? e.message : "麦克风不可用，请检查设备和权限，或在输入框按 Win + H。");
      }
    }
    function leave(){ if(document.hidden && alive.current) quit(); }
    function escape(e:KeyboardEvent){
      if(e.key==="Escape" && !e.isComposing && e.target instanceof Element &&
        bar.current?.closest("dialog")===e.target.closest("dialog")){
        e.preventDefault();
        e.stopPropagation();
        quit();
      }
    }
    document.addEventListener("keydown",escape,true);
    document.addEventListener("visibilitychange",leave);
    window.addEventListener("pagehide",quit);
    void start();
    return ()=>{
      cancelled=true;
      stop();
      document.removeEventListener("keydown",escape,true);
      document.removeEventListener("visibilitychange",leave);
      window.removeEventListener("pagehide",quit);
    };
  },[]);
  const cancel = stage==="error"?"知道了":stage==="wait"?"放弃结果":"取消";
  return <div ref={bar} className={"voice-bar voice-"+stage} role="group" aria-label="语音输入">
    {stage==="record" ? <>
      <button type="button" className="voice-finish" onClick={()=>finish(profile)} aria-label="说完了"
        title={profile?"停止录音，确认后才会发送":"结束本机听写并填入文字"}>
        <Square size={12} fill="currentColor"/>说完了
      </button>
      <meter min={0} max={1} value={meter.level} aria-label="音量"/>
      <time>{clock(meter.time)}{profile&&" / "+clock(uploadSeconds)}</time>
      {profile&&<span>API · 待确认</span>}
      {!profile&&draft&&<small className="asr-draft" title={draft}>暂听 · {draft.slice(-36)}</small>}
    </> : stage==="confirm" && profile ? <>
      <span className="voice-destination">将录音交给 {profile.endpoint} · {profile.model}{localAddress(profile.endpoint)?"（本机接口）":"，可能计费。"}</span>
      <button type="button" className="voice-finish" onClick={()=>void convert(profile)}>发送录音转写</button>
    </> : stage==="error" ? <>
      <span role="alert">{error}</span>
      {dictated&&<>
        <div className="voice-result" tabIndex={0} aria-label="转写结果">{dictated}</div>
        <button type="button" className="voice-finish" onClick={()=>write(dictated,true)}>插入光标处</button>
      </>}
    </> : <span role="status"><LoaderCircle size={15}/>{stage==="init"?"准备麦克风…":profile?"录音已发送，转写中…":"本机转写中…"}</span>}
    <button type="button" className="voice-cancel" aria-label={cancel} title={cancel} onClick={quit}>
      {stage==="error"?cancel:<X size={15}/>}
    </button>
  </div>;
}
