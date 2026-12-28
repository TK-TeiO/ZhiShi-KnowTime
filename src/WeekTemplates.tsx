import { useState, useRef, useEffect, useMemo } from "react";
import { CalendarDays, Plus, Trash2, X, Repeat2 } from "lucide-react";
import { uid, type Data } from "./model";
import { applyWeek, capture, type Scope } from "./weekly";
import { type Slot } from "./schedule";
import { ask } from "./PromptHost";

export const scopeText={one:"仅本次",future:"本次及以后",all:"全部安排"};
export function ScopePicker({value,choose}:{value:Scope;choose:(s:Scope)=>void}){
  return <div className="wk-scope">
    <small>修改或删除范围</small>
    <div className="wk-options" role="group" aria-label="修改或删除范围">
      {(["one","future","all"] as const).map(k=><button key={k} type="button" aria-pressed={value===k}
        onClick={()=>choose(k)}>{scopeText[k]}</button>)}
    </div>
    <small>{value==="one"?"只影响这一次，其他周保持原样。":value==="future"?
      "从本次起统一调整，之前的周不变。":"包括此系列过去的安排，不改变实际计时。"}
      {value!=="one"&&" 将覆盖范围内单独改过的时间，已跳过的日期保留。"}</small>
  </div>
}

export function RepeatPicker({value,choose}:{value:boolean;choose:(s:boolean)=>void}){
  return <div className="wk-options" role="group" aria-label="重复方式">
    <button type="button" aria-pressed={value} onClick={()=>choose(true)}><Repeat2/>每周重复</button>
    <button type="button" aria-pressed={!value} onClick={()=>choose(false)}><CalendarDays/>仅本次</button>
  </div>
}

export function WeekTemplates({d,patch,first,planned,close,done}:{
  d:Data;patch:(p:Partial<Data>)=>void;first:string;planned:Slot[];close:()=>void;done:(s:string)=>void
}){
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{modal.current?.showModal()},[]);
  const library=d.weekTemplates??[];
  const [title,name]=useState("");
  const [id,pick]=useState(library[0]?.id??"");
  const [weekly,repeat]=useState(true),[replace,switchTo]=useState(false);
  const selected=library.find(t=>t.id===id);
  const entries=capture(first,planned);
  const preview=useMemo(()=>selected?applyWeek(d.schedule??[],first,selected,weekly,
    new Set(d.items.map(i=>i.id)),weekly&&replace):undefined,[d.schedule,d.items,first,selected,weekly,replace]);
  const duplicate=library.some(t=>t.name===title.trim());
  const weekday=(s:typeof entries[number])=>"周"+"一二三四五六日"[(s.offset-(s.start<240?1:0)+7)%7];
  const time=(m:number)=>String(Math.floor(m/60)%24).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
  return <dialog ref={modal} className="wk-dialog wk-library" aria-label="周计划模板" onCancel={close}>
    <header><h2>周计划模板</h2><button onClick={close} aria-label="关闭模板"><X/></button></header>
    <small>{first} 开始的一周 · {entries.length} 项安排，仅保存任务与时段</small>
    <form className="wk-store" onSubmit={e=>{
      e.preventDefault();
      if(!title.trim()||!entries.length||duplicate)return;
      const t={name:title.trim(),id:uid(),entries};
      patch({weekTemplates:[t,...library]});pick(t.id);name("");switchTo(false);
    }}>
      <input value={title} maxLength={60} onChange={e=>name(e.target.value)} placeholder="模板名称，如冲刺周" aria-label="模板名称"/>
      <button disabled={!title.trim()||duplicate||!entries.length}><Plus/>保存本周</button>
    </form>
    {duplicate&&<small className="danger">已有同名模板，请换个名字。</small>}
    {library.length===0?<p>还没有模板。安排好一周后，在这里保存，之后可以随时套用。</p>:<>
      <div className="row">
        <select aria-label="选择周模板" value={id} onChange={e=>{pick(e.target.value);switchTo(false)}}>
          {library.map(t=><option key={t.id} value={t.id}>{t.name} · {t.entries.length} 项</option>)}
        </select>
        <button aria-label="删除模板" title="删除模板" onClick={async()=>{
          if(!selected||!await ask({title:"删除周模板？",subject:selected.name,message:"已安排的任务和计时不会改变。",action:"删除模板",danger:true}))return;
          const rest=library.filter(t=>t.id!==id);
          patch({weekTemplates:rest});pick(rest[0]?.id??"");switchTo(false);
        }}><Trash2/></button>
      </div>
      {selected&&preview&&<>
        <div className="wk-lines">{selected.entries.map((s,i)=><div key={i}>
          <small>{weekday(s)} {s.start<240?"次日 ":""}{time(s.start)}–{time(s.end)}</small>
          <b>{d.items.find(t=>t.id===s.task)?.name||"任务已移除"}</b>
          {!!preview.issues[i]&&<small className="danger">{preview.issues[i]==="任务已移除"?"跳过":preview.issues[i]+" 冲突"}</small>}
        </div>)}</div>
        <RepeatPicker value={weekly} choose={v=>{repeat(v);switchTo(false)}}/>
        {weekly&&<label className="wk-next"><input type="checkbox" checked={replace}
          onChange={e=>switchTo(e.target.checked)}/>从本周起替换原有的每周安排</label>}
        <small role="status">可加入 {preview.count} 项 · 跳过 {preview.rejected.length} 项

          {preview.stopped>0&&" · 将停止 "+preview.stopped+" 项原有重复安排，保留单次安排。"}</small>
        <footer><button onClick={close}>取消</button>
          <button className="primary" disabled={!preview.count||!!(preview.stopped&&preview.rejected.length)} onClick={async()=>{
            if(preview.stopped&&!await ask({title:"切换本周起的重复安排？",subject:selected.name,
              message:"将停止 "+preview.stopped+" 项重复安排，加入 "+preview.count+" 项。保留本周之前的安排和所有计时。",action:"确认切换"}))return;
            patch({schedule:preview.rows});done("已加入 "+preview.count+" 项安排");close();
          }}>应用到本周</button></footer>
        {!!(preview.stopped&&preview.rejected.length)&&<small>为避免丢失安排，有冲突时无法整周替换。请先解决冲突或取消替换。</small>}
      </>}
    </>}
  </dialog>;
}
