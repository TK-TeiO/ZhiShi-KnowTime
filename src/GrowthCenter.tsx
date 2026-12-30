import {useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,BookOpen,Check,ChevronRight,FileUp,MessagesSquare,X} from "lucide-react";
import {acceptedHistory} from "./historyAI";
import {companionFor,companions,Portrait,timerPose} from "./Companions";
import {brief,type Data} from "./model";
import type {Card} from "./recall";
import {ask} from "./PromptHost";
import {cardRevision,growthOf,lookOf,outfitOf,progress,replaceGrowth,studyingBook,
  currentLesson,practicePoints,type BookGrowth,type Lesson} from "./growth";
import {pageName,type Locator} from "./knowledgeBase";
import type {Outfit} from "./petOutfit";
import {PersonalCenter} from "./PersonalCenter";
import {demoBook} from "./teaching";
import {TeachPartner} from "./TeachPartner";
import "./growth.css";

export type GrowthEntry={bookId:string;profile?:boolean;card?:Card;noteId?:string;seen?:boolean;review?:()=>void};
type Edit=(g:BookGrowth)=>BookGrowth;
type Props={
  importFiles:(files:File[])=>void;
  entry:GrowthEntry;d:Data;today:string;token:string;close:()=>void;cards:()=>void;
  save:(id:string,apply:Edit)=>Promise<boolean>;review:(card:Card)=>void;
};
export function PartnerChoice({d,value,change,disabled=false,outfit}:{d:Data;value:string;change:(id:string)=>void;disabled?:boolean;outfit?:Outfit}){
  const look=companionFor(value||d.petId);
  return <label className="growth-choice">
    <span className="growth-face"><Portrait look={look} outfit={outfit}/></span>
    <span>本书的学习伙伴
      <select value={value} disabled={disabled} onChange={e=>change(e.currentTarget.value)}>
        <option value="">沿用默认 · {companionFor(d.petId).name}</option>
        {companions.map(l=><option key={l.id} value={l.id}>{l.name} · {l.variant}</option>)}
      </select>
    </span>
  </label>;
}
export function GrowthStrip({d,open}:{d:Data;open:()=>void}){
  const g=growthOf(d,d.book);
  const look=companionFor(lookOf(d,d.book));
  const stats=useMemo(()=>progress(d,d.book),[d.items,d.logs,d.book]);
  const here=studyingBook(d)===d.book;
  return <button className="growth-strip" onClick={open}>
    <span className="growth-face"><Portrait look={look} pose={timerPose(here?d.active:null)} outfit={outfitOf(g)}/></span>
    <span><strong>{look.name}的练习册</strong>
      <small>{!here?"当前仅预览":stats.total?"已学习 "+stats.days.size+" 天":"一起完成第一次专注"}</small></span>
    <b>伙伴成长<ChevronRight/></b>
  </button>;
}

export function GrowthCenter(props:Props){
  const {today,entry}=props;
  const box=useRef<HTMLDialogElement>(null);
  const historyFile=useRef<HTMLInputElement>(null);
  const [sample,example]=useState<Data>();
  const [sampleProfile,showSampleProfile]=useState(false);
  const profile=entry.profile||sampleProfile;
  const [profilePage,setProfilePage]=useState<"徽章"|"成就">("徽章");
  const [realBook,choose]=useState(entry.bookId);
  const d=sample??props.d,id=sample?.book??realBook;
  const g=growthOf(d,id);
  const outfit=outfitOf(g);

  const [active,teach]=useState(!!entry.card||!!entry.noteId);
  const [note,setNote]=useState<{id:string;ref?:Locator}|undefined>(entry.noteId?{id:entry.noteId}:undefined);
  const [variation,setVariation]=useState(false);
  const [card,select]=useState(entry.card);
  const [pending,dirty]=useState(false);
  const [busy,wait]=useState(false);
  const [message,report]=useState("");
  const saving=useRef(false);
  const book=d.items.find(i=>i.id===id);
  const look=companionFor(lookOf(d,id));
  const stats=useMemo(()=>progress(d,id),[d.items,d.logs,id]);
  const cards=d.reviewCards??[];
  useLayoutEffect(()=>{
    const el=box.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  useLayoutEffect(()=>{
    box.current?.querySelector(".growth-body")?.scrollTo(0,0);
  },[!!sample,active]);
  async function write(apply:Edit){
    if(saving.current)return false;
    saving.current=true;wait(true);report("");
    try{
      if(sample){example({...d,growth:replaceGrowth(d,apply(g))});return true}
      if(await props.save(id,apply))return true;
      report("未能保存，请检查计划书、练习材料和本机保存状态。");
      return false;
    }finally{saving.current=false;wait(false)}
  }
  function practice(c?:Card,ref?:Locator,variant=false){
    report("");select(c);setNote(ref?{id:ref.noteId,ref}:undefined);setVariation(variant);teach(true)
  }
  function label(l:Lesson){
    const ref=l.passage;
    return ref?(d.notes.find(n=>n.id===ref.noteId)?.document?.title||"笔记")+" · "+pageName(ref.page):
      cards.find(c=>c.id===l.cardId)?.question||"原卡已删除";
  }
  const points=profile?[]:practicePoints(g).filter(p=>currentLesson(d,p.marked));
  async function leave(close=false){
    if(busy)return;
    if(pending&&!await ask({title:"放弃未保存的内容？",message:"本轮未保存的对话和修改会丢失。已经发送的文字无法撤回。",action:"放弃并返回",danger:true}))return;
    dirty(false);report("");
    if(!close&&active&&!entry.card){teach(false);return}
    if(!close&&sampleProfile){showSampleProfile(false);return}
    if(!close&&sample){example(undefined);return}
    props.close();
  }
  const title=active?"教会你的合作伙伴":profile?"个人中心":"伙伴成长";
  return <dialog className={"growth-dialog"+(profile&&!active?" profile-dialog":"")} aria-label={title} ref={box} data-pending={pending||busy}
    onCancel={e=>{e.preventDefault();void leave()}}>
    <header>
      {(sample||active&&!entry.card)&&<button aria-label="返回" onClick={()=>void leave()}><ArrowLeft/></button>}
      <h2>{title}</h2><span>{profile&&!active?"徽章与成就":book?.name}</span>
      {sample&&<b>虚构示例 · 退出即重置</b>}
      {profile&&!active&&!sample&&<>
        <button className="profile-import" disabled={busy||pending} onClick={()=>historyFile.current?.click()}
          title="选择 ChatGPT、Gemini 导出记录或本地文本，用 AI 整理为笔记"><FileUp/>导入数据</button>
        <input hidden ref={historyFile} type="file" multiple accept={acceptedHistory} onChange={e=>{
          const files=Array.from(e.target.files??[]);
          e.target.value="";
          if(files.length)props.importFiles(files);
        }}/>
      </>}
      <button aria-label="关闭" disabled={busy} onClick={()=>void leave(true)}><X/></button>
    </header>
    {message&&<div role="alert" className="growth-warning">{message}</div>}
    {active?<TeachPartner d={d} bookId={id} chooseBook={choose} initial={card} fromCard={!!entry.card}
      note={note} variation={variation}
      sample={!!sample} seen={!!entry.seen} token={props.token} save={write} dirty={dirty} busy={busy}
      review={props.review} finish={()=>{dirty(false);if(entry.card)props.close();else {teach(false);report(note?"已存入本书的练习册，没有新增卡片。":"已存入本书的练习册，原卡的复习日期未改变。")}}}/>
    :profile?<PersonalCenter key={(sample?"sample/":"book/")+id} d={d} id={id} stats={stats} save={write} busy={busy}
      page={profilePage} setPage={setProfilePage} dirty={dirty} practice={practice} choose={next=>{choose(next);report("")}}
      demo={sample?undefined:()=>{example(demoBook(today));report("")}}/>
    :<div className="growth-body">
      <section className="growth-hero">
        <div className="growth-portrait"><Portrait look={look} pose={timerPose(studyingBook(d)===id?d.active:null)} outfit={outfit}/></div>
        <div><small>{book?.name} · {stats.days.size?"已学习 "+stats.days.size+" 天":"准备出发"}</small>
          <h2>{look.name}的练习册</h2>
          <div className="growth-counts">
            <div><strong>{brief(stats.total)}</strong>本书专注</div>
            <div><strong>{brief(stats.days.get(today)??0)}</strong>今天已存</div>
            <div><strong>{stats.done} / {stats.tasks.length}</strong>末级任务</div>
          </div>
        </div>
      </section>
      <div className="growth-line">
        <PartnerChoice d={d} outfit={outfit} value={g.lookId??""} disabled={busy} change={lookId=>void write(old=>({...old,lookId}))}/>
        <small>换伙伴保留本书的学习进度。<br/>专注结束保存后计入，学习日无需连续。</small>
      </div>
      <section className="growth-challenge">
        <MessagesSquare/>
        <div><h3>教会你的合作伙伴</h3>
          <small>{cards.length?"从一张复习卡开始，讲清思路，再让"+look.name+"试着做一遍。":"也可以打开知识笔记，点「讲给伙伴」，选一段文字直接练习。"}</small></div>
        {cards.length?<button className="primary" disabled={busy} onClick={()=>practice()}>检测学习成果<ArrowRight/></button>:
          <button className="primary" disabled={busy} onClick={props.cards}>去制卡</button>}
      </section>
      {sample&&<button className="growth-link" disabled={busy} onClick={()=>{setProfilePage("徽章");showSampleProfile(true);report("")}}>
        查看示例个人中心<ChevronRight/></button>}
      {!sample&&<button className="growth-link" disabled={busy} onClick={()=>{const demo=demoBook(today);example(demo);report("")}}>
        <BookOpen/>体验考研示例 · 试讲 FIFO 和 LRU，不改个人记录<ChevronRight/></button>}
      <div className="growth-section"><h3>一起完成的事</h3><span>{stats.done} / {stats.tasks.length}</span></div>
      <progress max={stats.tasks.length||1} value={stats.done}/>
      <details className="growth-tasks"><summary>{stats.tasks.find(t=>!t.done)?.name?"下一项 · "+stats.tasks.find(t=>!t.done)?.name:stats.tasks.length?"这一组都做完了":"还没添加任务"}</summary>
        {stats.tasks.map(t=><div key={t.id}>{t.done?<Check/>:<span>○</span>}{t.name}</div>)}</details>
      <div className="growth-section"><h3>薄弱点</h3><span>只看你勾选的「想再练」</span></div>
      {!points.length&&<small>想回头再试的地方，可以在保存小结时标记。之后独立做对一道新变式，就会记为已突破。</small>}
      {points.map(({marked:l,success})=><div className="growth-record" key={l.id}>
        <strong>{success?"已突破":"想再练"} · {label(l).slice(0,65)}</strong>
        <p>{l.day} · {l.source} · {l.summary}</p>
        {success?<small>{success.day} · {success.source} · 你独立做对了新变式！{success.summary}</small>:
          <button className="growth-link" disabled={busy} onClick={()=>practice(cards.find(c=>c.id===l.cardId),l.passage,true)}>再练变式</button>}
      </div>)}
      <div className="growth-section"><h3>讲题记录</h3><span>只留在本机</span></div>
      {!g.lessons.length&&<small>还没有讲题记录。只有你主动开始检测，伙伴才会提问。</small>}
      {g.lessons.map(l=>{
        const c=cards.find(c=>c.id===l.cardId);
        return <details className="growth-record" key={l.id}><summary>{l.day} · {l.outcome} · {label(l)}</summary>
          <small>{companionFor(l.lookId).name} · {l.source} · {d.items.find(t=>t.id===l.task)?.name??"原任务已移除"}{c&&l.revision!==cardRevision(c)?" · 原卡已修改":""}</small>
          {l.variant&&<p>变式 · {l.variant}</p>}<p>{l.summary}</p>
          {l.passage&&(currentLesson(d,l)?<button className="growth-link" disabled={busy} onClick={()=>practice(undefined,l.passage)}>用原段再练一次</button>:
            <small>原段已更新或不可用，旧小结仅供回看。</small>)}
          {c&&<button className="growth-link" disabled={busy} onClick={()=>practice(c)}>用原卡再练一次</button>}
          <button disabled={busy} onClick={async()=>{if(await ask({title:"删除这次讲题小结？",message:"不会改变复习进度或收回已有纪念。",action:"删除小结",danger:true}))
            await write(old=>({...old,lessons:old.lessons.filter(x=>x.id!==l.id)}))}}>删除小结</button>
        </details>
      })}
    </div>}
  </dialog>;
}
