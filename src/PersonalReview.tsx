import {useState} from "react";
import {BookOpen,NotebookPen,Timer,ClipboardList} from "lucide-react";
import {activitySummary,type ActivitySpan} from "./activityTime";
import {reviewDuration as format,type Log,type Item} from "./model";
import type {Range} from "./review";
import {PlanRanking} from "./PlanRanking.tsx";
import "./personalReview.css";

type Props={activity?:ActivitySpan[];logs:Log[];items:Item[];bookId:string;range:Range;days:number;ranking:boolean};
export function PersonalReview({activity,logs,items,bookId,range,days,ranking}:Props){
  const [scope,pick]=useState("");
  const books=items.filter(item=>!item.parent);
  const selected=books.find(b=>b.id===scope);
  const rankBook=selected??books.find(b=>b.id===bookId)??books[0];
  const summary=activitySummary(activity,logs,items,range,ranking?rankBook?.id:selected?.id);
  if(ranking)return <div className="rv-personal rv-board">
    <div className="rv-personal-head">
      <h2>同计划排行榜</h2>
      {rankBook&&<label>对比计划
        <select aria-label="排行榜的计划书" value={rankBook.id} onChange={e=>pick(e.target.value)}>
          {books.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </label>}
    </div>
    {rankBook?<PlanRanking items={items} range={range} totalMs={summary.total} bookId={rankBook.id}/>:
      <p>先创建或导入一份计划书，再与同伴对比。</p>}
    <div className="rv-rank-future">
      <strong>自动更新排名</strong><span>待开发</span>
      <p>未来可自愿加入同一份计划书的线上排行榜，排名会随学习进度自动更新。目前请与同伴手动交换成绩单。查看排行榜不会上传学习记录。</p>
    </div>
  </div>;
  const {total,reading,practice,exam,focus,overlap,extra}=summary;
  const segments=[
    {name:"阅读资料",value:reading,Icon:BookOpen,color:"var(--green)"},
    {name:"练习答题",value:practice,Icon:NotebookPen,color:"#557cc4"},
    {name:"模拟考试",value:exam,Icon:ClipboardList,color:"#b57432"},
    {name:"其他专注",value:focus-overlap,Icon:Timer,color:"#9176af"},
  ];
  return (
    <div className="rv-personal">
      <div className="rv-personal-head">
        <div><small>学习总时长</small><strong title={format(total,true)}>{format(total)}</strong></div>
        <span>学习 {summary.days} 天　日均 {format(total/days)}</span>
        <label>统计计划
          <select aria-label="个人回顾的计划书" value={selected?.id??""} onChange={e=>pick(e.target.value)}>
            <option value="">全部计划书</option>
            {books.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      </div>
      <div className="rv-time-strip" aria-hidden="true">{total>0&&segments.map(s=>
        <span key={s.name} style={{width:100*s.value/total+"%",background:s.color}}/>)}</div>
      <div className="rv-time-parts">
        {segments.map(({name,Icon,value,color})=><div key={name} title={name+" · "+format(value,true)}>
          <small><Icon style={{color}}/>{name}</small><b>{format(value)}</b>
        </div>)}
      </div>
      <div className="rv-time-note">
        <span>{summary.activity?"阅读和答题中，"+format(overlap)+" 与专注重合，额外计入 "+format(extra)+"。":"在学习资料里阅读、练习或模拟答题，即使不开专注也能计时。"}</span>
        <details><summary>计时说明</summary>
          <p>学习总时长按实际时间段合并。专注时看书或做题，重合部分归入阅读或答题，只算一次。其他专注指剩余的专注时间。下方专注概览、趋势和计划执行仍沿用专注记录。</p>
          <p>从本版起，在前台阅读资料、练习或模拟答题时自动记录到当时的计划书。离开页面、窗口失焦或连续 3 分钟没有操作时暂停，恢复操作后继续。历史未记录的时间不补算。</p>
        </details>
      </div>
    </div>
  );
}
