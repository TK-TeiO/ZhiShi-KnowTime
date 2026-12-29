import { useEffect } from "react";
import { Headphones, Pause, Volume2 } from "lucide-react";
import { changePractice, readAloud, stopReading, usePlayback, usePractice } from "./reading";
import type { Coaching } from "./englishPractice";

export function PracticeSwitch({auto = false}: {auto?: boolean}) {
  const settings = usePractice();
  const active = auto ? settings.auto : settings.enabled;
  return <button type="button" className="en-switch" role="switch" aria-checked={active}
    title={auto ? "只在当前窗口朗读新回答里的改写句" : active ? "中文答疑，先纠正英文拼写和表达" : "按提问语言回答，点击开启英语练习"}
    disabled={auto && !settings.enabled} onClick={()=>changePractice(auto?"auto":"enabled")}>
    <i aria-hidden="true"/>{auto ? "自动读改写句" : "英语练习"}
  </button>;
}

export function Comparison({parts,owner,original}:{parts:Coaching;owner:string;original?:string}) {
  const playing = usePlayback();
  const current = playing?.owner === owner ? playing : undefined;
  useEffect(() => () => stopReading(owner),[owner]);
  const text = parts.natural;
  return <section className="en-card" aria-label="英语对照">
    {original && (original.length > 240
      ? <details data-search-ignore><summary>查看你的原句</summary>{original}</details>
      : <div data-search-ignore><b>你的原句</b><span lang="en-US">{original}</span></div>)}
    <div><b>中文直译</b>{parts.literal}</div>
    <div><b>我理解的本意</b>{parts.meaning}</div>
    <div className="en-sample">
      <div className="en-label"><Headphones size={16}/> 更自然的英文 <small data-search-ignore>点单词听读音</small></div>
      <div lang="en">{text.split(/([a-z]+(?:['’-][a-z]+)*)/ig).map((word,i)=>
        i%2 ? <button key={i} type="button" title={"听单词 " + word}
          onClick={()=>void readAloud(owner,word,.85)}
          className={current?.phrase===word && !current.error ? "reading-word" : undefined}>{word}</button>:word)}</div>
      <div className="en-audio" data-search-ignore>
        <button type="button" onClick={()=>void readAloud(owner,text)}><Volume2 size={16}/>听示范</button>
        <button type="button" onClick={()=>void readAloud(owner,text,.75)}>慢读 0.75×</button>
        {current&&!current.error&&<button type="button" onClick={()=>stopReading(owner)}><Pause size={15}/>停止</button>}
        {current?.preparing&&<small role="status">正在准备本机语音…</small>}
      </div>
      {current?.error&&<small role="alert">{current.error}</small>}
    </div>
    <div><b>拼写与表达</b>{parts.tip}</div>
  </section>;
}

export function PracticeExample() {
  return <details className="en-example">
    <summary>试一试 · 听一组英文示范</summary>
    <p>虚构例句，不调用问答服务。也可以点一个词，跟着它读。</p>
    <Comparison owner="sample" original="Why does the moon looks diffrent every night?" parts={{
      literal:"为什么月亮每天晚上看起来都不一样？",
      meaning:"你想问月亮为什么会有圆缺变化。",
      natural:"Why does the moon look different every night?",
      tip:"把 diffrent 改成 different。前面有了 does，后面的动词用原形 look。",
      body:"",
    }}/>
  </details>;
}
