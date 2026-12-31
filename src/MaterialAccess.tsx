import {useEffect,useMemo,useRef,useState} from "react";
import {Check,RefreshCw,ShieldCheck,ArrowLeft} from "lucide-react";
import {call,date,shift,type Data} from "./model";
import {localOnly} from "./excerpts";
import {latestTrial,studyQuestions} from "./bookPractice";
import {studyingBook} from "./growth";
import type {Book} from "./textbooks";
import {ask} from "./PromptHost";
import {createPortal} from "react-dom";
import {ReviewBooking} from "./ReviewBooking";
import {addReview,reviewLinks,type PlanRequest} from "./practicePlan";
import "./materialAccess.css";

const labels={note:"笔记",book:"教材",practice:"作答",card:"复习卡"};
type Kind=keyof typeof labels;
type Choice={kind:Kind;id:string;plan?:string;includeQA?:boolean;from?:number;to?:number};
type Option={scope:Choice;name:string;detail:string;pages?:number;section?:string;qa?:number};
type Offer={day:string;time:string;minutes:number;indices:number[]};
type Session={code:string;expires:number;scope:Choice[]|null;allowPlan:boolean;offer?:Offer};
type Listing={
  sessions:Session[];
  history:{code:string;event:string;amount:number;at:number}[];
};
type Preview={version:string;sources:{ref:string;kind:Kind;title:string;parts:{at:string;text:string}[]}[]};
const key=(c:Choice)=>JSON.stringify([c.kind,c.id,c.plan]);
const when=(n:number)=>new Date(n*1000).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
const description={
  note:"先按分区筛选，再勾选篇目。默认只含核心笔记，可逐篇加入问答文字。仅限本机的摘录不参与。",
  book:"只读取选定页的文字索引，不传文件、图像或手写。每本一次最多连续 30 页。",
  practice:"只选近七天提交过的题。包含题干、作答文字、自评和错因，不含草稿、笔迹及题图。",
  card:"包含所选卡片的题目、答案、解释、复习次数、最近自评和下次复习日。"
};
function request<T>(action:string,args:object={}){
  return call<T>("material_access",{action,args});
}
function candidates(data:Data,shelf:Book[],today:string):Option[]{
  const notes=data.notes.filter(n=>n.kind==="知识笔记"&&n.document&&!localOnly(n));
  const valid=new Set(notes.map(n=>n.id)),known=new Set(data.notes.map(n=>n.id));
  const all:Option[]=notes.map(n=>{
    const doc=n.document!;
    return {scope:{kind:"note",id:n.id},name:doc.title||"未命名笔记",section:doc.section,
      detail:doc.section+" · "+n.day,qa:doc.pages.length-(doc.summaryOmitted??0)};
  });
  for(const b of shelf){
    const n=Math.max(1,Math.min(b.pages,b.pos?.page||1));
    all.push({scope:{kind:"book",id:b.id,from:n,to:n},name:b.title,pages:b.pages,
      detail:b.format+" · 共 "+b.pages+" 页，已索引 "+b.indexed+" 页"});
  }
  const questions=new Map(studyQuestions(notes).map(r=>[r.note.id,r.note]));
  const week=shift(today,-6);
  for(const row of data.bookPractice??[]){
    const last=latestTrial(row),n=questions.get(row.noteId),plan=data.items.find(x=>x.id===row.bookId&&!x.parent);
    if(!n||!plan||!last||last.day<week||last.day>today)continue;
    all.push({scope:{kind:"practice",id:n.id,plan:plan.id},name:n.document!.title||"未命名练习",
      detail:plan.name+" · "+last.day+" · "+last.rating});
  }
  for(const card of data.reviewCards??[]){
    const source=card.source.ref.noteId;
    if((card.origin!=="手工"||known.has(source))&&!valid.has(source))continue;
    if(card.evidence&&!valid.has(card.evidence.ref.noteId))continue;
    all.push({scope:{kind:"card",id:card.id},name:card.question,detail:card.kind+" · "+(card.grade||"未复习")});
  }
  return all;
}
export function MaterialAccess({data,arrange}:{data:Data;arrange:(p:PlanRequest)=>Promise<void>}){
  const [shelf,books]=useState<Book[]>([]),[listing,show]=useState<Listing>();
  const [scope,choose]=useState<Choice[]>([]),[code,connect]=useState(""),[minutes,duration]=useState(15);
  const [preview,display]=useState<Preview>(),[kind,filter]=useState<Kind>("note"),[term,search]=useState("");
  const [section,select]=useState(""),[plan,selectPlan]=useState(()=>studyingBook(data)),[limit,more]=useState(20);
  const [busy,lock]=useState(false),[error,warn]=useState(""),[status,say]=useState("");
  const [confirmed,check]=useState(false),[now,tick]=useState(Date.now);
  const [allowPlan,permit]=useState(false),[invite,open]=useState<{code:string;offer:Offer;available:{id:string;name:string;retry:boolean}[]}>();
  const top=useRef<HTMLDivElement>(null);
  const today=date(new Date(now));
  const items=useMemo(()=>candidates(data,shelf,today),[data.notes,data.items,data.bookPractice,data.reviewCards,shelf,today]);
  const options=items.filter(item=>item.scope.kind===kind&&(!section||kind!=="note"||item.section===section)
    &&(!plan||kind!=="practice"||item.scope.plan===plan)
    &&(item.name+" "+item.detail).toLowerCase().includes(term.trim().toLowerCase()));
  const sessions=listing?.sessions.filter(s=>s.expires*1000>now)??[];
  const pending=sessions.find(s=>s.code===code&&!s.scope);
  function reset(){display(undefined);check(false);permit(false);warn("");say("")}
  function inspect(session:Session){
    const offer=session.offer;
    if(!offer)return;
    const selected=offer.indices.map(i=>session.scope?.[i-1]);
    if(offer.day!==shift(today,1))return warn("建议日期已过，请重新申请。");
    if(selected.some(s=>s?.plan!==studyingBook(data)))return warn("请先切换到建议对应的计划书，或结束其他计划的计时。");
    const booked=new Set(reviewLinks(data,studyingBook(data),offer.day).flatMap(r=>r.ids));
    const available=selected.flatMap(s=>{
      const item=s&&items.find(o=>key(o.scope)===key(s));
      const record=data.bookPractice?.find(r=>r.noteId===s?.id&&r.bookId===s?.plan);
      return item&&!booked.has(item.scope.id)?[{id:item.scope.id,name:item.name,retry:latestTrial(record)?.rating!=="独立完成"}]:[];
    });
    if(!available.length)return warn("这些题已安排或不再可用，请回到题集复盘查看。");
    open({code:session.code,offer,available});
  }
  async function accept(input:PlanRequest){
    if(!invite)throw Error("建议已失效。");
    addReview(data,input,date());
    const listing=await request<Listing>("take_offer",{code:invite.code,offer:invite.offer});
    show(listing);
    await arrange(input);
    say("已将你确认的复习时段加入周历。可在总结回顾中查看。");
  }
  function change(next:Choice[]){reset();choose(next)}
  function update(item:Choice,fields:Partial<Choice>){
    change(scope.map(s=>key(s)===key(item)?{...s,...fields}:s));
  }
  function names(s:Choice[]){
    return s.map(c=>(items.find(r=>key(r.scope)===key(c))?.name||labels[c.kind])+
      (c.from?" · 第 "+c.from+"–"+c.to+" 页":c.includeQA?" · 含问答":"")).join("、");
  }
  async function run(action:string,target=code){
    lock(true);warn("");say("");
    try{
      if(action==="preview"){
        display(await request<Preview>("preview",{scope,code:target||undefined}));
        check(false);
      }else{
        const next=await request<Listing>(action,{code:target,scope:action==="grant"?scope:undefined,
          version:action==="grant"?preview?.version:undefined,minutes,allowPlan:action==="grant"&&allowPlan,
          offer:action==="decline_offer"?sessions.find(s=>s.code===target)?.offer:undefined});
        show(next);tick(Date.now());
        if(action==="status"){
          books(await call<Book[]>("book_data",{action:"list",args:{}}));
          if(target&&!next.sessions.some(s=>s.code===target&&!s.scope)){connect("");reset()}
        }else if(action==="decline_offer"){say("已拒绝建议，周历未改变。")}
        else if(action==="grant"||action==="revoke"){
          if(target===code){change([]);connect("")}
          say(action==="grant"?"已为这条连接限时授权。请回到助手继续提问。":"该连接已停止访问。");
        }
      }
      if(action!=="status")top.current?.scrollIntoView({block:"start"});
    }catch(e){warn(String(e));if(action==="grant"){display(undefined);check(false)}}
    finally{lock(false)}
  }
  useEffect(()=>{
    void run("status");
    const timer=setInterval(()=>tick(Date.now()),5000);
    return ()=>clearInterval(timer);
  },[]);
  return <div className="ma" ref={top}>
    {invite&&createPortal(<ReviewBooking data={data} today={today} bookId={studyingBook(data)} suggested={invite.offer}
      available={invite.available} save={accept} close={()=>open(undefined)}/>,document.querySelector(".shell")??document.body)}
    <div className="zs-row"><strong><ShieldCheck/>限时共享学习资料</strong>
      <button disabled={busy} onClick={()=>void run("status")}><RefreshCw/>刷新连接</button></div>
    <p>让助手调用 request_material_access，把返回的连接码与你看到的对上。每个码对应一个本机 MCP 进程，同一进程下的对话共用权限。只批准你刚发起的请求。</p>
    {!sessions.length&&<div className="ma-empty">暂无连接申请。可以先选材料，在本机预览。</div>}
    {sessions.map(s=><div className="ma-session" key={s.code}>
      <div className="zs-row"><b>{s.code}</b><small>{s.scope?"已授权":"待核对"} · {when(s.expires)} 到期</small>
        {!s.scope&&<button disabled={busy} aria-pressed={code===s.code} onClick={()=>{reset();connect(s.code)}}>
          {code===s.code?<><Check/>已选连接</>:"选择此连接"}</button>}
        <button disabled={busy} onClick={()=>void run("revoke",s.code)}>{s.scope?"立即撤销":"拒绝"}</button></div>
      {s.scope&&<details><summary>已选 {s.scope.length} 项</summary><p>{names(s.scope)}</p></details>}
      {s.offer?<div className="zs-row"><strong>明日建议 · {s.offer.time} 起 {s.offer.minutes} 分钟</strong>
        <button disabled={busy} onClick={()=>inspect(s)}>核对复习建议</button>
        <button disabled={busy} onClick={()=>void run("decline_offer",s.code)}>拒绝建议</button></div>:
        s.allowPlan&&<small>允许提交一份明日复习建议。助手提交后请刷新连接。</small>}
    </div>)}
    {status&&<p role="status">{status}</p>}
    {error&&<p role="alert">{error}</p>}
    {preview?<div>
      <div className="zs-row"><strong>可读取的全部文字 · {preview.sources.length} 项</strong>
        <button disabled={busy} onClick={reset}><ArrowLeft/>返回选择</button></div>
      <div className="ma-preview">{preview.sources.map((s,i)=><details key={s.ref} open={!i}>
        <summary>{s.ref} · {labels[s.kind]} · {s.title}（{s.parts.length} 段）</summary>
        {s.parts.map((p,i)=><div key={i}><small>{i+1}　{p.at}</small><pre>{p.text}</pre></div>)}
      </details>)}</div>
      {pending?<><p>助手可能将这些文字发给在线模型。请检查姓名、账号等私人信息。撤销只会阻止以后的访问。</p>
        {scope.some(c=>c.kind==="practice")&&<label className="ma-check"><input type="checkbox" disabled={busy} checked={allowPlan}
          onChange={e=>{permit(e.target.checked);check(false)}}/>允许基于所选作答提议一次明日复习，写入周历前由我确认</label>}
        <label className="ma-check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>check(e.target.checked)}/>
          已核对连接码 {pending.code}，同意共享上方预览内容</label>
        <div className="zs-row"><select aria-label="授权有效期" value={minutes} disabled={busy} onChange={e=>duration(+e.target.value)}>
          {[5,15,30].map(m=><option key={m} value={m}>{m} 分钟</option>)}</select>
          <button className="primary" disabled={!confirmed||busy} onClick={()=>void run("grant")}>确认限时授权</button></div>
      </>:<p>当前仅在本机预览。选中有效的连接申请后，请重新预览并确认。</p>}
    </div>:<>
      <div className="zs-row"><strong>选择范围</strong>
        <button disabled={busy||!scope.length} onClick={()=>change([])}>清空选择</button>
        <button className="primary" disabled={busy||!scope.length} onClick={()=>void run("preview")}>预览所选 {scope.length} 项</button></div>
      <fieldset disabled={busy}>
        <div className="ma-tabs">{(Object.keys(labels) as Kind[]).map(k=><button key={k} aria-pressed={kind===k} onClick={()=>{filter(k);search("");more(20)}}>
          {labels[k]} {scope.filter(c=>c.kind===k).length||""}</button>)}</div>
        <p>{description[kind]}</p>
        <div className="zs-row">
          {kind==="note"&&<select aria-label="授权笔记分区" value={section} onChange={e=>{select(e.target.value);more(20)}}>
            <option value="">全部分区</option>{Array.from(new Set(items.map(r=>r.section).filter(Boolean))).map(s=><option key={s}>{s}</option>)}</select>}
          {kind==="practice"&&<select aria-label="作答计划书" value={plan} onChange={e=>{selectPlan(e.target.value);more(20)}}>
            {data.items.filter(r=>!r.parent).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>}
          <input type="search" aria-label="搜索可选资料" placeholder="搜索名称或分类" value={term} onChange={e=>{search(e.target.value);more(20)}}/>
        </div>
        <div className="ma-options">
        {!options.length&&<p>当前范围没有可选材料。</p>}
        {options.slice(0,limit).map(o=>{
          const match=scope.find(c=>key(c)===key(o.scope));
          return <div key={key(o.scope)}>
            <label><input type="checkbox" checked={!!match} disabled={!match&&scope.length>=20} onChange={()=>change(match?scope.filter(v=>v!==match):[...scope,o.scope])}/>
              <span>{o.name}<small>{o.detail}</small></span></label>
            {match&&!!o.qa&&<label className="ma-child"><input type="checkbox" checked={!!match.includeQA} onChange={e=>update(match,{includeQA:e.target.checked})}/>含可共享的 {o.qa} 轮问答文字</label>}
            {match&&!!o.pages&&<div className="ma-range">{(["from","to"] as const).map(field=><label key={field}>
              {field==="from"?"起始页":"结束页"}<input type="number" min={1} max={o.pages} value={match[field]||""}
                onChange={e=>update(match,{[field]:Number(e.target.value)})}/></label>)}</div>}
          </div>;
        })}
        {limit<options.length&&<button onClick={()=>more(limit+20)}>再看 20 项</button>}
        </div>
      </fieldset>
    </>}
    {!!listing?.history.length&&<details><summary>本机访问记录 · 最近 {listing.history.length} 条</summary>
      <p>只记时间、连接码、操作和数量，不记搜索词或原文。</p>
      {listing.history.map((h,i)=><p key={i}>{when(h.at)}　{h.code}　{h.event}{h.amount?" · "+h.amount:""}</p>)}
      <button disabled={busy} onClick={async()=>{
        if(await ask({title:"清空访问记录？",message:"不会撤销当前授权。",action:"确认清空"}))void run("clear_history");
      }}>清空记录</button>
    </details>}
  </div>;
}
