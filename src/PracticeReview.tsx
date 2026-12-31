import {useMemo} from "react";
import {shift,type Entry} from "./model";
import {latestTrial,practiceMap,ratings,studyQuestions,type PracticeRecord} from "./bookPractice";

type Props={notes:Entry[];records:PracticeRecord[];bookName:string;bookId:string;today:string;begin:(ids:string[])=>void};
export function PracticeReview({notes,records,bookName,bookId,today,begin}:Props){
  const rows=useMemo(()=>{
    const from=shift(today,-6);
    const index=practiceMap(records,bookId);
    if(!index.size)return [];
    return studyQuestions(notes).flatMap(({note})=>{
      const row=index.get(note.id),last=latestTrial(row),setup=row?.setup;
      if(!setup||!last||last.day<from||last.day>today)return [];
      const name=[setup.year,setup.number,setup.topic].filter(Boolean).join(" · ")||note.document!.title;
      return [{id:note.id,name,last}];
    }).sort((a,b)=>b.last.day.localeCompare(a.last.day));
  },[notes,records,bookId,today]);
  if(!rows.length)return null;
  const retry=rows.filter(r=>r.last.rating!=="独立完成");
  return <section className="rv-practice">
    <header><h2>题集复盘 · 近 7 天</h2>
      {!!retry.length&&<button onClick={()=>begin(retry.map(r=>r.id))}>重练待巩固的 {retry.length} 题</button>}
    </header>
    <small>{bookName} · 每题按最新一次自评统计，已更换题面的除外</small>
    <div>{ratings.map(rating=><b key={rating}>{rating} {rows.filter(r=>r.last.rating===rating).length} 题</b>)}</div>
    {retry.slice(0,5).map(({id,name,last})=><button key={id} onClick={()=>begin([id])}>
      <strong>{name}</strong><span>{last.cause||last.rating}</span><small>{last.day}　再练 ›</small>
    </button>)}
  </section>;
}
