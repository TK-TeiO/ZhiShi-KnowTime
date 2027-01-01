import {useEffect,useMemo,useState} from "react";
import {ArrowLeft,Clock3,Flag} from "lucide-react";
import {date} from "./model";
import {ProblemText} from "./ProblemText";
import {ask} from "./PromptHost";
import {ratings,type PracticeRecord} from "./bookPractice";
import {ExerciseAI} from "./ExerciseAI";
import {ExercisePad} from "./ExercisePad";
import {figures,problemKey,type Bank} from "./questionBank";
import {answered as hasWork,needsReview,scoreLabel,paperTime,paperSummary,type Paper,type SheetAnswer,type Report,type ExamPatch} from "./bankExam";

type Props={
  token:string;paper:Paper;bank:Bank;bookName:string;records:PracticeRecord[];reports:Report[];
  papers:Paper[];update:(p:ExamPatch)=>void;close:()=>void;
};
export function BankPaper({token,paper:p,bank,bookName,records,reports,papers,update,close}:Props){
  const [now,tick]=useState(Date.now);
  const [pad,setPad]=useState<string>();
  const [error,warn]=useState("");
  useEffect(()=>{
    if(p.submitted)return;
    const clock=setInterval(()=>tick(Date.now()),1000);
    return ()=>clearInterval(clock);
  },[p.submitted]);
  const map=useMemo(()=>new Map(bank.questions.map(q=>[problemKey(bank,q),q])),[bank]);
  const a=p.answers[p.cursor],q=map.get(a?.key);
  const done=!!p.submitted;
  const {over,label,elapsed}=paperTime(p,now);
  const answered=p.answers.filter(hasWork).length;
  const writing=pad===a.key||pad===undefined&&!!a.ink?.length;
  const flags=p.answers.filter(r=>r.marked).length;
  const remaining=p.answers.findIndex(r=>needsReview(r,map.get(r.key)));
  function replace(next:Paper){
    warn("");
    update({bankPapers:papers.map(row=>row.id===next.id?next:row)});
  }
  function change(fields:Partial<SheetAnswer>){
    replace({...p,answers:p.answers.map((r,i)=>i===p.cursor?{...r,...fields}:r)});
  }
  const jump=(cursor:number)=>{setPad(undefined);replace({...p,cursor})};
  const remove=()=>papers.filter(row=>row.id!==p.id);
  async function discard(){
    if(await ask({title:"放弃这次模拟？",message:"将清除本场答案和标记，不改动以往的练习记录。",action:"放弃模拟",danger:true})){
      update({bankPapers:remove()});close();
    }
  }
  async function submit(){
    if(!await ask({title:"确认交卷？",subject:"已答 "+answered+" 题，未答 "+(p.answers.length-answered)+" 题，标记 "+flags+" 题",
      message:"交卷后答案锁定，逐题对照参考答案并自评。未答题只统计数量，不写入练习记录。",action:"交卷并核对"}))return;
    replace({...p,submitted:Date.now(),cursor:Math.max(0,p.answers.findIndex(hasWork))});
  }
  async function finish(){
    if(remaining>=0){jump(remaining);warn("请先补全这道题的自评、错因或有效分数。");return}
    try{
      const {report:r,bookPractice}=paperSummary(bank,p,records,date());
      if(!await ask({title:"保存本次自评？",subject:"独立 "+r.independent+" · 借助提示 "+r.helped+" · 重练 "+r.retry+" · 未答 "+r.blank+scoreLabel(r),
        message:"将 "+r.written+" 题计入本计划的练习与复盘，保留本场统计。"+(answered>r.written?
          "另有 "+(answered-r.written)+" 题有日常草稿或个人题面不同，仅统计，不覆盖原记录，结束后这些模拟答案不再保留。":"")+"不增加专注时长。",
        action:"确认保存自评"}))return;
      update({bookPractice,bankPapers:remove(),bankReports:[r,...reports]});close();
    }catch(e){warn(e instanceof Error?e.message:"无法保存，请重试。")}
  }
  return <div className="qb-paper">
    <div className="qb-line">
      <button onClick={close}><ArrowLeft/>{done?"稍后核对":"保存退出"}</button>
      <strong>{bookName} · {bank.title}</strong><span className="qb-grow"/>
      <b className={over?"qb-over":""}><Clock3/>{done?"用时 "+Math.floor(elapsed/60)+" 分 "+elapsed%60+" 秒":label}</b>
      <button onClick={()=>void discard()}>放弃模拟</button>
      {done?<button className="tb-cta" onClick={()=>void finish()}>完成自评</button>:
        <button className="tb-cta" onClick={()=>void submit()}>交卷</button>}
    </div>
    <p>{done?"按实际情况自评，不自动判分。交卷前的答案已锁定。":"保存退出后继续计时。到时提醒，不会自动交卷。"}
      {over&&!done?" 预定时间已到，可继续答题或交卷。":""}</p>
    <div className="qb-review">
      <div className="qb-panel">
        <h3>{done?"逐题核对":"答题卡"}</h3>
        <p>已答 {answered} / {p.answers.length}　标记 {flags} 题</p>
        <div className="qb-cells">{p.answers.map((r,i)=>
          <button key={r.key} aria-label={"跳到第 "+(i+1)+" 题"} aria-pressed={p.cursor===i} onClick={()=>jump(i)}
            data-filled={done?hasWork(r)&&!needsReview(r,map.get(r.key)):hasWork(r)}>{i+1}{r.marked?" ⚑":""}</button>)}</div>
        <small>{done?"着色表示已自评":"着色表示已作答"}</small>
        {done&&remaining>=0&&<button onClick={()=>jump(remaining)}>跳到待核对题</button>}
      </div>
      {q?<div className="qb-panel" key={a.key}>
        <div className="qb-line"><strong>第 {p.cursor+1} 题</strong><small>{q.volume}　{q.number&&"原题号 "+q.number}</small>
          <span className="qb-grow"/>{!done&&<button aria-pressed={a.marked} onClick={()=>change({marked:!a.marked})}><Flag/>{a.marked?"取消标记":"标记检查"}</button>}</div>
        {q.points&&<b>本题 {q.points} 分</b>}
        <pre><ProblemText text={q.question}/></pre>{figures(q).map((src,i)=><img key={i} alt={"模拟题图 "+(i+1)} src={src}/>)}
        {!done&&<div className="ex-tools">
          <button aria-pressed={!writing} onClick={()=>setPad("")}>文字作答</button>
          <button aria-pressed={!!writing} onClick={()=>setPad(a.key)}>手写演算</button>
          <small>两种内容都保留</small>
        </div>}
        {(!done&&writing||done&&a.ink?.some(page=>page.length))&&<ExercisePad key={done?"review":"edit"} pages={a.ink} initial={a.sheet}
          save={done?undefined:(ink,sheet)=>change({ink,sheet})}/>}
        {(done?!!a.work.trim():!writing)&&<label>本题作答<textarea rows={5} readOnly={done} maxLength={6000} value={a.work} onChange={e=>change({work:e.target.value})}/></label>}
        {done&&<>
          <h3>参考答案{q.ai?" · AI 整理":""}</h3><pre><ProblemText text={q.answer||"未提供答案，请根据原卷自行核对。"}/></pre>
          <ExerciseAI key={a.key} token={token} question={q.question} pictures={figures(q)}/>
          {hasWork(a)?<>
            {q.points&&<div className="qb-line">
              <label>自评分（满分 {q.points}）<input aria-label="本题自评分" type="number" min="0" max={q.points} step="0.5"
                value={a.score??""} onChange={e=>{const n=Number(e.target.value);if(!e.target.value||n>=0&&n<=q.points!)change({score:e.target.value?n:undefined})}}/></label>
              <button onClick={()=>change({score:q.points})}>满分</button>
              <button onClick={()=>change({score:0})}>零分</button><small>按 0.5 分递增</small>
            </div>}
            <div className="qb-line">{ratings.map(r=><button key={r} onClick={()=>change({rating:r})} aria-pressed={a.rating===r}>{r}</button>)}</div>
            <label>错因或提醒{a.rating==="需要重练"?"（必填）":""}<input maxLength={1200} value={a.cause} onChange={e=>change({cause:e.target.value})}/></label>
          </>:<p>未作答，本题不计入复盘。</p>}
        </>}
        {error&&<p role="alert">{error}</p>}
        <div className="qb-line"><button disabled={!p.cursor} onClick={()=>jump(p.cursor-1)}>上一题</button>
          <button disabled={p.cursor===p.answers.length-1} onClick={()=>jump(p.cursor+1)}>下一题</button></div>
      </div>:<p role="alert">题面已更改，请恢复原版题库后继续。也可放弃本场。</p>}
    </div>
  </div>;
}
