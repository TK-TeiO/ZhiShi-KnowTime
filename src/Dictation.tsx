import {useEffect, useLayoutEffect, useRef, useState, type RefObject} from "react";
import {createPortal} from "react-dom";
import { Mic, Square, X } from "lucide-react";
import { call, native } from "./model";
import { ClipRecorder, encode } from "./audioTap";
import { insertSpeech } from "./englishPractice";
import { stopReading } from "./reading";

export type SpeechProfile = {endpoint:string; model:string};
export const getSpeech = () => call<SpeechProfile|null>("speech_profile", {action:"get"});
type Target = RefObject<HTMLTextAreaElement | null>;
type Recording = {area:HTMLTextAreaElement; original:string; start:number; end:number};
type Props = {target:Target; disabled?:boolean; placeholderText?:string; change?:(value:string)=>void};

export function Dictation(props: Props) {
  const [opened, open] = useState<Recording>();
  function begin(){
    const area = props.target.current;
    if(!area || area.disabled || area.readOnly) return;
    const preset = props.placeholderText === area.value;
    stopReading();
    open({area,original:area.value,start:preset?0:area.selectionStart,end:preset?area.value.length:area.selectionEnd});
  }
  return <>
    <button type="button" className="voice-trigger file" title="语音输入" aria-label="语音输入"
      disabled={props.disabled} onClick={begin}><Mic size={17}/><span>语音输入</span></button>
    {opened && createPortal(<RecordingDialog {...props} recording={opened} close={()=>open(undefined)}/>,
      opened.area.closest(".shell") ?? document.body)}
  </>;
}

function RecordingDialog({recording,change,disabled,target,close}:Props & {recording:Recording;close:()=>void}){
  const dialog = useRef<HTMLDialogElement>(null);
  const job = useRef<ClipRecorder | undefined>(undefined);
  const alive = useRef(false);
  const clip = useRef<Int16Array | undefined>(undefined);
  const [stage, setStage] = useState<"init"|"record"|"confirm"|"wait"|"error">("init");
  const [meter, show] = useState({time:0,level:0});
  const [profile, route] = useState<SpeechProfile|null>(null);
  const [error, warn] = useState("");
  const [dictated, recover] = useState("");
  function quit(){
    alive.current = false;
    job.current?.stop();
    clip.current = undefined;
    close();
  }
  function fail(text:string){
    if(!alive.current) return;
    job.current?.stop();
    warn(text);
    setStage("error");
  }
  async function convert(p:SpeechProfile|null) {
    const sound = clip.current;
    if (!sound || !alive.current) return;
    clip.current = undefined;
    setStage("wait");
    try {
      const pcm=encode(sound);
      const result = (await (p ? call<string>("transcribe_clip",{...p,pcm}) : call<string>("voice_input",{pcm}))).trim();
      if (!alive.current) return;
      if (!result) return fail("没有听清这句，请再说一次。");
      const {area,original,start,end}=recording;
      const updated=insertSpeech(original,start,end,result,area.maxLength);
      if (!updated || area !== target.current || !area.isConnected || area.value!==original || area.disabled || area.readOnly) {
        recover(result);
        return fail("原文已变化或文字过长，保留了原文。可以复制下方转写结果。");
      }
      if (change) change(updated.text);
      else {
        area.value=updated.text;
        area.dispatchEvent(new Event("input",{bubbles:true}));
      }
      quit();
      requestAnimationFrame(()=>{
        if(area===target.current && area.isConnected && area.value===updated.text){
          area.focus();
          area.setSelectionRange(updated.cursor,updated.cursor);
        }
      });
    } catch(e){
      fail(typeof e==="string"?e:"听写失败，请检查转写设置。");
    }
  }
  function finish(p:SpeechProfile|null, consent:boolean) {
    if (!alive.current) return;
    const data=job.current?.stop(true);
    if (!data) return fail("没有录到清晰的声音，请检查麦克风后再试。");
    clip.current=data;
    if (p && !consent) setStage("confirm");
    else void convert(p);
  }

  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    alive.current=true;
    const recorder=job.current=new ClipRecorder();
    let cancelled=false;
    async function start(){
      if(!native) return fail("请在知时 Windows 版使用语音输入。这里也可以用 Win + H。");
      try{
        const p=await getSpeech();
        if (cancelled) return;
        route(p);
        if(!p && !(await call<{asr:boolean}>("voice_status")).asr){
          if(!cancelled) fail("请到「设置 → 桌宠与语音」安装本机千问语音包，或设置转写 API。也可以在输入框按 Win + H。");
          return;
        }
        if(cancelled) return;
        await recorder.start((time,level)=>{
          if(!cancelled) {show({time,level}); setStage("record");}
        },()=>{if(!cancelled)finish(p,false);});
      }catch(e){
        if(cancelled) return;
        if(typeof e==="string") fail(e);
        else if(e instanceof DOMException && e.name==="NotAllowedError") fail("未获得麦克风权限。请在 Windows 隐私设置中允许桌面应用使用麦克风。");
        else fail(e instanceof Error && !(e instanceof DOMException) && e.message.includes("麦克风")
          ? e.message : "麦克风不可用，请检查设备和权限，或在输入框按 Win + H。");
      }
    }
    function leave(){ if(document.hidden) quit(); }
    document.addEventListener("visibilitychange",leave);
    window.addEventListener("pagehide",quit);
    void start();
    return ()=>{
      cancelled=true;
      alive.current=false;
      recorder.stop();
      clip.current=undefined;
      document.removeEventListener("visibilitychange",leave);
      window.removeEventListener("pagehide",quit);
      el.close();
    };
  },[]);
  useEffect(()=>{ if(disabled) quit(); },[disabled]);
  const online=profile!==null;
  return <dialog ref={dialog} className="voice-dialog" aria-label="语音输入" onCancel={e=>{e.preventDefault();quit();}}
      onKeyDown={e=>e.stopPropagation()}>
    <div className="voice-line"><Mic/><strong aria-live="polite">{
      stage==="init"?"准备麦克风…":stage==="record"?"请说话":stage==="confirm"?"录音已停止":
      stage==="error"?"未写入文字":online?"正在请求转写…":"正在本机听写…"
    }</strong><button type="button" aria-label="关闭语音输入" onClick={quit}><X size={17}/></button></div>
    {stage==="record" && <div className="voice-line">
      <meter min={0} max={1} value={meter.level} aria-label="音量"/>
      <span>{meter.time.toFixed(1)} / 15 秒</span>
    </div>}
    {stage==="error" ? <p role="alert">{error}</p> : stage!=="init" && <>
      <p>{online ? stage==="wait" ? "这段录音已交给语音服务，关闭后将忽略结果。"
        : "确认后仅把这段录音交给下方服务转写，可能产生费用。取消会丢弃录音。"
        : "千问在本机转写，录音不上传。"}文字填入后可修改，不会自动提交。</p>
      {online&&<small className="voice-host">{profile.endpoint} · {profile.model}</small>}
    </>}
    {dictated&&<textarea aria-label="转写结果" readOnly rows={3} value={dictated} onFocus={e=>e.target.select()}/>}
    <div className="voice-actions">
      <button type="button" onClick={quit}>{stage==="error"?"知道了":stage==="wait"?"放弃结果":"取消"}</button>
      {stage==="record"&&<button type="button" className="primary" onClick={()=>finish(profile,true)}>
        <Square size={14}/>{online?"停止并发送录音转写":"说完了"}</button>}
      {stage==="confirm"&&<button type="button" className="primary" onClick={()=>void convert(profile)}>发送录音转写</button>}
    </div>
  </dialog>;
}
