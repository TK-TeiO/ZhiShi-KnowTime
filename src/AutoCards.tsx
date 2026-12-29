import {useEffect,useMemo,useRef,useState} from "react";
import {ArrowRight,BookOpen,Check,ChevronRight,PenLine,RotateCcw,Sparkles,X} from "lucide-react";
import {askNote} from "./CollectionFiling";
import {NoteServicePicker,useNoteService,destination} from "./NoteServicePicker";
import {uid,type Entry} from "./model";
import {scanNote,scanPrompt,batchesFor,completedNotes,parseBatch,joined,
  type BatchResult,type ScanMark,type ScanNote} from "./cardScan";
import {appendCards,newQuestions,sourceTitle,reviseSuggestion,cardIssue,type Card,type DraftCard} from "./recall";
import {sourceInfo} from "./recallAI";
import {CardFields,CardSource} from "./RecallFields";
import {RecallExamples} from "./CardExamplesView";
import {ask} from "./PromptHost";
import {inSection} from "./noteTree";
import "./cardScan.css";

type Props={
  notes:Entry[];cards:Card[];marks?:ScanMark[];day:string;noteId:string;token:string;
  pending:(v:boolean)=>void;busy:boolean;
  accept:(next:Card[],message:string,marks?:ScanMark[])=>Promise<boolean>;
};
const empty:ScanMark[]=[];
type Job={stop:boolean;active?:AbortController};
const cancel=(job:Job)=>{job.stop=true;job.active?.abort()};

export function AutoCards({notes,cards,marks=empty,day,noteId,token,pending,busy,accept}:Props){
  const route=useNoteService(undefined,"cards");
  const [demo,sample]=useState(false);
  const [library,setLibrary]=useState<ScanNote[]>();
  const [scope,choose]=useState(marks.length?"changed":"all");
  const [excluded,exclude]=useState<Set<string>>(new Set());
  const [limit,more]=useState(40);
  const [working,run]=useState(false);
  const [log,record]=useState<Map<number,BatchResult>>();
  const [status,say]=useState("");
  const [error,warn]=useState("");
  const [edit,open]=useState(-1);
  const [drafts,show]=useState<DraftCard[]>([]);
  const [omit,hide]=useState<Set<number>>(new Set());
  const [display,reveal]=useState(24);
  const flight=useRef<Job|undefined>(undefined);
  useEffect(()=>{
    let alive=true,timer:number;
    const valid:ScanNote[]=[];
    let at=0;
    function step(){
      const start=performance.now();
      while(at<notes.length){
        const item=scanNote(notes[at++]);
        if(item)valid.push(item);
        if(performance.now()-start>18)break;
      }
      if(!alive)return;
      if(at<notes.length)timer=window.setTimeout(step,0);
      else setLibrary(valid);
    }
    timer=window.setTimeout(step,0);
    return ()=>{alive=false;clearTimeout(timer);if(flight.current)cancel(flight.current)};
  },[notes]);
  useEffect(()=>{
    pending(working||!!log);
    return ()=>pending(false);
  },[working,!!log,pending]);

  const items=useMemo(()=>library??[],[library]);
  const current=items.find(n=>n.id===noteId);
  const prior=useMemo(()=>new Map(marks.map(m=>[m.id,m.version])),[marks]);
  const sections=useMemo(()=>[...new Set(items.map(n=>n.section))].sort((a,b)=>a.localeCompare(b,"zh-CN")),[items]);
  const scoped=useMemo(()=>items.filter(n=>scope==="all"||(
    scope==="changed"?prior.get(n.id)!==n.version:scope==="current"?n.id===noteId:inSection(n.section,scope.slice(2))
  )),[items,scope,prior,noteId]);
  const selected=useMemo(()=>scoped.filter(n=>!n.skip&&!excluded.has(n.id)),[scoped,excluded]);
  const batches=useMemo(()=>batchesFor(selected),[selected]);
  const eligible=scoped.filter(n=>!n.skip).length;
  const skipped=scoped.length-eligible;
  const textSize=selected.reduce((v,n)=>v+n.size,0);
  const complete=useMemo(()=>log?completedNotes(batches,log):[],[batches,log]);
  const raw=useMemo(()=>log?[...log.values()].flatMap(v=>v.cards):[],[log]);
  const duplicates=useMemo(()=>raw.length-newQuestions(cards,raw).length,[cards,raw]);
  const retained=drafts.filter((_,i)=>!omit.has(i));
  const totalWrong=drafts.filter(c=>c.kind==="错题").length;
  const retryable=!!log&&log.size<batches.length;
  const failed=selected.length-complete.length;
  const filtered=log?[...log.values()].reduce((s,r)=>s+r.omitted,0):0;

  async function generate(){
    if(flight.current||!batches.length||route.issue)return;
    const job:Job={stop:false},results=new Map(log);
    flight.current=job;run(true);warn("");say("");
    try{
      for(let i=0;i<batches.length;i++){
        if(results.has(i))continue;
        if(job.stop)break;
        say("正在处理第 "+(i+1)+" / "+batches.length+" 批");
        job.active=new AbortController();
        try{
          const prompt=scanPrompt(batches[i]);
          const response=await askNote(prompt,route.service,token,job.active);
          if(job.stop)break;
          const result=parseBatch(batches[i],response);
          results.set(i,result);
          record(new Map(results));
        }catch{
          if(!job.stop)warn("第 "+(i+1)+" 批没有得到可读取的结果。请检查服务配置或稍后重试。已完成的批次会保留。");
          break;
        }
      }
      if(job.stop)say("已停止，已发出的内容无法撤回。");
      else say("");
      const fresh=newQuestions(cards,[...results.values()].flatMap(r=>r.cards));
      show([...drafts,...fresh.slice(drafts.length)]);
      record(results.size?results:undefined);
    }finally{flight.current=undefined;run(false)}
  }
  async function restart(){
    if(drafts.length&&!await ask({title:"放弃本次制卡结果？",message:"回到扫描范围后，未保存的卡片和编辑将丢失。",action:"放弃并返回",danger:true}))return;
    record(undefined);show([]);open(-1);hide(new Set());reveal(24);warn("");say("");
  }
  async function save(){
    if(busy||retained.some(c=>cardIssue(c)))return;
    warn("");
    try{
      if(retained.some(c=>sourceInfo(notes,c.source).state||c.evidence&&sourceInfo(notes,c.evidence).state))
        throw Error("来源已改变，请返回重新扫描。");
      const {cards:next,fresh,skipped}=appendCards(cards,retained,day,uid);
      const message=(fresh.length?"已加入 "+fresh.length+" 张新卡，今天就能练习。":"已记录本次扫描。")+
        (skipped?"跳过 "+skipped+" 张重复卡。":"")+(failed?"未完成的笔记可再扫描。":"");
      if(!await accept(next,message,complete))throw Error("保存失败，结果还在这里，可以重试。");
    }catch(e){warn(e instanceof Error?e.message:"未保存，请重试。")}
  }
  const alert=error&&<p role="alert" className="mr-error">{error}</p>;
  if(demo)return <RecallExamples back={()=>sample(false)}/>;
  if(working)return <>
    <div className="mr-scroll ac-progress" role="status">
      <Sparkles/><h2>正在从笔记提取卡片</h2>
      <progress max={batches.length} value={log?.size??0}/>
      <p>{status} · 已找到 {raw.length} 张候选卡</p>
      <small>长笔记会自动分批。停止后仍能保留已完成的结果。</small>
    </div>
    <footer><small>{destination(route.service)} · 尚未写入学习库</small>
      <button onClick={()=>{if(flight.current)cancel(flight.current)}}><X/>停止扫描</button></footer>
  </>;
  if(log)return <>
    <div className="mr-scroll ac-output">
      <div className="ac-intro"><h2>{drafts.length?"提取到 "+drafts.length+" 张新卡":"没有新增卡片"}</h2>
        <p>{log.size} / {batches.length} 批已完成 · {drafts.length-totalWrong} 张知识点卡 · {totalWrong} 张错题卡</p>
        {!totalWrong&&drafts.length>0&&<p>没有找到可核对的新错题，只保留知识点。</p>}
        {!!duplicates&&<p>已跳过 {duplicates} 张重复问题，原卡和进度不变。</p>}
        {!!filtered&&<p>已过滤 {filtered} 条缺少原文依据、错题记录或格式不符的结果。</p>}
        {!!failed&&<p>{failed} 篇未完整处理，不会记为已扫描。</p>}
        {!drafts.length&&!duplicates&&!filtered&&<p>已处理的材料中没有提取到有依据的知识点或错题。</p>}
        {status&&<p>{status}</p>}{alert}
        {retryable&&<button onClick={()=>void generate()} disabled={busy}><RotateCcw/>继续未完成的批次</button>}
      </div>
      {!!drafts.length&&<div className="ac-keep">
        <b>准备加入复习</b>
        <button disabled={busy} onClick={()=>hide(omit.size?new Set():new Set(drafts.map((_,i)=>i)))}>{omit.size?"全部保留":"取消全选"}</button>
      </div>}
      {drafts.slice(0,display).map((c,i)=><article className="ac-result" key={i}>
        <div className="ac-meta">
          <label className="mr-check"><input type="checkbox" disabled={busy} checked={!omit.has(i)} aria-label={"保留第 "+(i+1)+" 张"}
            onChange={e=>{const next=new Set(omit);if(e.target.checked)next.delete(i);else next.add(i);hide(next)}}/>
            <strong data-kind={c.kind}>{c.kind}</strong></label>
          <small>{sourceTitle(notes,c)}</small>
          <button disabled={busy} onClick={()=>open(edit===i?-1:i)}><PenLine/>{edit===i?"收起":"编辑"}</button>
        </div>
        {edit===i?<CardFields value={c} change={v=>show(drafts.map((old,j)=>i===j?reviseSuggestion(old,v):old))}/>:
          <><h3>{c.question}</h3><div className="ac-answer">{c.answer}</div><p>{c.why}</p></>}
        {!!cardIssue(c)&&<p className="mr-error">{cardIssue(c)}</p>}
        <details><summary>核对原文</summary>
          {c.evidence&&<><b>错题记录</b><CardSource notes={notes} source={c.evidence}/><b>答案依据</b></>}
          <CardSource notes={notes} source={c.source}/>
        </details>
      </article>)}
      {drafts.length>display&&<button onClick={()=>reveal(display+24)}>查看更多卡片</button>}
    </div>
    <footer><button disabled={busy} onClick={()=>void restart()}>返回设置</button>
      <small>{drafts.length?"请核对答案。可一次保存全部，也可去掉不需要的卡。":"只记录已完成的笔记，下次可选择全部重扫。"}</small>
      <button className="primary" disabled={busy||(!retained.length&&(!!drafts.length||!complete.length))||retained.some(c=>cardIssue(c))}
        onClick={()=>void save()}><Check/>{drafts.length?"加入复习 · "+retained.length+" 张":"记为已扫描"}</button></footer>
  </>;
  return <>
    <div className="mr-scroll ac-home">
      <div className="ac-intro">
        <h2>把以前的笔记变成复习卡</h2>
        <p>AI 会通读笔记，提炼知识点。只有原文记录了做错的过程，才会另外生成错题卡。</p>
      </div>
      <div className="ac-setup">
        <label><span>扫描范围</span><select aria-label="扫描范围" value={scope} onChange={e=>{choose(e.target.value);more(40);warn("");say("")}}>
          <option value="all">全部普通笔记</option>
          <option value="changed">只看新增或修改过的笔记</option>
          {current&&<option value="current">当前笔记 · {current.title}</option>}
          {!!sections.length&&<optgroup label="按分区扫描">{sections.map(s=><option key={s} value={"s:"+s}>{s||"未分类"}</option>)}</optgroup>}
        </select></label>
        <NoteServicePicker route={route} label="本次模型"/>
      </div>
      <div className="ac-summary">
        <h3>{!library?"正在本机检查笔记…":!items.length?"还没有普通笔记":!scoped.length?"没有新增或修改的笔记":
          "将扫描 "+selected.length+" 篇笔记"}</h3>
        <p>{selected.length?"约 "+textSize.toLocaleString("zh-CN")+" 字符，分 "+batches.length+" 次请求。自动合并标题、正文和问答，无需逐段勾选。":
          !items.length?"可以先看下面的制卡示例。":!scoped.length?"可以直接复习已保存的卡片，或切换到全部普通笔记。":"请检查范围或排除设置。"}</p>
        {!!skipped&&<p>已跳过 {skipped} 篇正文不足或疑似含敏感信息的笔记。</p>}
        {!!scoped.length&&<details>
          <summary>查看将发送的笔记，或排除部分笔记</summary>
          {scoped.slice(0,limit).map(n=><div className="ac-row" key={n.id}>
            <label className="mr-check"><input type="checkbox" disabled={!!n.skip} checked={!n.skip&&!excluded.has(n.id)}
              onChange={e=>{const next=new Set(excluded);if(e.target.checked)next.delete(n.id);else next.add(n.id);exclude(next)}}/>
              <span>{n.title}</span></label>
            {n.skip?<small>{n.skip}</small>:<details><summary>{n.size.toLocaleString("zh-CN")} 字符</summary><p>{joined(n.parts)}</p></details>}
          </div>)}
          {scoped.length>limit&&<button onClick={()=>more(limit+40)}>显示更多笔记</button>}
        </details>}
      </div>
      {status&&<p>{status}</p>}{alert}
      <p className="ac-disclose">仅发送标题和正文，可能消耗额度。摘录笔记、图片和聊天记录不会发送。请先排除含隐私的笔记。</p>
      <button className="ac-demo" aria-label="看制卡示例" onClick={()=>sample(true)}><BookOpen/><span><b>看制卡示例</b>
        <small>分页寻址有错题，摄影笔记只有知识点。点开对照原文和卡片。</small></span><ChevronRight/></button>
    </div>
    <footer><small>将发送给 {destination(route.service)||"所选服务"}。生成后先预览，确认再加入复习。</small>
      <button className="primary" disabled={!library||!batches.length||!!route.issue} onClick={()=>void generate()}>
        <Sparkles/>开始自动制卡<ArrowRight/></button></footer>
  </>;
}
