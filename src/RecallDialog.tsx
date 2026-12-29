
import {useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent} from "react";
import {ArrowLeft,BookOpen,Check,FileText,Layers3,MessageSquare,PenLine,RotateCcw,Sparkles,Trash2,Undo2,X} from "lucide-react";
import type {Entry} from "./model";
import {ask} from "./PromptHost";
import {RecallCreate} from "./RecallCreate";
import {AutoCards} from "./AutoCards";
import {RecallExamples} from "./CardExamplesView";
import type {ScanMark} from "./cardScan";
import {CardFields,CardFilter,CardSource} from "./RecallFields";
import type {Mode} from "./recallAI";
import {advance,again,cardIssue,editCard,gradeCard,grades,isDue,reviewList,sessionFor,
  sourceTitle,undoGrade,type Card,type Content,type Filter,type Grade,type Session} from "./recall";
import "./recall.css";
import {imeKey} from "./noteKeys";

type Props={
  create:boolean;noteId:string;cards:Card[];day:string;notes:Entry[];token:string;
  marks?:ScanMark[];sample?:boolean;
  review?:Card;teach:(card:Card,seen:boolean,review:()=>void)=>void;
  write:(before:Card[],next:Card[],marks?:ScanMark[])=>Promise<boolean>;saveNote:(n:Entry)=>Promise<boolean>;
  close:()=>void;
};
const tabs=[["auto","自动制卡",Sparkles],["review","复习卡片",Layers3],["tools","更多工具",FileText]] as const;
const tools=[
  ["cards","选段或手工制卡","只处理指定文字、附一张原题图，或自己填写问题和答案。",PenLine],
  ["outline","整理成提纲","从所选内容提炼要点，另存成一篇新笔记。",FileText],
  ["ask","从笔记找答案","提出一个问题，让 AI 用所选材料回答并标出出处。",MessageSquare],
] as const;
export function RecallDialog(props:Props){
  const {noteId,day,cards,notes,close,write}=props;
  const ref=useRef<HTMLDialogElement>(null);
  const [mode,move]=useState<Mode|"auto"|"review"|"tools"|"examples">(props.sample?"examples":props.create?"auto":"review");
  const [dirty,pending]=useState(false);
  const [busy,wait]=useState(false);
  const [error,warn]=useState("");
  const [message,say]=useState("");
  const [filter,filterBy]=useState<Filter>("全部");
  const [due,limit]=useState(cards.some(c=>isDue(c,day)));
  const [current,mine]=useState(false);
  const [run,start]=useState<Session|undefined>(()=>props.review?sessionFor([props.review]):undefined);
  const [back,flip]=useState(!!props.review);
  const [edit,change]=useState<{card:Card;fields:Content}>();
  const card=run&&cards.find(c=>run.queue[0]===c.id);
  const all=useMemo(()=>reviewList(cards,day,false,filter,current?noteId:""),[cards,day,filter,current,noteId]);
  const today=all.filter(c=>isDue(c,day));
  const rows=due?today:all;
  const [plain,hide]=useState(false);
  const [photo,showPhoto]=useState(false);
  const page=back&&card&&card.source.ref.page>=0?notes.find(n=>n.id===card.source.ref.noteId)?.document?.pages[card.source.ref.page]:undefined;
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  useLayoutEffect(()=>{
    if(ref.current)for(const area of ref.current.querySelectorAll(".mr-scroll"))area.scrollTop=0;
    // A removed start/grade button otherwise leaves keyboard focus on the document.
    if(card&&!edit)ref.current?.focus({preventScroll:true});
  },[card?.id,!!edit,mode,back]);
  function reset(){
    warn("");say("");change(undefined);start(undefined);flip(false);showPhoto(false);hide(false);
  }
  async function leave(next?:typeof mode){
    if(busy||next===mode)return;
    if((dirty||edit)&&!await ask({title:"放弃未保存的内容？",message:"未保存的卡片和整理结果将丢失。已经保存的自评和卡片不会改变。",action:"放弃并离开",danger:true}))return;
    if(!next){close();return}
    reset();pending(false);move(next);
  }
  async function persist(next:Card[],after:()=>void,marks?:ScanMark[]){
    if(busy)return false;
    warn("");wait(true);
    try{
      if((next!==cards||marks)&&!await write(cards,next,marks))throw Error();
      after();return true;
    }catch{warn("未能写入卡片，请检查本机保存状态后重试。");return false}
    finally{wait(false)}
  }
  async function accept(next:Card[],message:string,marks?:ScanMark[]){
    return persist(next,()=>{
      reset();say(message);limit(true);mine(false);filterBy("全部");move("review");pending(false);
    },marks);
  }
  function present(next:Session){
    warn("");say("");start(next);change(undefined);flip(false);showPhoto(false);
  }
  function score(grade?:Grade){
    if(!card||!run||busy||edit||grade&&!back)return;
    const result=advance(run,cards,day,grade);
    void persist(result.cards,()=>present(result.session));
  }
  function undo(){
    if(!run||busy||edit)return;
    const result=undoGrade(run,cards);
    if(result)void persist(result.cards,()=>present(result.session));
  }
  async function remove(c:Card){
    if(busy||!await ask({title:"移除这张卡片？",message:"会删除本机卡片、复习进度及关联讲题小结。原笔记和已获徽章保留。此操作不能撤销。",action:"移除卡片",danger:true}))return;
    void persist(cards.filter(item=>item!==c),()=>{
      if(run)present({...run,queue:run.queue.filter(id=>id!==c.id)});
      else say("已移除卡片，原笔记不变。");
    });
  }
  function update(){
    if(!edit||cardIssue(edit.fields))return;
    const updated={...editCard(edit.card,edit.fields),edited:true};
    void persist(cards.map(c=>c===edit.card?updated:c),()=>{change(undefined);flip(false);showPhoto(false)});
  }
  function keyboard(e:KeyboardEvent){
    if(imeKey(e.nativeEvent)||busy||e.repeat||!card||edit||document.querySelector(".zs-prompt[open],.zb-source[open]"))return;
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key===" "&&!back){e.preventDefault();flip(true)}
    if(back&&/^[123]$/.test(e.key)){e.preventDefault();score(grades[Number(e.key)-1])}
  }
  const undoButton=<button disabled={busy||!run?.past.length} onClick={undo}><Undo2/>撤回上一题</button>;
  const actions=(c:Card)=><>
    <button className="teach-trigger" disabled={busy} onClick={()=>props.teach(c,!!run&&back,()=>{
      if(!run)present(sessionFor([c]));
      flip(true);
    })}><MessageSquare/>讲给伙伴</button>
    <button disabled={busy} onClick={()=>{warn("");say("");change({card:c,fields:c})}} aria-label="编辑卡片" title="编辑卡片"><PenLine/></button>
    <button disabled={busy} onClick={()=>void remove(c)} aria-label="移除卡片" title="移除卡片"><Trash2/></button>
  </>;
  const retry=run&&again(run);
  return <dialog ref={ref} aria-label="记忆卡与笔记助手" className="mr-dialog"
    data-pending={dirty||!!edit||busy} onKeyDown={keyboard}
    onCancel={e=>{e.preventDefault();void leave()}}>
    <header>
      {run||edit?<button className="mr-return" disabled={busy}
        onClick={()=>{if(edit){change(undefined);warn("")}else reset()}}>
        <ArrowLeft/>{edit?"取消编辑":"返回卡片"}</button>:<nav>{tabs.map(([key,label,Icon])=>
        <button key={key} aria-pressed={mode===key||key==="tools"&&tools.some(([k])=>k===mode)} disabled={busy} onClick={()=>void leave(key)}>
          <Icon/>{label}</button>)}</nav>}
      <button title="关闭" disabled={busy} aria-label="关闭记忆卡" onClick={()=>void leave()}><X/></button>
    </header>
    {mode==="auto"?<AutoCards {...props} accept={accept} pending={pending} busy={busy}/>:
      mode==="examples"?<RecallExamples back={()=>move("auto")}/>:
      mode==="tools"?<div className="mr-scroll ac-tools">
        <h2>更多工具</h2><p>自动制卡会直接读整篇笔记。想指定个别段落，或者另存提纲时，再使用下面的工具。</p>
        {tools.map(([key,name,desc,Icon])=><button className="ac-demo" key={key} aria-label={name} onClick={()=>move(key)}>
          <Icon/><span><b>{name}</b><small>{desc}</small></span></button>)}
      </div>:
      mode!=="review"?<RecallCreate key={mode} {...props} mode={mode} accept={accept} pending={pending} locking={wait}/>:
      edit?<>
        <div className="mr-scroll mr-manual"><h3>编辑卡片</h3>
          <p>只更新这一张卡，原笔记和当前复习间隔保持不变。</p>
          <CardFields value={edit.fields} manual change={fields=>change({...edit,fields})}/>
          <CardSource source={edit.card.source} notes={notes}/>
          {cardIssue(edit.fields)&&<p className="mr-error">{cardIssue(edit.fields)}</p>}
        </div>
        <footer><small>{edit.card.attempts} 次自评 · 下次 {edit.card.due}</small>
          <button className="primary" disabled={busy||!!cardIssue(edit.fields)} onClick={update}><Check/>保存修改</button></footer>
      </>:run?card?<div className="mr-round">
        <div className="mr-progress"><strong>{card.kind}</strong><progress value={run.past.length} max={run.past.length+run.queue.length}/>
          <span>{run.past.length+1} / {run.past.length+run.queue.length}</span>{actions(card)}</div>
        <div className="mr-scroll mr-face" data-answer={back}>
          <div className="mr-question"><small>{back?"问题":"先回想，再翻面"}</small><h2>{card.question}</h2></div>
          {back&&<>
            <div className="mr-solution">
              <small>参考答案 · {card.origin==="原文自述"?"模型标为原文自述":card.origin}{card.edited?" · 已修改":""}</small>
              <h3>{card.answer}</h3>
              {card.why&&<p>{card.why}</p>}
            </div>
            <CardSource notes={notes} source={card.source}/>
            {card.evidence&&<details><summary>查看当时的错题记录</summary><CardSource notes={notes} source={card.evidence}/></details>}
            {page&&page.picture&&/^data:image\/(?:jpeg|webp|png);base64,/.test(page.picture)&&
              <div className="mr-local-photo"><button onClick={()=>showPhoto(!photo)}><BookOpen/>{photo?"收起原题图":"查看当前原题图"}</button>
                {photo&&<img alt="笔记中的原题图" src={page.picture}/>}</div>}
          </>}
        </div>
        <footer>{undoButton}
          <button onClick={()=>score()} disabled={busy}>跳过</button>
          {back?<div className="mr-grades">{grades.map((g,i)=>{
            const next=gradeCard(card,g,day);
            return <button key={g} aria-label={g} data-score={i} onClick={()=>score(g)} disabled={busy}>
              <b>{g} <kbd>{i+1}</kbd></b><small>{i<2?"本轮可再练":"下次 "+next.due.slice(5)}</small>
            </button>;
          })}</div>:<button className="primary" onClick={()=>flip(true)} disabled={busy}>查看答案 <kbd aria-hidden>空格</kbd></button>}
        </footer>
      </div>:<>
        <div className="mr-scroll mr-done"><Check/><h2>本轮完成</h2>
          <div>{grades.map(g=><span key={g}>{g} <b>{run.past.filter(p=>p.grade===g).length}</b></span>)}
            <span>跳过 <b>{run.past.filter(p=>!p.grade).length}</b></span></div>
          <p>已自评的卡片按新日期复习，跳过的卡片保留原日期。</p>
          {!!retry?.queue.length&&<button className="primary" disabled={busy} onClick={()=>present(retry)}><RotateCcw/>再练 {retry.queue.length} 张</button>}
        </div>
        <footer>{undoButton}<button disabled={busy} onClick={reset}>结束练习</button></footer>
      </>:<>
        <div className="mr-list-head">
          <div><h2>记忆卡</h2><small>仅本机 · {cards.length} 张</small></div>
          <button className="primary" disabled={!rows.length||busy} onClick={()=>present(sessionFor(rows))}>开始练习 · {rows.length}</button>
        </div>
        <div className="mr-controls">
          <div className="mr-filter">
            <button aria-pressed={due} onClick={()=>limit(true)}>到期 {today.length}</button>
            <button aria-pressed={!due} onClick={()=>limit(false)}>全部卡片</button>
          </div>
          <CardFilter value={filter} change={filterBy}/>
          {noteId&&<label className="mr-check"><input type="checkbox" checked={current} onChange={e=>mine(e.target.checked)}/>仅当前笔记</label>}
        </div>
        {message&&<p className="mr-msg" role="status">{message}</p>}
        <div className="mr-scroll mr-list">
          {rows.map(c=><div key={c.id} className="mr-row">
            <button className="mr-open" onClick={()=>present(sessionFor([c]))}>
              <small>{c.kind} · {sourceTitle(notes,c)}{c.edited?" · 已修改":""}</small><b>{c.question}</b>
            </button>
            <span data-due={isDue(c,day)}>{!c.attempts?"新卡":isDue(c,day)?"已到期":c.due}<small>{c.grade??"待练习"}</small></span>
            {actions(c)}
          </div>)}
          {!rows.length&&<div className="mr-empty"><Layers3/>
            <h3>{!cards.length?"还没有保存的卡片":due?"当前范围没有到期卡片":"没有符合条件的卡片"}</h3>
            <p>{cards.length?"可以切换范围，或提前练习全部卡片。":"从以前的笔记自动提取知识点和错题，保存后在这里翻面自测。"}</p>
            {!cards.length&&<button className="primary" onClick={()=>move("auto")}>去自动制卡</button>}
          </div>}
        </div>
        <footer><button onClick={()=>hide(!plain)}>复习规则</button>
          <small>{plain?"会了按 1、3、7、14、30、60 天递进。忘了重置，模糊回退一级，两者明天复习。同日再答对或提前答对不延后日期。":"卡片独立保存在当前学习库，不随笔记同步或 JSON 导出。"}</small></footer>
      </>}
    {error&&<p className="mr-error" role="alert">{error}</p>}
  </dialog>;
}
