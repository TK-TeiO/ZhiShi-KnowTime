import {useEffect,useState,type RefObject} from "react";
import {BellRing,X} from "lucide-react";
import {getCurrentWindow,UserAttentionType} from "@tauri-apps/api/window";
import {native,type Data} from "./model";
import {day,safeMemo} from "./petMemory";
import {changeBook,readPetState,usePetMemory} from "./petStore";
import {clockText,civil,parseClock} from "./coachTime";
import {checkDue,describe,emptyCoach,summaryOf,type Fact} from "./coachRules";
import {gameClock,saveCoach} from "./sharedMemory";
import {ask} from "./PromptHost";
import "./personalCoach.css";

export function BackgroundCoach({data,channel}:{data:RefObject<Data>;channel:BroadcastChannel}){
  const {book,status}=usePetMemory();
  const c=book.coach;
  const [hidden,hide]=useState(0);
  useEffect(()=>{
    if(!book.enabled||!c?.rules.length)return;
    const poll=()=>{
      const live=readPetState();
      if(!live.book.enabled||live.book.coach!==c||live.status!=="已保存")return;
      const now=Date.now();
      const due=checkDue(c,summaryOf(data.current,now),now,gameClock.start);
      if(!due)return;
      saveCoach(due.state);
      if(!due.text)return;
      channel.postMessage({coach:due.text});
      if(native&&!document.hasFocus())void getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(()=>{});
    };
    const timer=setInterval(poll,2000);
    window.addEventListener("focus",poll);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",poll)};
  },[book.enabled,c,data,channel]);
  const last=c?.last;
  if(!book.enabled||!last||last.at<=hidden||Date.now()-last.at>600000||status==="不可用")return null;
  return <aside className="personal-alert" role="status">
    <BellRing/><div><b>知时提醒 · {clockText(last.at)}</b><div>{last.text}</div></div>
    <button onClick={()=>{hide(last.at);saveCoach({...c,last:undefined,quiet:day(Date.now())})}}>今天不再提醒</button>
    <button aria-label="知道了" onClick={()=>{hide(last.at);saveCoach({...c,last:undefined})}}><X/></button>
  </aside>;
}

export function CoachPanel(){
  const {book,status}=usePetMemory();
  const c=book.coach??emptyCoach();
  const ready=status==="已保存"||status==="保存中";
  const [edit,setEdit]=useState<{fact:Fact;value:string}>();
  const [error,report]=useState("");
  function correct(){
    if(!edit||!book.coach||!c.facts.includes(edit.fact))return;
    const f=edit.fact,value=edit.value.trim();
    if(!safeMemo(value)){report("请写简短、不含敏感信息的内容。");return;}
    let next={...f,text:value};
    if(f.kind==="起床"||f.kind==="入睡"){
      const clock=parseClock(value);
      if(!clock||clock.raw!==value||civil(f.time,0,clock.minute)>Date.now()){
        report("请填写当天已过去的时间，如 07:05。");return;
      }
      next={...f,time:civil(f.time,0,clock.minute)};
    }
    saveCoach({...c,facts:c.facts.map(x=>x===f?next:x)},true);
    setEdit(undefined);
  }
  return <section className="privacy-card personal-coach" aria-label="共享记忆与督促">
    <header><span className="privacy-emblem"><BellRing/></span><div>
      <h2>共享记忆与督促</h2>
      <small>{status} · {c.rules.length} 条安排 · {c.facts.length} 条记录 {c.quiet===day(Date.now())&&" · 今天免打扰"}</small>
    </div><button role="switch" aria-label="共享记忆和桌宠记忆" aria-checked={book.enabled} disabled={!ready}
      onClick={()=>changeBook(b=>({...b,enabled:!b.enabled}))}><i/></button></header>
    <p>在知识问答或陪伴中直接说“我刚起床”“每天起床半小时后还没学习就提醒我”。看到“已安排”即生效。知时运行时检查，最小化也可提醒。可说“今天别催我”或“取消所有提醒”。</p>
    <small>本机加密保存，最多 360 条。与桌宠记忆一起暂停。学习计时与计划按需读取，游戏时长从进入游戏复盘共享或说“开始玩游戏”算起。</small>
    <label><input type="checkbox" disabled={!ready||!book.enabled} checked={!!c.share}
      onChange={e=>saveCoach({...c,share:e.target.checked},true)}/> 允许当前问答和桌宠模型参考相关记忆</label>
    <small>可附带日常要点、学习统计及提醒。问答还可引用桌宠旧事和本场片段。关闭后仍能本机查询与督促。原有桌宠图谱和问答偏好按各自设置使用。</small>
    {native&&<><label><input type="checkbox" disabled={!ready||!book.enabled} checked={!!c.externalCoach}
      onChange={e=>saveCoach({...c,externalCoach:e.target.checked},true)}/> 允许已授权的外部学习监督查询作息和目标</label>
      <small>仅当下方 AI 学习监督开放任务明细时，概览可读取所查日期的起床、入睡、目标与本人报告的完成情况。</small></>}
    <h3>督促安排</h3>
    {c.rules.map((r,i)=><div className="pc-row" key={i}><div>{describe(r)}<small>{r.source} · {day(r.created)} 设置{r.last?" · 本轮已检查":""}</small></div>
      <button disabled={!ready} onClick={()=>saveCoach({...c,rules:c.rules.filter(x=>x!==r)})}>取消提醒</button></div>)}
    {!c.rules.length&&<small>还没有安排。试试“二十分钟后提醒我休息”。</small>}
    {c.last&&<small>上次提醒 · {clockText(c.last.at)}　{c.last.text}</small>}
    <h3>日常与偏好</h3>
    <div className="pc-facts">{c.facts.map((f,i)=><div className="pc-row" key={i}><div>
      <small>{day(f.time)} {clockText(f.time)} · {f.source} · {f.kind}</small>
      {edit?.fact===f?<><input aria-label="纠正记录" value={edit.value} maxLength={96} onChange={e=>setEdit({...edit,value:e.target.value})}/>{error&&<small>{error}</small>}</>:f.text}</div>
      {edit?.fact===f?<><button onClick={correct}>保存</button><button onClick={()=>setEdit(undefined)}>返回</button></>:
        <button disabled={!ready} onClick={()=>{report("");setEdit({fact:f,value:["起床","入睡"].includes(f.kind)?clockText(f.time):f.text})}}>纠正</button>}
      <button disabled={!ready} onClick={()=>saveCoach({...c,facts:c.facts.filter(x=>x!==f),last:undefined},true)}>忘掉</button></div>)}</div>
    {!c.facts.length&&<small>还没有记录。可直接告诉我“今天的目标是复习高数”。</small>}
    <footer><small>只清除本机日常、偏好和督促，保留桌宠图谱与学习记录。</small>
      <button disabled={!ready||!book.coach} onClick={async()=>{
        if(await ask({title:"清空共享记忆与督促？",message:"删除全部日常记录和提醒，并关闭相关内容对模型的分享。",action:"清空",danger:true}))
          saveCoach(emptyCoach(),true);
      }}>全部清除</button></footer>
  </section>;
}
