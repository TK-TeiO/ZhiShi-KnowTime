import {useMemo,useState} from "react";
import {shift} from "./model";
import {bankTrend,label,nameOf,type TrendRow} from "./bankTrend";

export function BankReview({rows,today,play,topic,focus}:{
  rows:TrendRow[];today:string;play:(keys:string[])=>void;topic:string;focus:(s:string)=>void;
}){
  const [limit,change]=useState(10);
  const [span,period]=useState<14|28|84>(14),[until,move]=useState("");
  const end=until&&until<today?until:today;
  const {buckets,topics,misses,keys,all,first,latest,older,truncated}=useMemo(
    ()=>bankTrend(rows,today,end,span,topic),[rows,today,end,span,topic]);
  const [shown,more]=useState(8);
  const due=rows.filter(r=>r.due&&(!topic||topic===nameOf(r))).sort((a,b)=>
    Number(b.draft)-Number(a.draft)||(a.record?.due??"").localeCompare(b.record?.due??""));
  if(!due.length&&!first)return null;
  const peak=Math.max(1,...buckets.map(d=>d.total)),half=span/2;
  const next=shift(end,span);
  const range=end===today?"近 "+span+" 天":buckets[0].from+" 至 "+end;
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
    {first&&<details className="qb-trend"><summary>{range}练习趋势 · {topics.length} 个考点</summary>
      <div className="qb-line">
        {([14,28,84] as const).map(n=><button key={n} aria-pressed={span===n} onClick={()=>{period(n);more(8)}}>{n===14?"14 天":n/7+" 周"}</button>)}
        <span className="qb-grow"/>
        <button disabled={!older} onClick={()=>move(shift(end,-span))}>上一段</button>
        <b>{buckets[0].from} 至 {end}</b>
        <button disabled={end===today} onClick={()=>move(next>=today?"":next)}>下一段</button>
        {end!==today&&<button onClick={()=>move("")}>回到今天</button>}
      </div>
      <div className="qb-line">
        {topic&&<button onClick={()=>focus("")}>{topic} ×</button>}
        <strong>{all.total?"自评 "+all.total+" 次 · 独立完成 "+label(all):"这段时间没有匹配的自评"}</strong>
        {!all.total&&!topic&&<button onClick={()=>move(older||latest)}>{older?"查看更早记录":"查看最近记录"}</button>}
        {!all.total&&topic&&<button onClick={()=>focus("")}>看全部考点</button>}
      </div>
      <small>本计划、当前卷别，只计当前题面的自评。每题最近 10 次保留完整作答，更早仅计自评。{truncated&&"部分更早记录已超出保留范围。"}
        {all.total>0&&<>{span===14?"按天统计。":"每七天一组，标注起始日。"}绿色为独立完成，灰色为借助提示或需要重练。</>}</small>
      {all.total>0&&<div className="qb-chart">{buckets.map(d=><div key={d.from} title={d.from+(d.from===d.to?"":" 至 "+d.to)+" 独立完成 "+label(d)}>
        <small>{d.total||"–"}</small>
        <div style={{height:(d.total?Math.max(2,Math.round(90*d.total/peak)):0)+"px"}}><span style={{height:(d.total?100*d.alone/d.total:0)+"%"}}/></div>
        <small>{d.from.slice(5).replace("-","/")}</small>
      </div>)}</div>}
      {!!topics.length&&<div className="qb-trends"><div><b>考点 · 点击筛选</b><b>前 {half} 天独立完成</b><b>后 {half} 天独立完成</b></div>
        {topics.map(t=><button key={t.name} aria-pressed={topic===t.name} onClick={()=>{focus(topic===t.name?"":t.name);more(8)}}>
          <b>{t.name}</b><span>{label(t.prior)}</span><span>{label(t.recent)}</span>
        </button>)}
      </div>}
      {all.total>0&&<div className="qb-misses">
        <div className="qb-line">
          <strong>曾借助提示或需要重练 · {misses.length} 题</strong>
          <span className="qb-grow"/>
          {keys.length>0&&<button className="tb-cta" onClick={()=>play(keys.slice(0,limit))}>巩固 {Math.min(limit,keys.length)} 题</button>}
        </div>
        {!!misses.length&&<small>按题目去重，优先练本段反复遇到困难的题。批量巩固跳过目前已独立完成和有草稿的题，每次最多 {limit} 题。</small>}
        {misses.slice(0,shown).map(({row,last,miss,count})=><div key={row.key} className="qb-evidence">
          <div>
            <b>{row.q.volume} {row.q.number||row.i+1} · {nameOf(row)}</b>
            <small>本段 {count} 次 · {miss.day} {miss.rating}　目前{last.rating}</small>
            {miss.cause===undefined&&<small>早期记录仅保留自评。</small>}
            {miss.cause?.trim()&&<details><summary>查看当时的错因或提醒</summary><p>{miss.cause}</p></details>}
          </div>
          <button onClick={()=>play([row.key])}>{row.draft?"继续草稿":"回到原题"}</button>
        </div>)}
        {misses.length>shown&&<button onClick={()=>more(shown+8)}>再看 8 题</button>}
      </div>}
    </details>}
  </>;
}
