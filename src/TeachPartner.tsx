import { Dictation } from "./Dictation";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ArrowRight,BookOpen,Check,Send,Square} from "lucide-react";
import {companionFor,Portrait} from "./Companions";
import {askNote} from "./CollectionFiling";
import {destination,NoteServicePicker,useNoteService} from "./NoteServicePicker";
import {checkSecrets} from "./quickIntake";
import {date,uid,type Data} from "./model";
import {addLesson,cardRevision,growthOf,lookOf,progress,type BookGrowth,type Lesson} from "./growth";
import {checkVariation,demonstrate,evaluate,material,parseResponse,promptFor,serviceProblem,type Mode,type Response,type Turn} from "./teaching";
import type {Card} from "./recall";
import {imeKey} from "./noteKeys";
import {lessonKey,practicePassage,practicePassages} from "./growth";
import {practiceCard,variantKey} from "./teaching";
import {pageName,type Locator} from "./knowledgeBase";

type Props={
  note?:{id:string;ref?:Locator};variation:boolean;
  d:Data;bookId:string;initial?:Card;chooseBook:(id:string)=>void;fromCard:boolean;
  sample:boolean;seen:boolean;token:string;busy:boolean;dirty:(on:boolean)=>void;
  save:(apply:(g:BookGrowth)=>BookGrowth)=>Promise<boolean>;review:(c:Card)=>void;finish:()=>void;
};
type Source=Lesson["source"];
type Round={
  id:string;card:Card;lookId:string;task:string;source:Source;opening:string;
  history:Turn[];hinted:boolean;last?:Response;
};
function recommend(d:Data,bookId:string){
  const cards=d.reviewCards??[];
  const relevant=new Set(growthOf(d,bookId).lessons.map(l=>l.cardId));
  return cards.find(c=>relevant.has(c.id)&&c.due<=date())??cards.find(c=>relevant.has(c.id))??
    cards.find(c=>c.due<=date())??cards[0];
}
export function TeachPartner(props:Props){
  const [ref,choose]=useState(props.note?.ref);
  if(!props.note)return <Session {...props}/>;
  const rows=practicePassages(props.d,props.note.id);
  if(!rows.length)return <p className="growth-warning">本篇没有可选文字。仅限本机的笔记、网页摘录和图片不能用于讲题。</p>;
  const p=ref&&practicePassage(props.d,ref);
  if(ref&&!p)return <p className="growth-warning">原段已变更，请返回重新选择。</p>;
  if(!p)return <div className="growth-body teach-preview">
    <h3>{rows[0].title}</h3>
    <label>选择一段文字<select aria-label="选择一段文字" value="" onChange={e=>{if(e.target.value)choose(rows[Number(e.target.value)].ref)}}>
      <option value="">请选择要讲的段落</option>
      {rows.map((row,i)=><option key={i} value={i}>{pageName(row.ref.page)} · {row.part} · {row.text.slice(0,55)}</option>)}
    </select></label>
    <small>先预览所选文字，开始检测前不会发送。本次练习不生成复习卡。</small>
  </div>;
  return <Session {...props} initial={practiceCard(p)} reselect={()=>choose(undefined)}/>;
}
function Session(props:Props&{reselect?:()=>void}){
  const {d,bookId,sample,initial,fromCard,busy,dirty}=props;
  const passage=props.note?initial?.source.ref:undefined;
  const cards=d.reviewCards??[];
  const [cardId,select]=useState((initial??recommend(d,bookId))?.id);
  const c=passage?initial:cards.find(c=>c.id===cardId);
  const g=growthOf(d,bookId);
  const revision=passage?.version??(c?cardRevision(c):"");
  const key=lessonKey({cardId:cardId??"",revision,passage});
  const previous=g.lessons.filter(l=>lessonKey(l)===key);
  const [task,attach]=useState(previous[0]?.task??d.task);
  const [shareReview,share]=useState(false);
  const tasks=progress(d,bookId).tasks;
  const [source,setSource]=useState<Source>(sample?"本机演算":"AI 陪练");
  const route=useNoteService(undefined,"assessment");
  const [round,play]=useState<Round>();
  const [mode,practice]=useState<Mode>(props.variation?"做变式":"讲原理");
  const [retry,mark]=useState(false);
  const [msg,tell]=useState("");
  const [waiting,wait]=useState(false);
  const [text,type]=useState("");
  const [ownVariant,vary]=useState("");
  const [confirmed,confirm]=useState(false);
  const [summary,summarize]=useState("");
  const [hinted,showHint]=useState(props.seen);
  const [fifo,setFifo]=useState(false);
  const [lru,setLru]=useState(false);
  const [ending,end]=useState(false);
  const [example,expose]=useState(false);
  const request=useRef<AbortController|undefined>(undefined);
  const feed=useRef<HTMLDivElement>(null);
  const field=useRef<HTMLTextAreaElement>(null);
  const variant=mode==="做变式";
  const look=companionFor(round?.lookId??lookOf(d,bookId));
  const ai=source==="AI 陪练";
  const self=source==="自己核对";
  const attempts=round?.history.filter(t=>t.role==="我").length??0;
  const ruleInput=sample&&!variant;
  useEffect(()=>()=>{request.current?.abort();request.current=undefined},[]);
  useLayoutEffect(()=>{
    if(feed.current)feed.current.scrollTop=feed.current.scrollHeight;
    if(round&&!waiting&&!ending)field.current?.focus();
  },[round,waiting,ending]);
  if(!c||round&&cardRevision(c)!==cardRevision(round.card))return <p className="growth-warning">原卡已变更，请返回重新选择。</p>;
  const card=c;
  const stop=()=>{
    request.current?.abort();request.current=undefined;wait(false);
    tell("这次请求已停止。已经发出的文字无法撤回。");
    if(!round)dirty(false);
  };
  async function sendAI(history:Turn[]){
    if(request.current)return;
    const prompt=promptFor(card,mode,history,shareReview);
    try{checkSecrets(prompt)}catch{tell("所选文字可能含有密钥或密码，请移除后再试，或选择自己核对。");return}
    const ctrl=new AbortController();
    request.current=ctrl;wait(true);dirty(true);tell("");
    let issue="";
    try{
      const raw=await askNote(prompt,route.service,props.token,ctrl);
      if(request.current!==ctrl||ctrl.signal.aborted)return;
      issue="模型回复可能带有敏感内容，未展示。";
      checkSecrets(raw);
      issue="模型回复缺少提问或核对字段，不能计入检测。";
      return parseResponse(raw);
    }catch(error){
      if(request.current===ctrl){
        tell((ctrl.signal.aborted?"等待超时。":issue||serviceProblem(error))+(round?"仍可重试或返回。":"可以重试或选择自己核对。"));
        if(!round)dirty(false);
      }
    }finally{if(request.current===ctrl){request.current=undefined;wait(false)}}
  }
  async function start(){
    if(waiting||round)return;
    const first=ai?await sendAI([]):undefined;
    if(ai&&!first)return;
    const opening=first?.reply??(sample?(variant?"3 个页框，依次访问 1、2、3、1、2、4。最后 FIFO 和 LRU 分别淘汰哪一页？按顺序输入两个页号，用逗号分隔。":
      "我又把 FIFO 和 LRU 弄混了。访问已在内存的页时，两条队列都要挪吗？教我怎么排，我来算一次。"):
      variant?ownVariant.trim():"先用自己的话讲清条件、步骤和原因，提交后再和原材料对照。");
    const taskId=tasks.some(t=>t.id===task)?task:bookId;
    play({id:uid(),lookId:look.id,task:taskId,card,source,opening,
      history:[{role:"伙伴",text:opening}],hinted:!!first?.hint||hinted});
    dirty(true);tell("");
  }
  async function send(){
    if(!round||waiting||ending||request.current||attempts>=8)return;
    const word=ruleInput?"命中时，FIFO "+(fifo?"移到队尾":"顺序不变")+"，LRU "+(lru?"移到队尾":"顺序不变")+"。":text.trim();
    if(!word)return;
    const history:Turn[]=[...round.history,{role:"我",text:word}];
    const reply=ai?await sendAI(history):sample?(variant?checkVariation(word):demonstrate(fifo,lru)):undefined;
    if(ai&&!reply)return;
    if(reply)history.push({role:"伙伴",text:reply.reply});
    play({...round,history,last:reply,hinted:round.hinted||!!reply?.hint});
    type("");tell("");confirm(false);
    summarize(passage?"":reply?.reason?.slice(0,300)??"");
    if(self||variant)end(true);
  }
  const outcome=evaluate({mode,source:round?.source??source,answerCount:attempts,hinted:hinted||!!round?.hinted,confirmed,
    result:round?.last?.result,reason:round?.last?.reason??"",question:card.question,variant:round?.opening??"",previous});
  async function save(review:boolean){
    if(!round||busy||!attempts||!summary.trim())return;
    const l:Lesson={id:round.id,cardId:card.id,revision,task:round.task,day:date(),lookId:round.lookId,
      source:round.source,outcome,summary:summary.trim(),...(retry&&{retry}),...(passage&&{passage}),
      ...(variant&&(passage?{variantKey:variantKey(round.opening)}:{variant:round.opening}))};
    if(await props.save(old=>addLesson(old,l,card))){
      dirty(false);
      if(review&&!passage)props.review(card);
      else props.finish();
    }
  }
  const openingForm=<div className="growth-body teach-preview">
    <div className="growth-intro"><div className="growth-face"><Portrait look={look}/></div>
      <div><h3>今天，你来当老师</h3><small>先选一道题。点下「开始检测」后，这一轮才会开始。</small></div></div>
    <div className="teach-pair">
      <label>记在哪本计划书<select value={bookId} disabled={waiting||sample}
        onChange={e=>{props.chooseBook(e.target.value);attach(e.target.value)}}>
        {d.items.filter(i=>!i.parent).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label>关联任务<select disabled={waiting} value={tasks.some(t=>t.id===task)?task:bookId} onChange={e=>attach(e.target.value)}>
        <option value={bookId}>仅关联本书</option>
        {tasks.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    </div>
    {!fromCard&&!passage&&<label>选择已有复习卡<select value={cardId} disabled={waiting} onChange={e=>{
      select(e.target.value);share(false);attach(g.lessons.find(l=>l.cardId===e.target.value)?.task??bookId);
      showHint(false);expose(false);vary("");tell("");
    }}>{cards.map(c=><option key={c.id} value={c.id}>{c.kind} · {c.question.slice(0,85)}</option>)}</select></label>}
    {passage?<section className="teach-card">
      <small>笔记临时练习 · 不生成卡片，不参与卡片授勋</small>
      <details open><summary>所选纯文字 · 可收起</summary><p>{card.question}</p></details>
      <button className="growth-link" disabled={waiting} onClick={props.reselect}>重选段落</button>
    </section>:<section className="teach-card"><small>{card.kind} · {card.attempts?"上次自评「"+card.grade+"」 · 累计 "+card.attempts+" 次":"还没有自评"}</small>
      <p>{card.question}</p>
      <button disabled={waiting} className="growth-link" onClick={()=>{expose(!example);showHint(true)}}><BookOpen/>{example?"收起参考答案":"查看参考答案 · 会标记已看提示"}</button>
      {example&&<p>{card.answer} {card.why}</p>}
    </section>}
    {previous.length>0&&<details className="growth-record"><summary>上次讲题 · {previous[0].day} · {previous[0].outcome}</summary>
      <p>{previous[0].summary}</p></details>}
    <div className="teach-pair">
      <label>怎么练<select disabled={waiting} value={mode} onChange={e=>practice(e.target.value as Mode)}>
        <option>讲原理</option><option>做变式</option></select></label>
      <label>由谁核对<select disabled={waiting||sample} value={source} onChange={e=>{setSource(e.target.value as Source);tell("")}}>
        {sample?<option>本机演算</option>:<><option>AI 陪练</option><option>自己核对</option></>}</select></label>
    </div>
    {self&&variant&&<label>另一道同专题的新题<textarea disabled={waiting} maxLength={600} placeholder="输入一道之前没做过的题，只填题目" value={ownVariant} onChange={e=>vary(e.target.value)}/></label>}
    {ai?<><NoteServicePicker route={route} label="本次问答服务" disabled={waiting}/>
      {passage?<small>仅发送上方选段和本轮对话。不附标题、图片、其他段落、历史或自评。每次追问可能消耗额度。</small>:<>
      <small>本次仅发送这张卡的文字和本轮对话。计划、原笔记、原图和历史对话不发送。每次追问可能消耗额度。</small>
      {card.attempts>0&&<label className="teach-check"><input type="checkbox" disabled={waiting} checked={shareReview} onChange={e=>share(e.target.checked)}/>
        另附本卡复习情况 · 自评 {card.attempts} 次，最近「{card.grade}」</label>}
      <details onToggle={e=>{if(e.currentTarget.open)showHint(true)}}><summary>核对发送材料 · 含提示</summary>
        {Object.entries(material(card)).map(([k,v])=><p key={k}>{k} · {v||"无"}</p>)}</details></>}</>:
      <small>{sample?"示例用本机队列算法演算，不调用模型。":"全程离线，提交后自行核对。不会自动判断对错。"}</small>}
    {hinted&&<small>本轮已看提示，可保留小结。</small>}
  </div>;
  const busyBar=<div role="status">正在等{look.name}回复… <button onClick={stop}><Square/>停止</button></div>;
  if(!round)return <>{openingForm}<div className="teach-footer">
    {msg&&<small role="alert">{msg}</small>}
    {waiting?busyBar:<div className="teach-start">
      <small>{ai?(destination(route.service)||"请先配置问答服务")+(passage?" · 仅发选段和本轮文字":" · 将发出本卡题面、答案、解释和本轮文字"+(shareReview?"及自评":"")):"离线练习 · 不发送任何材料"}</small>
      <button className="primary" disabled={!!(ai&&route.issue)||self&&variant&&!ownVariant.trim()} onClick={()=>void start()}>开始检测<ArrowRight/></button></div>}
  </div></>;
  return <>
    <div className="teach-head"><span className="growth-face"><Portrait look={look} pose={waiting?"think":"study"}/></span>
      <div><small>{look.name} · {mode} · {source}</small><p>{passage&&variant?"笔记变式 · 先独立作答，再对照原段":card.question}</p></div></div>
    <div className="teach-feed" ref={feed} aria-live="polite">
      {round.history.map((t,i)=><div className="teach-turn" data-me={t.role==="我"} key={i}>
        <strong>{t.role==="我"?"我":look.name}</strong><p>{t.text}</p></div>)}
      {ending&&<section className="teach-end">
        <h3>这一轮，学会了什么？</h3>
        {self&&<p>{passage?"选段参考 · "+card.question:"原卡参考 · "+card.answer+" "+card.why}</p>}
        <label>只保存下方小结{variant&&!passage?"和变式题面":""}，不保留整段对话
          <textarea maxLength={300} value={summary} onChange={e=>summarize(e.target.value)} placeholder="讲清了哪一步？下次还想试什么？"/></label>
        <label className="teach-check"><input type="checkbox" checked={hinted||round.hinted} disabled={round.hinted||props.seen} onChange={e=>showHint(e.target.checked)}/>借助了提示或答案</label>
        <label className="teach-check"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>
          {variant?"已核对，确实首次独立做对这道新题":"已核对，确实讲清了关键区别"}</label>
        <strong>将记为「{outcome}」</strong>
        <label className="teach-check"><input type="checkbox" checked={retry} onChange={e=>mark(e.target.checked)}/>想再练 · 把这次困难记入本书薄弱点</label>
        {outcome==="待练习"&&<small>未确认、结果存疑或题目重复时，只记录练习。可改写小结，保留不同意见。</small>}
      </section>}
    </div>
    <div className="teach-footer">
      {msg&&<small role="alert">{msg}</small>}
      {waiting?busyBar:ending?<div className="teach-actions">
        {!variant&&!self&&attempts<8&&<button disabled={busy} onClick={()=>end(false)}>继续讲</button>}
        <button disabled={busy||!summary.trim()} className="primary" onClick={()=>void save(false)}><Check/>只留小结</button>
        {!sample&&!passage&&<button disabled={busy||!summary.trim()} onClick={()=>void save(true)}>存小结并回原卡自评</button>}
      </div>:<>
        {ruleInput?<div className="teach-pair">
          <label>FIFO 命中后<select value={Number(fifo)} onChange={e=>setFifo(e.target.value==="1")}><option value="0">顺序不变</option><option value="1">移到队尾</option></select></label>
          <label>LRU 命中后<select value={Number(lru)} onChange={e=>setLru(e.target.value==="1")}><option value="0">顺序不变</option><option value="1">移到队尾</option></select></label>
        </div>:<textarea maxLength={1200} ref={field} value={text} onChange={e=>type(e.target.value)} onKeyDown={e=>{
          if(e.key==="Enter"&&e.ctrlKey&&!e.repeat&&!imeKey(e.nativeEvent)){e.preventDefault();void send()}
        }} placeholder="打字或点麦克风，检查后按 Ctrl + Enter 发送"/>}
        <div className="teach-actions">
          {!ruleInput&&<Dictation target={field} change={type} disabled={busy}/>}
          {!!attempts&&<button onClick={()=>end(true)}>结束并看小结</button>}
          {!ruleInput&&!passage&&<button disabled={hinted} onClick={()=>showHint(true)}>看提示</button>}
          {attempts<8&&<button className="primary" disabled={!ruleInput&&!text.trim()} onClick={()=>void send()}><Send/>{ruleInput?"按我的规则演算":self?"提交并核对":"发送"}</button>}
        </div>
        {hinted&&!ruleInput&&!passage&&<small>原卡提示 · {card.answer}</small>}
      </>}
    </div>
  </>;
}
