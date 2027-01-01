import {useMemo,useRef,useState} from "react";
import {CalendarPlus,ChevronRight,Play,Sparkles} from "lucide-react";
import type {PracticeRecord,QuestionRow} from "./bookPractice";
import {latestTrial} from "./bookPractice";
import {shift,type Data} from "./model";
import {reviewLinks,type PlanRequest} from "./practicePlan";
import {ReviewBooking} from "./ReviewBooking";
import {masteryRows,matchesMode,modes,monthly,practiceBatch,topicStats,type MasteryRow,type Mode} from "./mastery";
import {mistakesOf,phases,reviewList,type Phase} from "./mistakeReview";
import {PracticeInsight} from "./PracticeInsight";
import "./mastery.css";

type Props={
  token:string;data:Data;bookId:string;bookName:string;today:string;questions:QuestionRow[];journal:Map<string,PracticeRecord>;
  begin:(ids:string[])=>void;arrange:(plan:PlanRequest)=>Promise<void>;review?:boolean;
};
const ratio=(n:number,total:number)=>total?n+" / "+total+" · "+Math.round(n*100/total)+"%":"暂无自评";
const notes:Record<Mode,string>={
  今日推荐:"优先到期题和未解决的错题，再补新题。今天已自评的题不重复推荐。",
  到期:"包含今天及更早到期的题，连续独立完成的题也需要间隔复习。",
  待巩固:"最近一次自评为借助提示或需要重练。独立完成后转入待复验。",
  反复失误:"至少两个不同练习日用过提示或需要重练，最近一次仍待巩固。",
  历史错题:"按借助提示或需要重练的月份找题。同一题只算一次，掌握状态更新到今天。",
  待复验:"最近一次已独立完成，建议隔日再验证。同一天重复完成不算跨日。",
  未练:"当前计划下还没有这版题面的自评。",
  连续独立:"最近两个不同练习日的每次自评都是独立完成。",
  草稿:"草稿不加入批量练习，点题目旁的继续作答即可恢复。",
  全部:"包括未练题，按到期、反复失误、待巩固、其他已练题和新题排序。",
};
export function MasteryPanel({review,...props}:Props){
  const {questions,journal,today,bookName}=props;
  const rows=useMemo(()=>masteryRows(questions,journal,today),[questions,journal,today]);
  const [open,toggle]=useState(false);
  if(!rows.length)return null;
  const weak=rows.filter(r=>r.retry).length,due=rows.filter(r=>r.due).length;
  return <section className="mp">
    <button className="mp-heading" aria-expanded={open} onClick={()=>toggle(!open)}>
      <ChevronRight size={16}/><strong>{review?"长期掌握度":"刷题与错题本"}</strong>
      <span>{bookName}</span><b>待巩固 {weak} · 到期 {due}</b>
    </button>
    {open&&<Workbench {...props} review={review} rows={rows}/>}
  </section>;
}
function Workbench({rows,token,begin,today,data,bookId,arrange,review}:Props&{rows:MasteryRow[]}){
  const [source,pick]=useState(""),[group,focus]=useState(""),[search,find]=useState("");
  const [mode,select]=useState<Mode>(review?"待巩固":"今日推荐");
  const [month,setMonth]=useState(""),[phase,setPhase]=useState<Phase>("");
  const tabs=useRef<HTMLDivElement>(null);
  const [limit,change]=useState(10),[shown,more]=useState(8),[months,extend]=useState(6);
  const [analyze,showInsight]=useState(false);
  const [booking,plan]=useState<MasteryRow[]>();
  const sources=useMemo(()=>new Map(rows.map(r=>[r.source,r.title])),[rows]);
  const scope=useMemo(()=>rows.filter(r=>!source||r.source===source),[source,rows]);
  const groups=useMemo(()=>topicStats(scope),[scope]);
  const current=useMemo(()=>scope.filter(r=>!group||r.group===group),[scope,group]);
  const tried=current.filter(r=>r.last).length,stable=current.filter(r=>r.stable).length;
  const stats=useMemo(()=>monthly(current,today),[current,today]);
  const term=search.trim().toLowerCase();
  const history=mode==="历史错题";
  const {candidates,counts,total}=useMemo(()=>reviewList(current,today,mode,month,phase,term),[current,today,mode,month,phase,term]);
  const batch=useMemo(()=>practiceBatch(candidates,limit),[candidates,limit]);
  const tomorrow=shift(today,1);
  const booked=useMemo(()=>new Set(reviewLinks(data,bookId,tomorrow).flatMap(l=>l.ids)),
    [data.bookPractice,data.schedule,data.notes,data.questionBanks,data.items,bookId,tomorrow]);
  const available=useMemo(()=>practiceBatch(candidates.filter(r=>latestTrial(r.record)&&!booked.has(r.id)),limit),[candidates,booked,limit]);
  function switchMode(next:Mode,period=""){
    select(next);setMonth(period);setPhase("");more(8);find("");
  }
  function chooseGroup(value:string){
    focus(value);more(8);extend(6);
    if(history)return;
    find("");
    if(value)select(scope.some(r=>r.group===value&&r.retry)?"待巩固":"全部");
  }
  return <div className="mp-body">
    <div className="mp-line">
      <label>范围<select aria-label="练习来源" value={source} onChange={e=>{pick(e.target.value);chooseGroup("")}}>
        <option value="">全部题库和教材题集</option>
        {[...sources].map(([key,name])=><option value={key} key={key}>{name}</option>)}
      </select></label>
      <label>考点<select aria-label="掌握度考点" value={group} onChange={e=>chooseGroup(e.target.value)}>
        <option value="">全部考点</option>
        {groups.map(g=><option value={g.group} key={g.group}>{g.name}（待巩固 {g.retry}）</option>)}
      </select></label>
      <button className="mp-insight" onClick={()=>showInsight(true)}><Sparkles size={15}/>AI 复盘</button>
    </div>
    {analyze&&<PracticeInsight token={token} today={today} rows={current} filtered={candidates}
      label={[mode,history&&month,history&&phase,term&&"已用关键词"].filter(Boolean).join(" · ")}
      month={history?month:""} close={()=>showInsight(false)} practice={id=>{showInsight(false);begin([id])}}/>}
    <div className="mp-stats">
      <div>已练 / 总题数<b>{tried} / {current.length}</b></div>
      <div>连续独立 / 已练<b>{stable} / {tried}</b></div>
      <div>近 30 天独立完成<b>{ratio(stats.recentAlone,stats.recent)}</b></div>
      <div>此前 30 天独立完成<b>{ratio(stats.previousAlone,stats.previous)}</b></div>
    </div>
    <small>仅统计当前计划和题面。连续独立要求最近两个练习日均独立完成。比例按自评次数计算，不代表客观正确率。</small>
    {current.some(r=>r.incomplete)&&<p>部分旧版记录仅有累计次数，缺失的自评无法计入趋势。</p>}
    <details className="mp-history" open={review||undefined}>
      <summary>长期趋势 · 累计独立完成 {ratio(stats.alone,stats.total)}</summary>
      {stats.months.length>0?<><div className="mp-months">
        {stats.months.slice(0,months).map(m=><div key={m.month}>
          <span>{m.month} · {m.questions.size} 题</span><progress aria-label={m.month+" 独立完成"} max={m.total} value={m.alone}/>
          <span>{ratio(m.alone,m.total)}</span>
          <button disabled={!m.missed.size} aria-label={m.month+" 回看错题 "+m.missed.size+" 题"}
            aria-pressed={history&&month===m.month} onClick={()=>{
              switchMode("历史错题",m.month);
              tabs.current?.scrollIntoView({block:"start"});
              tabs.current?.focus({preventScroll:true});
            }}>{m.missed.size?"回看错题 "+m.missed.size:"无错题"}</button></div>)}
      </div>{stats.months.length>months&&<button onClick={()=>extend(months+12)}>更早月份</button>}</>:<p>完成自评后，按练习月份查看变化。</p>}
      <small>只列有记录的月份。最近 10 次保留完整作答，更早只留日期、题面版本和自评结果。</small>
    </details>
    {!!groups.some(g=>g.tried)&&<div className="mp-topics">
      {groups.filter(g=>g.tried).slice(0,3).map(g=><button key={g.group} aria-pressed={g.group===group} onClick={()=>chooseGroup(group===g.group?"":g.group)}>
        <strong>{g.name}</strong><span>待巩固 {g.retry} · 已练 {g.tried}/{g.total}</span>
      </button>)}
    </div>}
    <div className="mp-line mp-tabs" role="group" ref={tabs} tabIndex={-1} aria-label="练习分类">
      {modes.map(m=><button key={m} aria-pressed={m===mode} onClick={()=>switchMode(m)}>
        {m} {current.filter(r=>matchesMode(r,m,today)).length}</button>)}
    </div>
    <small>{notes[mode]}</small>
    {history&&<div className="mp-line mp-revisit">
      <label>失误月份<select aria-label="失误月份" value={month} onChange={e=>{setMonth(e.target.value);more(8)}}>
        <option value="">全部月份</option>
        {month&&!total&&<option value={month}>{month}（无错题）</option>}
        {stats.months.filter(m=>m.missed.size).map(m=><option key={m.month}>{m.month}</option>)}
      </select></label>
      <span>目前</span>
      {(["",...phases] as const).map(key=><button key={key} aria-pressed={phase===key} onClick={()=>{setPhase(key);more(8)}}>
        {key||"全部"} {key?counts[key]:total}</button>)}
    </div>}
    <div className="mp-line">
      <input type="search" aria-label="查找错题" placeholder="搜错因、题干、考点、年份或题号" value={search} onChange={e=>{find(e.target.value);more(8)}}/>
      <label>每组<select aria-label="每组题数" value={limit} onChange={e=>change(Number(e.target.value))}>
        {[5,10,15,20,30].map(n=><option key={n} value={n}>{n} 题</option>)}
      </select></label>
      <button className="mp-play" disabled={!batch.length} onClick={()=>begin(batch.map(r=>r.id))}><Play size={14}/>开始练习 {batch.length} 题</button>
      {!!available.length&&<button onClick={()=>plan(available)}><CalendarPlus size={15}/>排到明天</button>}
    </div>
    {history&&<small role="status">符合条件 {candidates.length} 题。错因只查所选月份保留的文字。</small>}
    <small>同一优先级轮换考点，跳过草稿。明日安排只选已练且尚未预约的题，确认后才写入周历。</small>
    {!!batch.length&&<details className="mp-batch"><summary>查看本组顺序 · {batch.length} 题</summary>
      <ol>{batch.map(r=><li key={r.id}>{r.name} · {r.topic} · {r.due?"到期":r.status}</li>)}</ol>
    </details>}
    {!candidates.length&&<p>{history&&!total?"所选范围在这段时间没有错题。":term?"没有匹配的题，请换个关键词。":mode==="今日推荐"?"今天的推荐已完成，可切换到待复验或草稿。":"当前分类没有题目。"}</p>}
    {candidates.slice(0,shown).map(r=><div className="mp-item" key={r.id}>
      <details><summary><b>{r.name}</b><small>{r.topic} · {r.status}{r.due?" · 已到期":""}{booked.has(r.id)?" · 明日已安排":""}</small></summary>
        <p>{r.days} 个练习日 · 独立完成 {r.history.length-r.missed} / {r.history.length} 次 · {r.difficult} 天遇到困难{r.record?.due?" · 下次复习 "+r.record.due:""}</p>
        <MistakeLog row={r} month={history?month:""} term={term} history={history}/>
        {history&&<small>最近自评 · 含其他月份</small>}
        <div className="mp-log">{r.history.slice(0,10).map((t,i)=><small key={i}>{t.day}　{t.rating}</small>)}</div>
      </details>
      <button onClick={()=>begin([r.id])}>{r.draft?"继续作答":r.last?"重练":"做题"}</button>
    </div>)}
    {shown<candidates.length&&<button onClick={()=>more(shown+10)}>再看 10 题</button>}
    {booking&&<ReviewBooking data={data} today={today} bookId={bookId} close={()=>plan(undefined)}
      available={booking.map(r=>({id:r.id,name:r.name,retry:r.retry,status:r.status}))}
      save={input=>arrange({...input,practiceSnapshot:booking.map(r=>({id:r.id,version:r.last!.version,total:r.record!.total}))})}/>}
  </div>;
}

function MistakeLog({row,month,term,history}:{row:MasteryRow;month:string;term:string;history:boolean}){
  const events=mistakesOf(row,month);
  if(!events.length)return null;
  const reasons=events.filter(t=>t.cause?.trim());
  const match=term&&reasons.find(t=>t.cause?.toLowerCase().includes(term));
  const shown=match||reasons[0];
  return <div className="mp-causes">
    {history&&<p>{month||"全部月份"} · 借助提示或需要重练 {events.length} 次，最近一次在 {events[0].day}。当前自评取自 {row.last!.day}。</p>}
    {shown?<p>{shown===reasons[0]?"最近记录的错因":"匹配的错因"} · {shown.day}　{shown.cause}</p>
      :history&&<p>这段时间没有保留错因文字。</p>}
    {reasons.length>1&&<details><summary>其他错因 · {reasons.length-1} 条</summary>
      {reasons.filter(t=>t!==shown).map((t,i)=><p key={i}>{t.day} · {t.rating}　{t.cause}</p>)}</details>}
  </div>;
}
