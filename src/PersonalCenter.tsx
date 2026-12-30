import {useLayoutEffect,useRef,useState} from "react";
import {BookOpen,Check,Flag,GraduationCap,Medal,Star,Trophy} from "lucide-react";
import {companionFor,Portrait} from "./Companions";
import {brief,date,type Data} from "./model";
import type {Card} from "./recall";
import {ask} from "./PromptHost";
import {completeStage,completedGoal,growthOf,honorTeacher,isMajor,lookOf,outfitOf,progress,stageKinds,
  teacherEvidence,toggleWear,wearing,type BookGrowth,type StageKind} from "./growth";
import {fabrics,type Fabric,type Outfit} from "./petOutfit";
import {Keepsake} from "./PetAttire";

type Edit=(g:BookGrowth)=>BookGrowth;
type Props={
  page:"徽章"|"成就";setPage:(tab:"徽章"|"成就")=>void;
  d:Data;id:string;stats:ReturnType<typeof progress>;busy:boolean;save:(apply:Edit)=>Promise<boolean>;
  practice:(c:Card)=>void;choose:(id:string)=>void;dirty:(value:boolean)=>void;demo?:()=>void;
};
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
        <small>{trial?"仅在这里预览，不会更改桌宠或发放奖励。":"在下方挑选已获得的徽章。完成重大阶段或最终阶段后可获学士帽。"}</small>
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

export function PersonalCenter({page,setPage,d,id,stats,busy,save:write,practice,choose,dirty,demo}:Props){
  const g=growthOf(d,id),look=companionFor(lookOf(d,id)),outfit=outfitOf(g),worn=wearing(g);
  const currentBook=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{currentBook.current?.scrollIntoView({block:"nearest",inline:"nearest"})},[id]);
  const books=d.items.filter(i=>!i.parent);
  const cards=d.reviewCards??[];
  const ready=cards.filter(c=>!g.awards.some(a=>a.key==="teach/"+c.id)&&teacherEvidence(g,c));
  const [goal,editGoal]=useState(g.goal??"");
  const [kind,setKind]=useState<StageKind>(g.stageKind??"普通阶段");
  const changed=goal!==(g.goal??"")||kind!==(g.stageKind??"普通阶段");
  useLayoutEffect(()=>{dirty(changed)},[dirty,changed]);
  const major=isMajor(kind),done=completedGoal(g);
  const badges=g.awards.filter(a=>a.kind!=="学士帽");
  const caps=g.awards.length-badges.length;
  const stages=(g.completedStages?.length??0)+caps;
  const goals=[
    {kind:"练习册",hint:"累计专注 10 分钟",value:Math.floor(stats.total/60000),max:10,unit:"分钟"},
    {kind:"常来坐坐",hint:"3 天各专注满 10 分钟",value:stats.regular,max:3,unit:"天"},
    {kind:"章节书签",hint:"完成本书全部末级任务",value:stats.done,max:stats.tasks.length,unit:"项"},
    {kind:"专题小教员",hint:"讲清后隔日独立做对变式",value:ready.length,max:1,unit:"张"}
  ] as const;
  async function finish(){
    if(!await ask({title:"已完成这个"+kind+"？",subject:goal,
      message:major?"确认后将记入本书的成就，并为"+look.name+"戴上学士帽。":"确认后将记入本书的成就。",
      action:major?"确认并颁发学士帽":"确认完成"}))return;
    await write(old=>old.goal===g.goal&&old.stageKind===g.stageKind?completeStage(old,look.id,date()):old);
  }
  return <div className="profile-layout">
    <div className="profile-books">
      <h3>我的计划书</h3>
      <div>{books.map(b=><button key={b.id} ref={b.id===id?currentBook:undefined} aria-pressed={b.id===id} disabled={busy||changed}
        onClick={()=>choose(b.id)}><BookOpen/><span>{b.name}</span></button>)}</div>
      {demo&&<button className="profile-demo" disabled={busy||changed} onClick={demo}>体验虚构示例</button>}
    </div>
    <div className="profile-main">
      <div className="profile-tabs">{(["徽章","成就"] as const).map(tab=>
        <button key={tab} aria-pressed={page===tab} disabled={changed||busy} onClick={()=>setPage(tab)}>
          {tab==="徽章"?<Medal/>:<Trophy/>}{tab}</button>)}</div>
      <div className="growth-body" key={page}>
        <section className="growth-hero">
          <div className="growth-portrait"><Portrait look={look} outfit={outfit}/></div>
          <div><small>{look.name} · 已学习 {stats.days.size} 天</small>
            <h2>{books.find(b=>b.id===id)?.name}</h2>
            <div className="growth-counts">
              <div><strong>{badges.length} 枚</strong>获得徽章</div>
              <div><strong>{stages} 个</strong>完成阶段</div>
              <div><strong>{brief(stats.total)}</strong>累计专注</div>
            </div>
          </div>
        </section>
        {page==="徽章"?<>
          <div className="growth-section"><h3>本书徽章</h3><span>已解锁 {new Set(badges.map(a=>a.kind)).size} / 4 种</span></div>
          <div className="growth-shelf">{goals.map(({kind,hint})=>{
            const got=badges.find(a=>a.kind===kind);
            return <div key={kind} data-owned={!!got}><Keepsake kind={kind} fabric={outfit.fabric}/>
              <strong>{kind}</strong><small>{got?"已获得":hint}</small></div>
          })}</div>
          {ready.map(c=><section className="growth-earned" key={c.id}>
            <strong>可以授予「专题小教员」</strong><p>{c.question}</p>
            {teacherEvidence(g,c)!.map(l=><p key={l.id}>{l.day} · {l.outcome} · {l.source} · {l.summary}</p>)}
            <button className="primary" disabled={busy} onClick={async()=>{
              if(await ask({title:"确认这两次练习都符合要求？",message:"你已讲清原理，也在另一天独立完成变式。确认后把这枚徽章交给"+look.name+"。",action:"确认授勋"}))
                await write(old=>honorTeacher(old,c,look.id,date()));
            }}><Star/>核对并授勋</button>
          </section>)}

          <Wardrobe g={g} lookId={look.id} busy={busy} save={write}/>
          <div className="growth-section"><h3>获得记录</h3><span>可同时戴一枚徽章和一顶学士帽</span></div>
          {!g.awards.length&&<small>还没有获得徽章。到「成就」查看本书进度。</small>}
          {g.awards.map(a=><div className="growth-award" key={a.key}>
            <Keepsake kind={a.kind} fabric={outfit.fabric}/><div><strong>{a.kind}</strong> · {companionFor(a.lookId).name} · {a.day}<small>{a.basis}</small>
              {a.evidence&&(()=>{const l=g.lessons.find(l=>a.evidence?.includes(l.id));const c=cards.find(c=>c.id===l?.cardId);
                return c?<button className="growth-link" disabled={busy} onClick={()=>practice(c)}>{c.question.slice(0,35)} · 再练</button>:<small>原练习已移除</small>})()}</div>
            <button disabled={busy} aria-pressed={a.key===worn.cap||a.key===worn.badge} onClick={()=>void write(old=>toggleWear(old,a.key))}>{a.key===worn.cap||a.key===worn.badge?"取下":"佩戴"}</button>
          </div>)}

        </>:<>
          <div className="growth-section"><h3>日常成就</h3><span>按本书的学习记录计算</span></div>
          <div className="profile-progress">{goals.map(({kind,hint,value,max,unit})=>{
            const got=badges.find(a=>a.kind===kind);
            return <div key={kind}><strong>{kind}</strong><span>{got?<><Check/>已达成</>:
              kind==="专题小教员"?(value?value+" 张待授勋":"待练习"):max?value+" / "+max+" "+unit:"待添加任务"}</span>
              <small>{hint}</small>
              <progress aria-label={kind} value={got?max||1:value} max={max||1}/></div>
          })}</div>
          <div className="growth-section"><h3>阶段目标</h3></div>
          <small>普通阶段完成后记为成就。只有重大阶段和最终阶段由本人确认完成后，才会颁发学士帽。</small>
          <div className="growth-goal">
            <select aria-label="阶段类型" value={kind} disabled={busy} onChange={e=>setKind(e.target.value as StageKind)}>
              {stageKinds.map(k=><option key={k}>{k}</option>)}</select>
            <input aria-label="阶段目标" placeholder="写下本阶段想完成的事" maxLength={80} value={goal} disabled={busy}
              onChange={e=>{editGoal(e.target.value);if(done&&goal===g.goal&&kind===g.stageKind)setKind("普通阶段")}}/>
            {changed?<><button disabled={busy} onClick={()=>{editGoal(g.goal??"");setKind(g.stageKind??"普通阶段")}}>取消</button>
              <button className="primary" disabled={busy||(!goal.trim()&&!g.goal)} onClick={async()=>{
                const text=goal.trim();
                if(await write(old=>({...old,goal:text,stageKind:text?kind:undefined}))){editGoal(text);if(!text)setKind("普通阶段")}
              }}>{goal.trim()?"保存目标":"清空目标"}</button></>:
              <button className="primary" disabled={busy||!g.goal?.trim()||done} onClick={finish}>
                {done?<><Check/>已完成</>:major?<><GraduationCap/>颁发学士帽</>:<><Flag/>完成阶段</>}</button>}
          </div>
          {changed&&<small>切换计划书或查看徽章前，请先保存或取消修改。</small>}
          {!!stages&&<div className="growth-section"><h3>阶段记录</h3></div>}
          {[...g.awards.filter(a=>a.kind==="学士帽").map(a=>({text:a.basis,day:a.day,cap:true})),
            ...(g.completedStages??[]).map(s=>({text:s.goal,day:s.day,cap:false}))]
            .sort((a,b)=>b.day.localeCompare(a.day)).map(s=>
              <div className="growth-award" key={String(s.cap)+s.text+s.day}>{s.cap?<Keepsake kind="学士帽" fabric={outfit.fabric}/>:<Flag/>}
                <div><strong>{s.text}</strong><small>{s.day} · {s.cap?"已颁发学士帽":"普通阶段"}</small></div></div>)}
        </>}
      </div>
    </div>
  </div>;
}
