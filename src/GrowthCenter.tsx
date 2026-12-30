import {useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,BookOpen,Check,ChevronRight,GraduationCap,Medal,MessagesSquare,Star,X} from "lucide-react";
import {companionFor,companions,Portrait,timerPose} from "./Companions";
import {brief,date,type Data} from "./model";
import type {Card} from "./recall";
import {ask} from "./PromptHost";
import {cardRevision,graduate,growthOf,honorTeacher,lookOf,outfitOf,progress,replaceGrowth,studyingBook,toggleWear,wearing,
  currentLesson,practicePoints,teacherEvidence,type BookGrowth,type Lesson} from "./growth";
import {pageName,type Locator} from "./knowledgeBase";
import {fabrics,type Fabric,type Outfit} from "./petOutfit";
import {Keepsake} from "./PetAttire";
import {demoBook} from "./teaching";
import {TeachPartner} from "./TeachPartner";
import "./growth.css";

export type GrowthEntry={bookId:string;card?:Card;noteId?:string;seen?:boolean;review?:()=>void};
type Edit=(g:BookGrowth)=>BookGrowth;
type Props={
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
      <small>{!here?"当前仅预览":stats.total?"已学习 "+stats.days.size+" 天":"一起完成第一次专注"}
        {g.awards.length?" · "+g.awards.length+" 件纪念":""}</small></span>
    <b>伙伴成长<ChevronRight/></b>
  </button>;
}

function Wardrobe({g,lookId,busy,save}:{g:BookGrowth;lookId:string;busy:boolean;save:(apply:Edit)=>Promise<boolean>}){
  const [trial,preview]=useState<Outfit>();
  const actual=outfitOf(g), show=trial??actual;
  const [pose,act]=useState<"idle"|"happy"|"study"|"think"|"nap">("idle");
  function style(change:Pick<Partial<Outfit>,"fabric"|"onCap">){
    if(trial)preview({...trial,...change});
    else void save(old=>({...old,...change}));
  }
  const owned=g.awards.find(a=>a.kind==="学士帽");
  const hat=wearing(g).cap??owned?.key;
  return <details className="wardrobe" onToggle={e=>{if(!e.currentTarget.open)preview(undefined)}}>
    <summary>伙伴穿戴<span>试戴学士帽与胸针</span></summary>
    <div>
      <div className="wardrobe-mirror">
        <Portrait look={companionFor(lookId)} outfit={show} pose={pose==="happy"?"idle":pose} happy={pose==="happy"}/>
        <select aria-label="预览动作" value={pose} onChange={e=>act(e.target.value as typeof pose)}>
          <option value="idle">待机</option><option value="happy">招呼</option><option value="study">学习</option>
          <option value="think">思考</option><option value="nap">小睡</option>
        </select>
      </div>
      <div>
        <h3>{trial?"试戴中":show.cap||show.badge?"正在穿戴":"还没有穿戴纪念"}</h3>
        <small>{trial?"仅在这里预览，不会更改桌宠或发放奖励。":"完成阶段目标后可以戴上学士帽。在下方的纪念记录里挑选胸针。"}</small>
        <div className="wear-options">
          <button className="primary" disabled={busy} onClick={()=>preview(trial?undefined:{...actual,cap:true,badge:actual.badge??"专题小教员"})}>
            {trial?"结束试戴":"试戴整套"}</button>
          {!trial&&hat&&<button disabled={busy} onClick={()=>void save(old=>toggleWear(old,hat))}>{actual.cap?"摘下帽子":"戴上帽子"}</button>}
        </div>
        {show.cap&&<>
          <strong>帽子颜色</strong>
          <div className="wear-options">{(Object.keys(fabrics) as Fabric[]).map(fabric=>
            <button key={fabric} data-fabric={fabric} aria-pressed={show.fabric===fabric} disabled={busy}
              onClick={()=>style({fabric})}><i/>{fabrics[fabric]}</button>)}</div>
          {show.badge&&<><strong>徽章位置</strong><div className="wear-options">
            <button disabled={busy} aria-pressed={!show.onCap} onClick={()=>style({onCap:false})}>别在衣服上</button>
            <button disabled={busy} aria-pressed={!!show.onCap} onClick={()=>style({onCap:true})}>别在帽子上</button>
          </div></>}
        </>}
      </div>
    </div>
  </details>;
}
export function GrowthCenter(props:Props){
  const {today,entry}=props;
  const box=useRef<HTMLDialogElement>(null);
  const [sample,example]=useState<Data>();
  const [realBook,choose]=useState(entry.bookId);
  const d=sample??props.d,id=sample?.book??realBook;
  const g=growthOf(d,id);
  const outfit=outfitOf(g), worn=wearing(g);
  const [goal,editGoal]=useState(g.goal??"");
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
  const ready=cards.filter(c=>!g.awards.some(a=>a.key==="teach/"+c.id)&&teacherEvidence(g,c));
  const changed=!active&&goal!==(g.goal??"");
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
  const points=practicePoints(g).filter(p=>currentLesson(d,p.marked));
  async function leave(close=false){
    if(busy)return;
    if((pending||changed)&&!await ask({title:"放弃未保存的内容？",message:"本轮未保存的对话和修改会丢失。已经发送的文字无法撤回。",action:"放弃并返回",danger:true}))return;
    dirty(false);report("");
    if(!close&&active&&!entry.card){teach(false);editGoal(g.goal??"");return}
    if(!close&&sample){example(undefined);editGoal(growthOf(props.d,realBook).goal??"");return}
    props.close();
  }
  const hasCap=g.awards.some(a=>a.key==="goal/"+g.goal);
  const title=active?"教会你的合作伙伴":"伙伴成长";
  return <dialog className="growth-dialog" aria-label={title} ref={box} data-pending={pending||changed||busy}
    onCancel={e=>{e.preventDefault();void leave()}}>
    <header>
      {(sample||active&&!entry.card)&&<button aria-label="返回" onClick={()=>void leave()}><ArrowLeft/></button>}
      <h2>{title}</h2><span>{book?.name}</span>
      {sample&&<b>虚构示例 · 退出即重置</b>}
      <button aria-label="关闭" disabled={busy} onClick={()=>void leave(true)}><X/></button>
    </header>
    {message&&<div role="alert" className="growth-warning">{message}</div>}
    {active?<TeachPartner d={d} bookId={id} chooseBook={choose} initial={card} fromCard={!!entry.card}
      note={note} variation={variation}
      sample={!!sample} seen={!!entry.seen} token={props.token} save={write} dirty={dirty} busy={busy}
      review={props.review} finish={()=>{dirty(false);if(entry.card)props.close();else {teach(false);editGoal(g.goal??"");report(note?"已存入本书的练习册，没有新增卡片。":"已存入本书的练习册，原卡的复习日期未改变。")}}}/>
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
      {!!ready.length&&<button className="growth-link" onClick={()=>box.current?.querySelector(".growth-earned")?.scrollIntoView({block:"center"})}>
        <Medal/>有 {ready.length} 张卡符合「专题小教员」条件，查看依据<ChevronRight/></button>}
      <div className="growth-line">
        <PartnerChoice d={d} outfit={outfit} value={g.lookId??""} disabled={busy} change={lookId=>void write(old=>({...old,lookId}))}/>
        <small>换伙伴保留本书的进度和纪念。<br/>专注结束保存后计入，学习日无需连续。</small>
      </div>
      <Wardrobe key={id} g={g} lookId={look.id} busy={busy} save={write}/>
      <section className="growth-challenge">
        <MessagesSquare/>
        <div><h3>教会你的合作伙伴</h3>
          <small>{cards.length?"从一张复习卡开始，讲清思路，再让"+look.name+"试着做一遍。":"也可以打开知识笔记，点「讲给伙伴」，选一段文字直接练习。"}</small></div>
        {cards.length?<button className="primary" disabled={changed} onClick={()=>practice()}>检测学习成果<ArrowRight/></button>:
          <button className="primary" disabled={changed} onClick={props.cards}>去制卡</button>}
      </section>
      {!sample&&<button className="growth-link" disabled={changed} onClick={()=>{const demo=demoBook(today);example(demo);editGoal(demo.growth![0].goal!);report("")}}>
        <BookOpen/>体验考研示例 · 试讲 FIFO 和 LRU，不改个人记录<ChevronRight/></button>}
      {changed&&<small>请先保存或取消下方的阶段目标修改，再进入练习。</small>}
      <div className="growth-section"><h3>一起完成的事</h3><span>{stats.done} / {stats.tasks.length}</span></div>
      <progress max={stats.tasks.length||1} value={stats.done}/>
      <details className="growth-tasks"><summary>{stats.tasks.find(t=>!t.done)?.name?"下一项 · "+stats.tasks.find(t=>!t.done)?.name:stats.tasks.length?"这一组都做完了":"还没添加任务"}</summary>
        {stats.tasks.map(t=><div key={t.id}>{t.done?<Check/>:<span>○</span>}{t.name}</div>)}</details>
      <div className="growth-section"><h3>纪念架</h3><span>可以同时戴一顶学士帽和一枚徽章</span></div>
      <div className="growth-shelf">
        {(["练习册","常来坐坐","章节书签","专题小教员","学士帽"] as const).map((kind,i)=>{
          const got=g.awards.find(a=>a.kind===kind);
          const hints=["累计专注 10 分钟",Math.min(stats.regular,3)+" / 3 天各满 10 分钟","完成本书全部任务","讲清后隔日独立做变式","确认完成阶段目标"];
          return <div key={kind} data-owned={!!got}><Keepsake kind={kind} fabric={outfit.fabric}/><strong>{kind}</strong><small>{got?"已获得":hints[i]}</small></div>
        })}
      </div>
      {ready.map(c=><section className="growth-earned" key={c.id}>
        <strong>可以授予「专题小教员」</strong><p>{c.question}</p>
        {teacherEvidence(g,c)!.map(l=><p key={l.id}>{l.day} · {l.outcome} · {l.source} · {l.summary}</p>)}
        <button className="primary" disabled={busy} onClick={async()=>{
          if(await ask({title:"确认这两次练习都符合要求？",message:"你已讲清原理，也在另一天独立完成变式。确认后把这枚徽章交给"+look.name+"。",action:"确认授勋"}))
            await write(old=>honorTeacher(old,c,look.id,date()));
        }}><Star/>核对并授勋</button>
      </section>)}
      <label htmlFor="growth-goal">我的阶段目标</label>
      <div className="growth-goal">
        <input id="growth-goal" placeholder="例如 完成操作系统第一轮复习" maxLength={80} value={goal} disabled={busy} onChange={e=>editGoal(e.target.value)}/>
        {changed?<><button onClick={()=>editGoal(g.goal??"")}>取消</button><button className="primary" disabled={busy}
          onClick={async()=>{const text=goal.trim();if(await write(old=>({...old,goal:text})))editGoal(text)}}>保存目标</button></>:
          <button disabled={!g.goal||hasCap||busy} className="growth-link" onClick={async()=>{
            if(await ask({title:"已完成自己约定的阶段目标？",subject:goal,message:"确认后，"+look.name+"会戴上学士帽。可以在「伙伴穿戴」里换颜色。",action:"确认并颁发学士帽"}))
              await write(old=>graduate(old,look.id,date()));
          }}><GraduationCap/>{hasCap?"已颁发":"颁发学士帽"}</button>}
      </div>
      {g.awards.map(a=><div className="growth-award" key={a.key}>
        <Keepsake kind={a.kind} fabric={outfit.fabric}/><div><strong>{a.kind}</strong> · {companionFor(a.lookId).name} · {a.day}<small>{a.basis}</small>
          {a.evidence&&(()=>{const l=g.lessons.find(l=>a.evidence?.includes(l.id));const c=cards.find(c=>c.id===l?.cardId);
            return c?<button className="growth-link" disabled={changed} onClick={()=>practice(c)}>{c.question.slice(0,35)} · 再练</button>:<small>原练习已移除</small>})()}</div>
        <button disabled={busy} aria-pressed={a.key===worn.cap||a.key===worn.badge} onClick={()=>void write(old=>toggleWear(old,a.key))}>{a.key===worn.cap||a.key===worn.badge?"取下":"佩戴"}</button>
      </div>)}
      <div className="growth-section"><h3>薄弱点</h3><span>只看你勾选的「想再练」</span></div>
      {!points.length&&<small>想回头再试的地方，可以在保存小结时标记。之后独立做对一道新变式，就会记为已突破。</small>}
      {points.map(({marked:l,success})=><div className="growth-record" key={l.id}>
        <strong>{success?"已突破":"想再练"} · {label(l).slice(0,65)}</strong>
        <p>{l.day} · {l.source} · {l.summary}</p>
        {success?<small>{success.day} · {success.source} · 你独立做对了新变式！{success.summary}</small>:
          <button className="growth-link" disabled={changed||busy} onClick={()=>practice(cards.find(c=>c.id===l.cardId),l.passage,true)}>再练变式</button>}
      </div>)}
      <div className="growth-section"><h3>讲题记录</h3><span>只留在本机</span></div>
      {!g.lessons.length&&<small>还没有讲题记录。只有你主动开始检测，伙伴才会提问。</small>}
      {g.lessons.map(l=>{
        const c=cards.find(c=>c.id===l.cardId);
        return <details className="growth-record" key={l.id}><summary>{l.day} · {l.outcome} · {label(l)}</summary>
          <small>{companionFor(l.lookId).name} · {l.source} · {d.items.find(t=>t.id===l.task)?.name??"原任务已移除"}{c&&l.revision!==cardRevision(c)?" · 原卡已修改":""}</small>
          {l.variant&&<p>变式 · {l.variant}</p>}<p>{l.summary}</p>
          {l.passage&&(currentLesson(d,l)?<button className="growth-link" disabled={changed} onClick={()=>practice(undefined,l.passage)}>用原段再练一次</button>:
            <small>原段已更新或不可用，旧小结仅供回看。</small>)}
          {c&&<button className="growth-link" disabled={changed} onClick={()=>practice(c)}>用原卡再练一次</button>}
          <button disabled={busy} onClick={async()=>{if(await ask({title:"删除这次讲题小结？",message:"不会改变复习进度或收回已有纪念。",action:"删除小结",danger:true}))
            await write(old=>({...old,lessons:old.lessons.filter(x=>x.id!==l.id)}))}}>删除小结</button>
        </details>
      })}
    </div>}
  </dialog>;
}
