import {useRef,useState,useEffect} from "react";
import {call} from "./model";
import type {VoiceChoice} from "./liveSpeaker";
import type {MossVoice} from "./mossAudio";
import type {CaptureSession} from "./liveCapture";
import {timeLabel} from "./liveMemory";

export function ReplyOptions({choice,select,active,locked,status}:{
  choice?:VoiceChoice;select:(v?:VoiceChoice)=>void;active:CaptureSession|null;locked:boolean;status:string;
}){
  const [voices,list]=useState<MossVoice[]>([]);
  const [message,set]=useState("");
  const [loading,wait]=useState(false);
  const token=useRef(0);
  useEffect(()=>()=>{token.current++;},[]);
  async function load(){
    const id=++token.current;
    wait(true);set("");
    try{
      const result=await call<{rev:string;voices:MossVoice[]}>("pet_moss_voices");
      if(id!==token.current)return;
      if(!result.voices.length)throw "没有可用的普通话音色。";
      list(result.voices);
      select({rev:result.rev,voice:result.voices[0].id,stream:false,interrupt:false});
    }catch(e){if(id===token.current)set(String(e).slice(0,120));}
    finally{if(id===token.current)wait(false);}
  }
  useEffect(()=>{
    if(locked){token.current++;wait(false);set("");}
  },[locked]);
  return <section className="live-extras">
    <div><b>语音回复</b>
      {choice?<button onClick={()=>{active?.speaker.mute();select();}}>关闭语音</button>
        :!locked?<button disabled={loading} onClick={()=>void load()}>{loading?"正在获取音色…":"启用 MOSS 中文回复"}</button>:<small>仅文字</small>}
    </div>
    {choice&&!locked&&<>
      <select aria-label="桌宠中文音色" value={choice.voice} onChange={e=>select({...choice,voice:e.target.value})}>
        {voices.map(v=><option key={v.id} value={v.id}>{v.name} {v.gender}</option>)}
      </select>
      <label><input type="checkbox" checked={choice.stream} onChange={e=>select({...choice,stream:e.target.checked})}/>流式播放，格式不兼容时请改回整句</label>
      <label><input type="checkbox" checked={choice.interrupt} onChange={e=>select({...choice,interrupt:e.target.checked})}/>戴耳机时允许开口打断</label>
    </>}
    {choice&&locked&&<small>MOSS · {voices.find(v=>v.id===choice.voice)?.name} · {choice.stream?"流式":"整句"}</small>}
    {(!locked||choice)&&<small>仅本次开启。麦克风答复和主动搭话的短文本会发给 MOSS，可能计费。默认播放时暂停听写，手动提问只显示文字。</small>}
    {(message||status)&&<small role="status">{message||status}</small>}
  </section>;
}

export function SessionPanel({active,enabled,clear,toggle}:{
  active:CaptureSession|null;enabled:boolean;clear:()=>void;toggle:(enabled:boolean)=>void;
}){
  const view=active?.history.view();
  return <section className="live-extras">
    <div><b>本场记忆</b>
      <button aria-pressed={enabled} onClick={()=>toggle(!enabled)}>{enabled?"关闭并清空":"开启本场记忆"}</button>
    </div>
    <small>{enabled?"近 10 分钟对话和本场要点可随提问、自动观察发给桌宠服务。停止采集即清空，长期记忆单独管理。":"本场不留上下文。长期记忆仍按上方开关管理。"}</small>
    {enabled&&view&&<details>
      <summary>近期对话 {view.recent.length} 轮 · 本场要点 {view.events.length} 条</summary>
      <div className="live-recall">
        <b>本场要点</b>
        {!view.events.length&&<p>暂无要点</p>}
        {view.events.slice().reverse().map((e,i)=><p key={i}>{timeLabel(e.at-view.start)}　{e.text}</p>)}
        <b>近期对话</b>
        {view.recent.slice().reverse().map((t,i)=><p key={i}>{timeLabel(t.at-view.start)}　{t.question&&<>你说 · {t.question}<br/></>}桌宠 · {t.answer}</p>)}
      </div>
      <button onClick={clear}>清空本场记忆</button>
    </details>}
  </section>;
}
