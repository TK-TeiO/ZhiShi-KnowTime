import {useEffect,useMemo,useRef,useState} from "react";
import {CalendarPlus,X} from "lucide-react";
import {shift,type Data} from "./model";
import {agendaForDay} from "./schedule";
import {clockAt,freeStart,planTasks,slotProblem,type PlanRequest} from "./practicePlan";

type Props={
  data:Data;bookId:string;today:string;close:()=>void;
  suggested?:{time:string;minutes:number};
  available:{id:string;name:string;retry:boolean;status?:string}[];
  save:(plan:PlanRequest)=>Promise<void>;
};
export function ReviewBooking({data,bookId,today,close,available,save,suggested}:Props){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current!;dialog.showModal();return ()=>dialog.close()},[]);
  const day=shift(today,1),tasks=useMemo(()=>planTasks(data.items,bookId),[data.items,bookId]);
  const [task,select]=useState(()=>tasks.some(t=>t.id===data.task&&!t.done)?data.task:tasks.find(t=>!t.done&&t.id!==bookId)?.id??bookId);
  const [time,at]=useState(suggested?.time??"19:00"),[minutes,duration]=useState(suggested?.minutes??25);
  const [picked,choose]=useState(()=>new Set(available.filter(t=>suggested||t.retry||t.status!==undefined).map(t=>t.id)));
  const [busy,lock]=useState(false),[error,warn]=useState("");
  const [h,m]=time.split(":").map(Number),start=h*60+m;
  const input={ids:[...picked],task,start,minutes,day,bookId};
  const schedule=data.schedule??[];
  const problem=slotProblem(input,schedule);
  const agenda=agendaForDay(schedule,day);
  function next(){
    const n=freeStart(input,schedule);
    if(n===undefined)warn("当天从此时间起没有足够长的空档，请提前开始或缩短时长。");
    else {at(clockAt(n));warn("")}
  }
  async function submit(){
    if(busy||problem||!picked.size)return;
    lock(true);warn("");
    try{await save(input);close()}catch(e){warn(e instanceof Error?e.message:String(e));lock(false)}
  }
  return <dialog className="pr-booking" aria-label="安排明日复习" ref={ref} onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><h2><CalendarPlus/> 安排明日复习</h2><button disabled={busy} onClick={close} aria-label="关闭安排"><X/></button></header>
    <p>{day} · {tasks[0]?.title}　只添加一次，不改变题目到期日。</p>
    {suggested&&<p>助手建议 {suggested.time} 开始，复习 {suggested.minutes} 分钟。你可以修改时间、任务或取消部分题目。</p>}
    <fieldset disabled={busy} onChange={()=>warn("")}>
      <label>计入任务<select value={task} onChange={e=>select(e.target.value)}>{tasks.map(t=>
        <option key={t.id} value={t.id}>{t.title}{t.done?"（已完成）":""}</option>)}</select></label>
      <div className="pr-time">
        <label>开始时间<input type="time" value={time} onChange={e=>at(e.target.value)}/></label>
        <label>预计用时<select value={minutes} onChange={e=>duration(+e.target.value)}>
          {[15,25,30,45,60,90].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select></label>
        <button type="button" onClick={next}>查找空档</button>
      </div>
      {problem&&<p role="alert">{problem}</p>}
      <div className="pr-agenda">{agenda.length?agenda.map(({slice})=><small key={slice.id}>
        {clockAt(slice.start)}–{clockAt(slice.end)}　{data.items.find(i=>i.id===slice.task)?.name||"已有安排"}</small>):<small>明天暂无其他安排</small>}</div>
      <div className="pr-choice"><b>选择题目 · {picked.size} / {available.length}</b>
        <button onClick={()=>choose(new Set(available.map(t=>t.id)))}>全选</button>
        <button onClick={()=>choose(new Set())}>清空</button></div>
      <div className="pr-questions">{available.map(q=><label key={q.id}>
        <input type="checkbox" checked={picked.has(q.id)} onChange={e=>{
          const list=new Set(picked);if(e.target.checked)list.add(q.id);else list.delete(q.id);choose(list);warn("");
        }}/><span>{q.name}</span><small>{q.status??(q.retry?"待巩固":"独立完成")}</small></label>)}</div>
    </fieldset>
    {error&&<p role="alert">{error}</p>}
    <footer><small>{!picked.size?"请至少选择一道题":problem?"请先调整时段":time+"–"+clockAt(start+minutes)+" · "+picked.size+" 题"}</small>
      <button disabled={busy} onClick={close}>取消</button>
      <button className="primary" disabled={busy||!!problem||!picked.size} onClick={()=>void submit()}>{busy?"正在保存…":"确认加入周历"}</button></footer>
  </dialog>;
}
