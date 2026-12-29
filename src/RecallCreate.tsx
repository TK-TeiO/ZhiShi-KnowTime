
import {useEffect,useMemo,useRef,useState} from "react";
import {Dictation} from "./Dictation";
import {FilePlus2, PenLine, Send, X, Check, Image as Picture} from "lucide-react";
import {askNote} from "./CollectionFiling";
import {destination,NoteServicePicker,useNoteService} from "./NoteServicePicker";
import {matchesScope,maxSources,pageName} from "./knowledgeBase";
import {headingOnly} from "./cardScan";
import {readableNote} from "./noteTree";
import {uid,type Entry} from "./model";
import {CardFields,CardFilter,CardSource} from "./RecallFields";
import {appendCards,cardIssue,reviseSuggestion,type Card,type Content,type DraftCard,type Filter} from "./recall";
import {ask as confirm} from "./PromptHost";
import {findingNote,imageFor,instruction,labelOf,partId,partsFor,readSuggestions,sourceInfo,
  type Mode,type Part,type Request} from "./recallAI";

type Props={
  notes:Entry[];noteId:string;day:string;token:string;mode:Mode;cards:Card[];
  saveNote:(n:Entry)=>Promise<boolean>;accept:(cards:Card[],message:string)=>Promise<boolean>;
  pending:(dirty:boolean)=>void;locking:(busy:boolean)=>void;
};
const initial:Content={kind:"知识点",question:"",answer:"",why:""};
type Preview=ReturnType<typeof readSuggestions>;

export function RecallCreate({notes,noteId,day,token,mode,cards,accept,saveNote,pending,locking}:Props){
  const available=useMemo(()=>notes.filter(n=>matchesScope(n,{})),[notes]);
  const [id,pick]=useState(()=>available.some(n=>n.id===noteId)?noteId:noteId?"":available[0]?.id??"");
  const [term,search]=useState("");
  const [question,ask]=useState("");
  const field=useRef<HTMLTextAreaElement>(null);
  const [limit,more]=useState(32);
  const [checked,check]=useState<Set<string>>();
  const [photo,include]=useState("");
  const [filter,choose]=useState<Filter>("全部");
  const rows=useMemo(()=>partsFor(notes,id,term).filter(p=>!headingOnly(p.text)),[notes,id,term]);
  const parts=useMemo(()=>checked?rows.filter(p=>checked.has(partId(p))):rows.slice(0,maxSources),[rows,checked]);
  const images=mode==="cards"?parts.filter(p=>imageFor(notes,p)):[];
  const picture=parts.findIndex(p=>partId(p)===photo);
  const route=useNoteService(undefined,mode==="cards"?"cards":"notes",picture>=0);
  const [error,warn]=useState("");
  const [working,run]=useState(false);
  const active=useRef<AbortController|null>(null);
  const [output,show]=useState<Preview>();
  const [keep,select]=useState<Set<number>>(new Set());
  const [manual,write]=useState(false);
  const [hand,fill]=useState(initial);
  const [title,name]=useState("");
  const [saved,stored]=useState(false);
  const [saving,wait]=useState(false);
  const isCard=mode==="cards",qa=mode==="ask";
  const heading=qa?"笔记问答":"复习提纲";
  const [slot,point]=useState(0);
  const source=parts[slot]??parts[0];
  const alt=mode==="cards"?"生成卡片":qa?"回答问题":"整理提纲";
  const message=error&&<p className="mr-error" role="alert">{error}</p>;
  useEffect(()=>()=>{active.current?.abort();active.current=null},[]);
  useEffect(()=>{
    pending(working||!!output&&!saved||!!(manual&&(hand.question||hand.answer||hand.why)));
    return ()=>pending(false);
  },[working,output,saved,manual,hand]);
  function stop(){
    active.current?.abort();active.current=null;run(false);
  }
  async function reset(){
    const modified=manual&&(hand.question||hand.answer||hand.why)||output&&!saved&&
      (keep.size>0||output.cards.some(c=>c.edited)||output.findings.length>0);
    if(modified&&!await confirm({title:"重新选择材料？",message:"未保存的编辑和核对结果将丢失。",action:"重新选材",danger:true}))return;
    show(undefined);select(new Set());warn("");stored(false);write(false);fill(initial);point(0);
  }
  function changeScope(){
    check(new Set());include("");more(32);warn("");
  }
  function toggle(p:Part,on:boolean){
    const next=new Set(parts.map(partId));
    if(on)next.add(partId(p));else next.delete(partId(p));
    check(next);
    if(!next.has(photo))include("");
    warn("");
  }
  async function generate(){
    if(active.current||route.issue)return;
    const request:Request={mode,question,filter,parts,...(picture>=0?{picture}:{})};
    warn("");
    const job=new AbortController();
    active.current=job;run(true);
    try{
      const {prompt,image}=instruction(notes,request);
      let response:string;
      try{response=await askNote(prompt,route.service,token,job,image)}
      catch{throw Error("服务未响应或请求已中断，请检查配置与网络。未写入任何内容。")}
      if(job!==active.current)return;
      const next=readSuggestions(response,request);
      show(next);select(new Set());
      name((parts[0].title.slice(0,80)+" · "+heading).trim());
    }catch(e){if(job===active.current)warn(e instanceof Error?e.message:"未能生成，请重试。")}
    finally{if(job===active.current){active.current=null;run(false)}}
  }
  async function commit(drafts?:DraftCard[]){
    if(saving)return;
    wait(true);locking(true);warn("");
    try{
      if(drafts){
        if(drafts.some(d=>sourceInfo(notes,d.source).state))throw Error("材料已经变化，请重新核对。");
        const {fresh,cards:next,skipped}=appendCards(cards,drafts,day,uid);
        if(!fresh.length)throw Error("这些问题已经制过卡，保留原卡和复习进度。");
        const msg="已新增 "+fresh.length+" 张"+(skipped?"，跳过 "+skipped+" 张重复卡":"")+"。";
        if(!await accept(next,msg))throw Error("卡片未保存，请确认保存状态后重试。");
      }else if(output){
        const entry=findingNote(notes,output.findings.filter((_,i)=>keep.has(i)),title,day,uid());
        if(!await saveNote(entry))throw Error("未能保存新笔记，请核对本机保存状态。");
        stored(true);
      }
    }catch(e){warn(e instanceof Error?e.message:"保存失败，原稿保留。")}
    finally{wait(false);locking(false)}
  }
  if(manual&&source)return <>
    <div className="mr-scroll mr-manual">
      <h3>手工制卡</h3><p>只在本机填写。先核对来源，保存后可离线练习。</p>
      <label>对应材料<select value={slot} onChange={e=>point(Number(e.target.value))}>
        {parts.map((p,i)=><option key={partId(p)} value={i}>{i+1} · {labelOf(p)}</option>)}
      </select></label>
      <blockquote>{source.text}</blockquote>
      <CardFields value={hand} manual change={fill}/>
      {message}
    </div>
    <footer><button disabled={saving} onClick={reset}>返回选材</button>
      <button className="primary" disabled={saving||!!cardIssue(hand)} onClick={()=>void commit([{
        ...hand,origin:"手工",source:{ref:source.ref,start:source.offset,length:Math.min(source.text.length,180)}
      }])}>保存卡片</button></footer>
  </>;
  if(output){
    const items=isCard?output.cards:output.findings;
    const ready=keep.size>0&&!saving&&(isCard?output.cards.every((c,i)=>!keep.has(i)||!cardIssue(c)):
      !!title.trim()&&output.findings.every((f,i)=>!keep.has(i)||!!f.text.trim()));
    function verify(i:number,on:boolean){
      const next=new Set(keep);
      if(on)next.add(i);else next.delete(i);
      select(next);
    }
    return <>
      <div className="mr-scroll mr-preview">
        <h3>{isCard?"核对卡片":heading} · {items.length} 条</h3>
        <p>引文已匹配所选文字，结论仍需核对。只保存你勾选的内容。{output.omitted>0&&"已过滤 "+output.omitted+" 条缺少依据或格式有误的结果。"}</p>
        {!isCard&&<label>另存标题<input value={title} maxLength={120} disabled={saved} onChange={e=>name(e.target.value)}/></label>}
        {items.map((item,i)=><section key={i} className="mr-suggestion">
          <strong>{i+1}　{"kind" in item?item.kind+" · "+(item.origin==="原文自述"?"模型标为原文自述":item.origin):heading}</strong>
          {"kind" in item?<CardFields value={item} change={next=>{
            verify(i,false);
            show({...output,cards:output.cards.map((c,j)=>i===j?reviseSuggestion(c,next):c)});
          }}/>:<textarea aria-label={"要点 "+(i+1)} rows={3} maxLength={1400} value={item.text} disabled={saved}
            onChange={e=>{verify(i,false);show({...output,findings:output.findings.map((f,j)=>i===j?{...f,text:e.target.value}:f)})}}/>}
          <CardSource notes={notes} source={item.source}/>
          <label className="mr-check"><input type="checkbox" checked={keep.has(i)} disabled={saved}
            onChange={e=>verify(i,e.target.checked)}/>已核对第 {i+1} 条，加入保存</label>
          {"kind" in item&&cardIssue(item)&&<small>{cardIssue(item)}</small>}
        </section>)}
      </div>
      {message}
      <footer><button onClick={reset} disabled={saving}>重新选材</button>
        <small>{isCard?"仅新增不重复的问题，已有卡片保持不变。":saved?"已保存至「复习整理」。":"新笔记会按设置参与同步，原稿不变。"}</small>
        {isCard?<button className="primary" disabled={!ready} onClick={()=>void commit(output.cards.filter((_,i)=>keep.has(i)))}>
          <Check/>保存 {keep.size} 张卡片</button>:
          <button className="primary" disabled={saved||!ready} onClick={()=>void commit()}><FilePlus2/>{saved?"已保存":"另存为新笔记"}</button>}
      </footer>
    </>;
  }
  return <>
    <div className="mr-picker">
      <div className="mr-left">
        <select aria-label="材料范围" value={id} disabled={working} onChange={e=>{pick(e.target.value);search("");changeScope()}}>
          <option value="">跨笔记检索</option>
          {available.map(n=><option key={n.id} value={n.id}>{readableNote(n).document.title} · {n.document?.section||"未分类"}</option>)}
        </select>
        <input type="search" aria-label="检索笔记材料" value={term} placeholder={id?"在本篇查找材料":"输入关键词，在普通笔记中检索"}
          disabled={working} onChange={e=>{search(e.target.value);changeScope()}}/>
        <div className="mr-counter"><b>已选 {parts.length} / {maxSources} 段</b>
          <button disabled={working||!rows.length} onClick={()=>{include("");check(parts.length?new Set():undefined);warn("")}}>
            {parts.length?"清空选择":"选前 "+Math.min(rows.length,maxSources)+" 段"}</button></div>
        <div className="mr-scroll mr-materials">
          {rows.slice(0,limit).map((p,i)=>{
            const on=parts.includes(p);
            return <label key={partId(p)} className="mr-part" data-picked={on}>
              <input type="checkbox" checked={on} disabled={working||!on&&parts.length>=maxSources} onChange={e=>toggle(p,e.target.checked)}/>
              <span><small>{i+1} · {id?"":p.title+" · "}{pageName(p.ref.page)} · {p.part}{p.offset>0?" · 续":""}</small>
                <span>{p.text}</span></span>
            </label>;
          })}
          {limit<rows.length&&<button onClick={()=>more(limit+32)}>显示更多材料</button>}
          {!rows.length&&<p>{!available.length?"请先保存一篇有文字的普通笔记。":!id&&!term.trim()?"输入关键词，或选择一篇普通笔记。":"没有匹配的文字，请更换材料或关键词。"}</p>}
        </div>
      </div>
      <div className="mr-scroll mr-options">
        <h3>{isCard?"从笔记做记忆卡":qa?"只依据笔记回答":"把选中的材料整理成提纲"}</h3>
        {isCard&&<fieldset disabled={working}><CardFilter value={filter} change={choose}/></fieldset>}
        {qa&&<label>你的问题<textarea ref={field} value={question} rows={3} maxLength={800} aria-label="笔记问题" placeholder="要用这些材料解释什么？"
          disabled={working} onChange={e=>ask(e.target.value)}/></label>}
        {qa&&<Dictation target={field} change={ask} disabled={working}/>}
        <p>{isCard?"每张卡只问一件事。错题先看出错步骤，有依据时再给变式。":"逐条列出依据，材料不足时可换一组选段。核对后可以另存为新笔记。"}</p>
        <NoteServicePicker route={route} label="本次模型" disabled={working}/>
        {!!images.length&&<label>另附原题图（可选）
          <select disabled={working} value={photo} onChange={e=>include(e.target.value)}>
            <option value="">不发送图片</option>{images.map(p=><option key={partId(p)} value={partId(p)}>{labelOf(p)}</option>)}
          </select>
          {picture>=0&&<img alt="本次发送的题图" src={imageFor(notes,parts[picture])}/>}
        </label>}
        <div className="mr-privacy">
          <b>发送前核对</b>
          <p>只发送{qa?"本次问题和":""}勾选段落的标题、位置和文字{picture>=0?"，另含上方一张题图":"，不含图片"}。排除摘录笔记、个人记忆和聊天历史。可能消耗额度。</p>
          <details><summary>查看发送材料 · {parts.length} 段</summary>
            {parts.map(p=><div key={partId(p)}><b>{labelOf(p)}</b><p>{p.text}</p></div>)}
          </details>
        </div>
        {message}
      </div>
    </div>
    <footer>
      {isCard&&<button disabled={!parts.length||working} onClick={()=>{write(true);warn("");fill({...initial,kind:filter==="错题"?"错题":"知识点"})}}>
        <PenLine/>手工制卡</button>}
      <small>{working?"正在生成，停止不会撤回已发出的材料。":destination(route.service)}</small>
      {working?<button onClick={stop}><X/>停止生成</button>:<button className="primary" disabled={!!route.issue||!parts.length||qa&&!question.trim()}
        onClick={()=>void generate()}><Send/>发送并{alt}</button>}
    </footer>
  </>;
}
