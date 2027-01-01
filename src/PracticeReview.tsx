import {useMemo,useState} from "react";
import {CalendarPlus} from "lucide-react";
import {shift,type Data} from "./model";
import {latestTrial,practiceMap,ratings,allQuestions} from "./bookPractice";
import {clockAt,reviewLinks,type PlanRequest} from "./practicePlan";
import {MasteryPanel} from "./MasteryPanel";
import {ReviewBooking} from "./ReviewBooking";
import type {BookRef} from "./bookRef";

type Props={
  token:string;data:Data;bookName:string;bookId:string;today:string;
  begin:(ids:string[])=>void;book:(source:BookRef)=>void;
  arrange:(input:PlanRequest)=>Promise<void>;calendar:()=>void;
};
export function PracticeReview({token,data,bookName,bookId,today,begin,book,arrange,calendar}:Props){
  const [planning,plan]=useState(false),[filter,select]=useState(""),[limit,more]=useState(8);
  const tomorrow=shift(today,1);
  const questions=useMemo(()=>allQuestions(data.notes,data.questionBanks),[data.notes,data.questionBanks]);
  const index=useMemo(()=>practiceMap(data.bookPractice??[],bookId),[data.bookPractice,bookId]);
  const {rows,links}=useMemo(()=>{
    const from=shift(today,-6);
    const links=reviewLinks(data,bookId,tomorrow);
    const rows=questions.flatMap(({note,refs,fromBank})=>{
      const row=index.get(note.id),last=latestTrial(row),setup=row?.setup;
      if(!row||!setup||!last||last.day<from||last.day>today)return [];
      const name=[fromBank,setup.year,setup.number,setup.topic].filter(Boolean).join(" · ")||note.document!.title;
      const attempts=row.attempts.filter(a=>a.day>=from&&a.day<=today&&a.version===last.version);
      const misses=attempts.filter(a=>a.rating!=="独立完成").length;
      return [{id:note.id,name,last,attempts,refs,misses,retry:last.rating!=="独立完成"}];
    }).sort((a,b)=>Number(b.retry)-Number(a.retry)||b.misses-a.misses||b.last.day.localeCompare(a.last.day));
    return {rows,links};
  },[data.notes,data.questionBanks,data.bookPractice,data.schedule,data.items,bookId,today,tomorrow]);
  const panel=<MasteryPanel token={token} review data={data} bookName={bookName} bookId={bookId} today={today} questions={questions} journal={index} arrange={arrange} begin={begin}/>;
  if(!rows.length&&!links.length)return panel;
  const retry=rows.filter(r=>r.retry);
  const chosen=new Set(links.flatMap(r=>r.ids));
  const available=rows.filter(r=>!chosen.has(r.id));
  const visible=rows.filter(r=>!filter||r.last.rating===filter);
  return <>{panel}<section className="rv-practice">
    <header><h2>题集复盘 · 近 7 天</h2>
      {!!retry.length&&<button onClick={()=>begin(retry.map(r=>r.id))}>重练待巩固的 {retry.length} 题</button>}
      {!!available.length&&<button className="primary" onClick={()=>plan(true)}><CalendarPlus/>安排明日复习</button>}
    </header>
    <small>{bookName} · 按当前题面最近一次自评统计。每题最多回看最近 10 次作答。</small>
    {!!links.length&&<div className="pr-next"><strong>明日复习</strong>{links.map(({slot,task,ids})=>
      <button key={slot.id} onClick={()=>begin(ids)}>{clockAt(slot.start)} · {task} · {ids.length} 题</button>)}
      <button onClick={calendar}>查看周历</button></div>}
    <div className="pr-ratings">{["",...ratings].map(rating=><button key={rating} aria-pressed={filter===rating} onClick={()=>{select(rating);more(8)}}>
      {rating||"全部"} {rows.filter(r=>!rating||r.last.rating===rating).length} 题</button>)}</div>
    {visible.slice(0,limit).map(({id,name,last,attempts,misses,refs})=><details className="pr-proof" key={id}>
      <summary><strong>{name}</strong><span>{last.cause||last.rating}</span><small>{last.day}　查看依据</small></summary>
      <p>近七天保留 {attempts.length} 次作答，其中 {misses} 次借助提示或需要重练。{chosen.has(id)?"已安排明日复习。":""}</p>
      {attempts.map((a,i)=><div key={i}><b>{a.day} · {a.rating}</b>
        {a.work&&<p>{a.work}</p>}{a.ink?.some(s=>s.length)&&<small>含手写演算，核对答案后可在练习记录中翻页查看。</small>}
        {a.cause&&<p>错因或提醒　{a.cause}</p>}</div>)}
      <footer><button onClick={()=>begin([id])}>再练这道题</button>{refs.map((ref,i)=>
        <button key={i} onClick={()=>book(ref)}>{ref.label||"第 "+ref.page+" 页"}</button>)}</footer>
    </details>)}
    {!visible.length&&<p>这个分类暂时没有题目。</p>}
    {visible.length>limit&&<button onClick={()=>more(limit+10)}>再看 10 题</button>}
    {planning&&<ReviewBooking data={data} today={today} bookId={bookId} available={available} save={arrange} close={()=>plan(false)}/>}
  </section></>;
}
