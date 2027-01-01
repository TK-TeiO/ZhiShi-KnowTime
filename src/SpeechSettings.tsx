import {useEffect, useState} from "react";
import {Languages} from "lucide-react";
import {call, native} from "./model";
import {getSpeech, type SpeechProfile} from "./Dictation";
import {PracticeExample, PracticeSwitch} from "./English";
import {setVoiceRoutes,voiceRoutes,withoutLegacy} from "./voiceRoutes";
import {uploadSeconds} from "./voiceVad";

const defaultUrl = "https://api.openai.com/v1/audio/transcriptions";
const defaultModel = "gpt-transcribe";
export function LearningSettings() {
  return <section className="ai-service speech-settings" aria-label="英语练习">
    <div className="ai-heading"><Languages/><h2>英语练习</h2></div>
    <div className="en-options"><PracticeSwitch/></div>
    <p>开启后，知识问答默认用中文答疑。英文提问先猜测本意，纠正拼写和表达。关闭后跟随提问语言。只按文字纠正，不给发音打分。</p>
    <p>在「AI 服务中心」选择朗读服务。可以听整句，也可以点单词跟读。</p>
    <PracticeExample/>
  </section>;
}

export function SpeechSettings({onChange}:{onChange:(p:SpeechProfile|null,added:boolean)=>void}) {
  const [current, setCurrent] = useState<SpeechProfile|null>();
  const [api, showApi] = useState(false);
  const [endpoint, address] = useState(defaultUrl);
  const [model, choose] = useState(defaultModel);
  const [key, enter] = useState("");
  const [busy, wait] = useState(false);
  const [status, report] = useState("");
  const [error, warn] = useState("");
  useEffect(()=>{
    if (!native) return;
    let closed=false;
    getSpeech().then(p=>{
      if (closed) return;
      setCurrent(p);
      if(p) { address(p.endpoint);choose(p.model); }
    },()=>{ if(!closed) warn("原语音配置无法读取，可以重新配置或清除。"); });
    return ()=>{closed=true;};
  },[]);
  async function save(useApi:boolean) {
    if(busy)return;
    wait(true);report("");warn("");
    try {
      if(useApi && !current) setVoiceRoutes(withoutLegacy(voiceRoutes(),"asr"));
      const p=await call<SpeechProfile|null>("speech_profile",useApi?
        {action:"save",endpoint:endpoint.trim(),model:model.trim(),key:key.trim()}:{action:"clear"});
      setCurrent(p);
      if(!p) setVoiceRoutes(withoutLegacy(voiceRoutes(),"asr"));
      onChange(p,!current && !!p);
      enter("");
      showApi(false);
      if(!p){ address(defaultUrl);choose(defaultModel); }
      report(p?"配置已保存。请在功能分配中选择使用，录音仍需逐次确认发送。":"已移除这项转写配置，其他服务已保留。");
    } catch(e){warn(typeof e==="string"?e:"保存失败，请重试。");}
    finally{wait(false);}
  }
  return <section className="ai-service speech-settings" aria-label="转写 API">
    <div className="voice-line"><strong>转写 API</strong><span>{!native?"仅桌面版":current?"已保存":current===null?"未配置":"待检查"}</span></div>
    {current&&<small className="voice-host">{current.endpoint} · {current.model}</small>}
    <p>点输入框旁的麦克风开始，点「说完了」结束。本机模型会分段听写，停顿时可以继续想。使用 API 时每次最多录 {uploadSeconds/60} 分钟，确认后才发送整段录音。实时陪伴的连续听写始终在本机进行。</p>
    {native&&<div className="en-options">
      <button type="button" disabled={busy} onClick={()=>{showApi(!api);enter("");report("");}}>
        {api?"取消编辑":current?"修改转写 API":"配置转写 API"}</button>
      {(current||error&&current===undefined)&&<button type="button" disabled={busy} onClick={()=>void save(false)}>移除此转写配置</button>}
    </div>}
    {api&&<fieldset className="speech-config" disabled={busy}>
      <legend>兼容 OpenAI 的音频转写接口</legend>
      <label>完整接口地址<input type="url" autoComplete="off" value={endpoint} maxLength={1024} onChange={e=>{address(e.target.value);enter("");}}/></label>
      <label>语音模型<input value={model} maxLength={160} onChange={e=>choose(e.target.value)}/></label>
      <label>语音密钥<input type="password" autoComplete="new-password" maxLength={1024} value={key}
        placeholder="独立填写，本机回环地址可留空" onChange={e=>enter(e.target.value)}/></label>
      <small>请核对服务商和计费规则。只在此电脑用 Windows 加密保存，改地址需重新填密钥。问答密钥和语音密钥相互独立。</small>
      <button type="button" className="primary" disabled={!endpoint.trim()||!model.trim()} onClick={()=>void save(true)}>保存转写 API</button>
    </fieldset>}
    {status&&<p role="status">{status}</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
