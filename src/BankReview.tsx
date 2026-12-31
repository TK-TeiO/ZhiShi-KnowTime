import {useMemo,useState} from "react";
import {shift} from "./model";
import {setupVersion,type PracticeRecord} from "./bookPractice";
import type {Problem} from "./questionBank";

type Row={key:string;q:Problem;record?:PracticeRecord;due:boolean;draft:boolean};
type Counts={total:number;alone:number};
const empty=():Counts=>({total:0,alone:0});
const nameOf=(r:Row)=>r.q.topic.trim()||"未标考点";
const label=(c:Counts)=>c.total?c.alone+"/"+c.total+" · "+Math.round(100*c.alone/c.total)+"%":"暂无记录";

function summarize(rows:Row[],today:string){
  const days=Array.from({length:14},(_,i)=>({day:shift(today,i-13),...empty()}));
  const topics=new Map<string,{name:string;recent:Counts;prior:Counts}>();
  for(const row of rows){
    const rec=row.record;
    if(!rec?.setup)continue;
    const version=setupVersion(rec.setup),name=nameOf(row);
    for(const trial of rec.attempts){
      if(trial.version!==version)continue;
      const i=days.findIndex(d=>d.day===trial.day);
      if(i<0)continue;
      const topic=topics.get(name)??{name,recent:empty(),prior:empty()};
      topics.set(name,topic);
      for(const c of [days[i],i<7?topic.prior:topic.recent]){
        c.total++;if(trial.rating==="独立完成")c.alone++;
      }
    }
  }
  return {days,topics:[...topics.values()].sort((a,b)=>(b.recent.total-b.recent.alone)-(a.recent.total-a.recent.alone))};
}
export function BankReview({rows,today,play,topic,focus}:{
  rows:Row[];today:string;play:(keys:string[])=>void;topic:string;focus:(s:string)=>void;
}){
  const [limit,change]=useState(10);
  const {days,topics}=useMemo(()=>summarize(rows,today),[rows,today]);
  const due=rows.filter(r=>r.due&&(!topic||topic===nameOf(r))).sort((a,b)=>
    Number(b.draft)-Number(a.draft)||(a.record?.due??"").localeCompare(b.record?.due??""));
  if(!due.length&&!topics.length)return null;
  const peak=Math.max(1,...days.map(d=>d.total));
  return <>
    {due.length>0&&<div className="qb-line qb-due"><b>{topic||"当前卷别"} · 到期 {due.length} 题</b>
      <label>每次最多
        <select aria-label="每次重练上限" value={limit} onChange={e=>change(+e.target.value)}>
          {[5,10,20,30,50].map(n=><option key={n} value={n}>{n} 题</option>)}
        </select>
      </label>
      <button onClick={()=>play(due.slice(0,limit).map(r=>r.key))}>重练 {Math.min(limit,due.length)} 题</button>
      <small>仅按卷别和考点取题，先续写草稿，再练最早到期的题。剩余题不改期。</small>
    </div>}
    {!!topics.length&&<details><summary>近 14 天练习趋势 · {topics.length} 个考点</summary>
      <p>当前计划与所选卷别内，每题最近 10 次记录中与当前题面一致的自评。绿色为独立完成，灰色为借助提示或需要重练。按次数统计。</p>
      <div className="qb-chart">{days.map(d=><div key={d.day} title={d.day+" 独立完成 "+label(d)}>
        <small>{d.total||"–"}</small>
        <div style={{height:Math.round(95*d.total/peak)+"px"}}><i style={{height:(d.total?100*d.alone/d.total:0)+"%"}}/></div>
        <small>{d.day.slice(5).replace("-","/")}</small>
      </div>)}</div>
      <div className="qb-trends"><div><b>考点 · 点击筛选</b><b>前 7 天独立完成</b><b>近 7 天独立完成</b></div>
        {topics.map(t=><button key={t.name} aria-pressed={topic===t.name} onClick={()=>focus(topic===t.name?"":t.name)}>
          <b>{t.name}</b><span>{label(t.prior)}</span><span>{label(t.recent)}</span>
        </button>)}
      </div>
    </details>}
  </>;
}
