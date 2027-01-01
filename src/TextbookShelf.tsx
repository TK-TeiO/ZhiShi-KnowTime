import {useBank,useBankSearch} from "./useBanks";
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {Scan} from "lucide-react";
import {BookOpen,Bookmark,ChevronLeft,ChevronRight,FileText,Import,Minus,Plus,ScanText,Search,Trash2} from "lucide-react";
import type {ReaderDoc} from "./textbooks";
import {chapters,clean,data,importFile,indexPage,loadBook,matched,prose,render,
  type Book,type Chapter,type Hit,type Kind,type Position,type Run} from "./textbooks";
import "./textbooks.css";
import {useInk,flushInk} from "./BookInk";
import {ask as confirmAction} from "./PromptHost";
import {ChapterForm,PageCorrections,RebindSource,type Relink} from "./BookTools";
import type {ClipPart} from "./bookExcerpt";
import {BookIndex} from "./BookIndex";
import {BankLibrary,type BankProps} from "./BankLibrary";
import {bankRows} from "./questionBank";
import {inform} from "./PromptHost";
import {MasteryPanel} from "./MasteryPanel";
import {ExerciseDialog} from "./ExerciseDialog";
import {RelatedQuestions} from "./RelatedQuestions";
import {studyQuestions,practiceMap,latestTrial,type PracticeProps,type PracticeIndex} from "./bookPractice";
import {readBookRef,bookLinks,type BookRef,type Area} from "./bookRef";
import {BookSelection,cropPage,areaStyle} from "./BookSelection";
import {BookExcerptPanel,type ExcerptActions} from "./BookExcerptPanel";

import {call,type Data,type Entry} from "./model";
import {Channel} from "@tauri-apps/api/core";
import type {Bank} from "./questionBank";
import {ResourceHub} from "./ResourceHub";
import {useActivityTime} from "./useActivityTime";
type Actions=ExcerptActions&PracticeProps&BankProps&{d:Data;patch:(update:Partial<Data>)=>void;openStudyNote:(entry:Entry)=>void;active:boolean;folded:boolean;showPanel:()=>void;ask:(q:string,refs?:BookRef[])=>void;jumpTo?:BookRef;consumed:()=>void;
  arrange:(input:import("./practicePlan").PlanRequest)=>Promise<void>;reviewQueue?:string[];reviewed:()=>void;link:(id:string,ref:BookRef)=>Promise<boolean>;
  prepareBackup:()=>Promise<string>;relink:Relink;practice:(id:string)=>void};
type CopyInfo={count:number;files:number;required:number};
type CopyProgress={phase:"journal"|"program"}|{phase:"shelf";done:number;count:number;copied:number;bytes:number};
function sizeLabel(bytes:number){
  const units=["B","KiB","MiB","GiB","TiB"];
  let i=0;
  while(bytes>=1024&&i<units.length-1){bytes/=1024;i++}
  return Number(bytes.toFixed(1))+" "+units[i];
}
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
const labels:Record<Kind,string>={text:"原文",ocr:"本机识别",scan:"无文字层",failed:"处理失败",corrected:"已手动校正"};
const bounded=(n:number,max:number)=>Math.max(1,Math.min(max,Math.round(n)||1));

export default function TextbookShelf(props:Actions){
  const [books,setBooks]=useState<Book[]>([]),[ready,setReady]=useState(false);
  const [reading,open]=useState<Book>(),[query,search]=useState(""),[hits,results]=useState<Hit[]>([]);
  const [notice,say]=useState(""),[remove,confirm]=useState<Book>();
  const [percent,progress]=useState<number>(),upload=useRef<AbortController|undefined>(undefined);
  const [target,setTarget]=useState<BookRef>();
  const [parts,stageParts]=useState<ClipPart[]>([]);
  const [view,switchView]=useState("我的书架");
  const [incoming,receive]=useState<Bank>();
  const hub=view==="共享资料";
  const [copying,setCopying]=useState(false);
  const [transfer,setTransfer]=useState<CopyProgress>();
  const [stopping,stop]=useState(false);
  const currentCopy=useRef("");
  const questions=useMemo(()=>studyQuestions(props.notes),[props.notes]);
  const journal=useMemo(()=>practiceMap(props.records,props.bookId),[props.records,props.bookId]);
  const [batch,setBatch]=useState({ids:[] as string[],index:0,session:0}),[paused,pause]=useState(false);
  const start=(ids:string[])=>setBatch(prev=>({ids:[...new Set(ids)],index:0,session:prev.session+1}));
  const activeId=batch.ids[batch.index],remaining=batch.ids.length-batch.index;
  const previous=useMemo(()=>batch.ids.slice(0,batch.index).flatMap(id=>{
    const rating=latestTrial(journal.get(id))?.rating;
    return rating?[{id,rating}]:[];
  }),[batch,journal]);
  const installed=useMemo(()=>bankRows(props.banks),[props.banks]);
  const searchText=useBankSearch(props.banks,!!reading);
  const readerQuestions=useMemo(()=>[...questions,...installed.map(q=>{
    const text=searchText?.terms.get(q.note.id);
    return text&&q.initial?{...q,initial:{...q.initial,question:text}}:q;
  })],[questions,installed,searchText]);
  const selected:import("./bookPractice").QuestionRow|undefined=questions.find(q=>q.note.id===activeId)??installed.find(q=>q.note.id===activeId);
  const activeBank=selected?.bankIndexId??(!selected&&activeId?.startsWith("bank:")?activeId.split(":")[1]:undefined);
  const opened=useBank(activeBank?props.banks?.find(b=>b.id===activeBank):undefined);
  const fullRows=useMemo(()=>opened.bank?bankRows([opened.bank]):[],[opened.bank]);
  const question=activeBank?fullRows.find(q=>q.note.id===activeId):selected;
  const practiceIndex:PracticeIndex={questions,journal,today:props.today,bookName:props.bookName,
    begin:(id,more)=>{start([id,...more]);pause(false)}};
  useEffect(()=>{
    if(!props.reviewQueue)return;
    start(props.reviewQueue);pause(false);props.reviewed();
  },[props.reviewQueue]);
  const previousBook=useRef(props.bookId);
  useEffect(()=>{
    if(previousBook.current!==props.bookId&&!props.reviewQueue){start([]);pause(false)}
    previousBook.current=props.bookId;
  },[props.bookId]);
  const locked=copying||percent!==undefined;
  const [readable,showReading]=useState(false);
  const [answering,showPractice]=useState(false);
  const [exam,showExam]=useState(false);
  const kind=!props.active||locked?undefined:
    question&&!paused?(answering?"practice":undefined):
    reading?(readable?"reading":undefined):
    view==="题库"&&exam?"exam":undefined;
  useActivityTime(kind,props.bookId,props.d.activityTime,props.patch);
  async function copy(){
    if(locked||currentCopy.current)return;
    const job=crypto.randomUUID();
    currentCopy.current=job;
    setCopying(true);say("正在核对书架和学习记录…");
    const progress=new Channel<CopyProgress>();
    progress.onmessage=value=>{
      if(currentCopy.current!==job)return;
      say("");setTransfer(value);
    };
    try{
      await flushInk();
      const body=await props.prepareBackup();
      const info=await call<CopyInfo>("learning_copy_info",{bytes:new Blob([body]).size});
      if(!await confirmAction({title:"创建学习迁移副本？",
        subject:"书架 "+info.count+" 份资料 · 原件共 "+sizeLabel(info.files),
        detail:"含程序、批注、笔记、问答与学习记录，预计需要 "+Math.ceil(info.required/1048576)+" MiB 可用空间。",
        message:"副本未加密，保留正文中的私人内容，排除服务配置与凭据。请选择私人文件夹。知时会检查可用空间，不覆盖同名副本。",action:"选择文件夹"})){
        say("已取消备份。");return;
      }
      say("正在选择位置并检查可用空间…");
      const path=await call<string|null>("copy_learning_library",{body,job,progress});
      say(path?"复制完成。请整份保留「知时学习迁移副本」文件夹，打开其中的程序："+path:"已取消备份。");
    }catch(e){say(message(e)==="已取消备份。"?message(e):"未完成备份。"+message(e))}
    finally{
      currentCopy.current="";progress.onmessage=()=>{};
      setTransfer(undefined);stop(false);setCopying(false);
    }
  }
  async function cancelCopy(){
    const job=currentCopy.current;
    if(!job||stopping)return;
    stop(true);
    try{
      const accepted=await call<boolean>("cancel_learning_copy",{job});
      if(!accepted&&currentCopy.current===job)stop(false);
    }catch(e){
      if(currentCopy.current===job){stop(false);say("取消请求失败。"+message(e))}
    }
  }
  useEffect(()=>{
    if(!props.jumpTo||!ready||locked)return;
    const ref=readBookRef(props.jumpTo),found=books.find(b=>b.id===ref?.id);
    props.consumed();search("");confirm(undefined);
    if(!ref||!found||ref.page>found.pages){
      open(undefined);say("这条引用的原文件不在当前书架，或页码已失效。请重新导入同一份文件后再试。");return;
    }
    say("");open(found);setTarget(ref);
  },[props.jumpTo,ready,books,locked]);
  async function refresh(){
    const list=await data<Book[]>("list");setBooks(list);setReady(true);return list;
  }
  useEffect(()=>{
    void refresh().catch(e=>say(message(e)));
    return ()=>{upload.current?.abort()};
  },[]);
  useEffect(()=>{
    results([]);
    if(!clean(query)||reading||view!=="我的书架")return;
    let live=true;
    const timer=setTimeout(()=>void data<Hit[]>("search",{term:query}).then(x=>{if(live)results(x)}).catch(e=>say(message(e))),180);
    return ()=>{live=false;clearTimeout(timer)};
  },[query,reading,books,view]);
  async function add(){
    const task=new AbortController();upload.current=task;
    say("");progress(0);
    try{
      const result=await importFile(progress,task.signal);
      if(!result)return;
      const list=await refresh();search("");
      const book=list.find(b=>b.id===result.id);
      if(result.retained)say("已修复书架副本。旧内容已保留在学习资料目录的 "+result.retained+" 文件中。");
      else if(result.duplicate)say("书架已有这份资料，保留原来的阅读位置和索引。");
      else open(book);
    }catch(e){say(task.signal.aborted?"已取消导入。":message(e))}
    finally{upload.current=undefined;progress(undefined)}
  }
  function back(){stageParts([]);open(undefined);props.showPanel();say("");void refresh().catch(e=>say(message(e)))}
  const filtered=books.filter(b=>clean(b.title).includes(clean(query)));
  return <div className="tb" role="region" aria-label="学习资料" hidden={!props.active}>
    {searchText?.error&&<p role="alert">部分题库搜索目录不可用，仍可按题号与考点查找。</p>}
    {opened.loading&&props.active&&<div className="ex-resume">
      {opened.error?<><span role="alert">{opened.error}</span><button onClick={opened.retry}>重试</button></>:<span role="status">正在读取练习题…</span>}
      <button onClick={()=>start([])}>取消</button></div>}
    {question&&paused&&<div className="ex-resume"><span>练习中 · {question.note.document!.title}</span>
      <button onClick={()=>pause(false)}>返回练习</button><button onClick={()=>start([])}>收起</button></div>}
    {question&&!paused&&props.active&&<ExerciseDialog key={batch.session+"/"+props.bookId+"/"+question.note.id}
      {...props} previous={previous} repeat={start} remaining={remaining} row={question} onAnswering={showPractice} record={journal.get(question.note.id)} close={()=>start([])}
      next={remaining>1?()=>setBatch({...batch,index:batch.index+1}):undefined}
      original={ref=>{
        const found=books.find(b=>b.id===ref.id);
        if(!found||found.pages<ref.page){inform("无法定位","请先在书架重新导入这份资料。");return}
        pause(true);open(found);setTarget(ref);props.showPanel();
      }}
      studyNote={entry=>{pause(true);props.openStudyNote(entry)}}
      visit={()=>{pause(true);props.visit(question.note.id)}}
      hint={q=>{pause(true);props.ask(q,question.refs)}}/>}
    {reading?<Reader key={reading.id} {...props} onReading={showReading} practiceIndex={{...practiceIndex,questions:readerQuestions}} parts={parts} stageParts={stageParts} jumpTo={target} consumed={()=>setTarget(undefined)} book={reading} back={back}/>:<>
      <section className="tb-shelf">
        <div className="tb-title"><div><h2>学习资料 <small>书架 {books.length} 份</small></h2>
          <p>{hub?"发现和分享题库、计划书与知识笔记。下载后可以离线使用。":view==="题库"?"题库按需安装，练习和自评按计划书分别保存。":"支持 PDF、PPTX、Word（DOCX）、Markdown 和 EPUB。副本、索引与手写批注保存在本机。"}</p></div>
          {percent===undefined?<div className="tb-row"><button disabled={!ready||copying||!!remove} onClick={()=>void copy()}>{copying?"复制中…":"备份与迁移"}</button>
            {!hub&&view!=="题库"&&<button className="tb-cta" disabled={!!remove||copying} onClick={()=>void add()}><Import/>导入资料</button>}</div>:
            <button onClick={()=>upload.current?.abort()}>取消导入 · {percent}%</button>}
        </div>
        {transfer&&<div className="tb-copy">
          <div className="tb-row">
            <strong>{stopping?"正在取消并清理临时文件…":transfer.phase==="journal"?"正在校验学习记录和书架目录":transfer.phase==="program"?"正在复制程序并完成校验":"正在复制并核对书架资料"}</strong>
            {transfer.phase==="shelf"&&<span>已核对 {transfer.done} / {transfer.count} 份　{sizeLabel(transfer.copied)} / {sizeLabel(transfer.bytes)}</span>}
            <button disabled={stopping} onClick={()=>void cancelCopy()}>取消备份</button>
          </div>
          <progress aria-label="迁移进度" max={transfer.phase==="shelf"?transfer.bytes||1:1} value={transfer.phase==="shelf"?transfer.copied:undefined}/>
          <small>完成前请保持知时打开，并保持目标磁盘连接。</small>
        </div>}
        {notice&&<p role="status">{notice}</p>}
        <div className="tb-tabs">{["我的书架","资料笔记","我的题集","题库","共享资料"].map(t=><button key={t} aria-pressed={view===t}
          disabled={!!remove||locked} onClick={()=>{receive(undefined);switchView(t)}}>{t}</button>)}</div>
        {hub?<ResourceHub d={props.d} patch={props.patch} active={props.active} locked={locked}
          preview={b=>{receive(b);switchView("题库")}}/>:
        view==="题库"?<BankLibrary {...props} {...practiceIndex}
          mastery={<MasteryPanel token={props.token} key={props.bookId+props.today} bookId={props.bookId} bookName={props.bookName} today={props.today} arrange={props.arrange} data={props.d} questions={readerQuestions} journal={journal}
            begin={ids=>practiceIndex.begin(ids[0],ids.slice(1))}/>} onExam={showExam} initialPreview={incoming} books={books} locked={locked}/>:
        view!=="我的书架"?<BookIndex key={view} {...practiceIndex} notes={props.notes} visit={props.visit} exercises={view==="我的题集"}
          {...{books,query,search,locked}} locate={ref=>{const b=books.find(b=>b.id===ref.id);if(b){open(b);setTarget(ref);say("")}}}/>:<>
        {books.length>0&&<label className="tb-query"><Search/><input type="search" aria-label="搜索书架" placeholder="搜索书名和已索引的正文" value={query} maxLength={100} onChange={e=>search(e.target.value)}/></label>}
        {!!books.length&&clean(query)&&<h3>标题匹配 · {filtered.length} 份</h3>}
        {remove&&<div className="tb-confirm">移除《{remove.title}》的书架副本、手写批注、索引与阅读进度？原文件和笔记会保留，引用需重新导入原件才能打开。
          <button onClick={()=>confirm(undefined)}>取消</button><button onClick={async()=>{
            try{await data("remove",{id:remove.id});confirm(undefined);await refresh()}catch(e){say(message(e))}
          }}>确认移除</button></div>}
        {ready&&!books.length&&<div className="tb-empty"><BookOpen/><h3>从一本教材或一份课件开始</h3>
          <p>有文字就能查找，扫描页也可以直接翻阅。<br/>需要搜索图片里的字时，再用 Windows 识别。</p></div>}
        <div className="tb-grid">{filtered.map((b,i)=><article key={b.id}>
          <button disabled={locked||!!remove} className="tb-book" onClick={()=>open(b)}>
            <i style={{background:b.format==="PPTX"?"#a74727":["#17675f","#485d87","#675688"][i%3]}}><FileText/>{b.format}</i>
            <span><b>{b.title}</b><small>{b.pages} 页 · {(b.size/1048576).toFixed(1)} MB</small>
              <small>{b.pos.page?"继续阅读 · 第 "+b.pos.page+" 页":"开始阅读"}</small>
              <progress value={b.pos.page||0} max={b.pages}/></span></button>
          <button className="tb-trash" aria-label={"移除 "+b.title} disabled={locked} onClick={()=>confirm(b)}><Trash2/></button>
        </article>)}</div>
        {clean(query)&&<><h3>正文命中 · {hits.length>200?"前 200":hits.length} 页</h3>
          <p>只检索已提取或识别的文字。可在书中打开「索引」补充范围。</p>
          {hits.slice(0,200).map(h=>{const b=books.find(x=>x.id===h.id);return b&&<button className="tb-hit" key={h.id+h.n} disabled={locked||!!remove}
            onClick={()=>open({...b,pos:{...b.pos,page:h.n,term:query,y:0}})}>
            <b>{b.title} · 第 {h.n} 页</b>{h.excerpt}</button>})}</>}
        </>}
      </section>
    </>}
  </div>;
}

type Tab="目录"|"查找"|"索引"|"摘录"|"引用"|"练习";
function Reader({book,back,active,folded,showPanel,note,ask,jumpTo,consumed,notes,visit,relink,practice,parts,stageParts,practiceIndex,link,bankDraft,updateBank,onReading}:Actions&{
  onReading:(ready:boolean)=>void;
  practiceIndex:PracticeIndex;
  book:Book;back:()=>void;parts:ClipPart[];stageParts:(parts:ClipPart[])=>void
}){
  const {id,pages,pos}=book;
  const [doc,setDoc]=useState<ReaderDoc>(),[nativeOutline,toc]=useState<Chapter[]>([]);
  const [nav,updateNav]=useState<{chapters:Record<number,string>;ink:number[]}>({chapters:{},ink:[]});
  const [changes,reload]=useState(0);
  const outline=useMemo(()=>[
    ...nativeOutline.filter(c=>!nav.chapters[c.page]),
    ...Object.entries(nav.chapters).map(([n,title])=>({title,page:+n,depth:0,y:0}))
  ].sort((a,b)=>a.page-b.page),[nativeOutline,nav.chapters]);
  const slides=book.format==="PPTX",started=useRef(false);
  const [numbers,setNumbers]=useState<string[]|null>(null);
  const [page,setPage]=useState(bounded(pos.page||1,pages)),[zoom,setZoom]=useState(pos.zoom||100);
  const [clipping,clip]=useState(false);
  const [region,highlight]=useState<Area>();
  const [selection,pick]=useState<{area:Area;image:string;inkImage?:string;text:string}>();
  const ink=useInk(id,page,clipping,()=>clip(false)),flow=!slides&&book.format!=="PDF";
  const links=useMemo(()=>bookLinks(notes,id),[notes,id]);
  const linked=links.get(page)??[];
  const [term,mark]=useState(pos.term||""),[query,search]=useState(pos.term||"");
  const [tab,select]=useState<Tab>(term?"查找":"目录"),[hits,results]=useState<Hit[]>([]);
  const [status,setStatus]=useState<Record<number,Kind>>({}),[runs,setRuns]=useState<Run[]>([]);
  const [error,warn]=useState(""),[busy,job]=useState(""),[noteText,edit]=useState("");
  const draftRef=useRef(new Map<number,string>());
  const [start,from]=useState(page),[end,to]=useState(page);
  const [painted,paint]=useState(0),[revision,refresh]=useState(0);
  // Start at the first visible page. A normal page turn should not force
  // another database write, but a failed render must stop the clock.
  useLayoutEffect(()=>{
    if(painted===page)onReading(true);
    else if(error)onReading(false);
  },[onReading,painted,page,error]);
  useLayoutEffect(()=>()=>onReading(false),[onReading]);
  const readingPage=useRef<AbortController|undefined>(undefined);
  const stage=useRef<HTMLDivElement>(null),paper=useRef<HTMLCanvasElement>(null);
  const task=useRef<AbortController|undefined>(undefined);
  const here=useRef(page),restore=useRef(pos.y||0),focusHit=useRef(false);
  const last=useRef<Position>({page,zoom,term,y:restore.current});
  const statusRef=useRef<Record<number,Kind>>({});
  const [ready,indexReady]=useState(false);
  const [info,notify]=useState("");
  const [filter,narrow]=useState("");
  const [jump,input]=useState(String(page));
  const [loading,wait]=useState(false);
  useEffect(()=>{
    let live=true;
    const timer=setTimeout(()=>void data<typeof nav>("navigation",{id}).then(v=>{if(live)updateNav(v)}).catch(e=>warn(message(e))),100);
    return ()=>{live=false;clearTimeout(timer)};
  },[id,ink.revision,changes]);
  function save(){void data("position",{id,pos:last.current}).catch(()=>warn("未能保存阅读位置。"))}
  useEffect(()=>{
    let live=true,pdf:ReaderDoc|undefined;
    const loadingBook=new AbortController();
    void (async()=>{
      const known=await data<Record<number,Kind>>("status",{id});
      if(!live)return;
      statusRef.current=known;setStatus(known);indexReady(true);
      pdf=await loadBook(book,warn,loadingBook.signal);
      if(!live){await pdf.loadingTask.destroy();return}
      setDoc(pdf);
      void chapters(pdf).then(list=>{if(live)toc(list)}).catch(()=>{});
      void pdf.getPageLabels().then(list=>{if(live)setNumbers(list)}).catch(()=>{});
    })().catch(e=>{if(live)warn(message(e))});
    const hide=()=>save();window.addEventListener("pagehide",hide);
    return ()=>{live=false;loadingBook.abort();task.current?.abort();window.removeEventListener("pagehide",hide);save();void pdf?.loadingTask.destroy()};
  },[id]);
  useEffect(()=>{
    last.current={page,zoom,term,y:restore.current};
    const timer=setTimeout(save,350);return ()=>clearTimeout(timer);
  },[page,zoom,term]);
  useEffect(()=>{
    if(!jumpTo||jumpTo.id!==id)return;
    locate(jumpTo);consumed();
  },[jumpTo]);
  function locate(ref:BookRef){
    go(ref.page,ref.area?"":ref.term,ref.y);
    highlight(ref.area);search(ref.term);select(ref.area?"引用":ref.term?"查找":"目录");
  }
  useEffect(()=>{
    if(!clipping)return;
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape")clip(false)};
    window.addEventListener("keydown",escape);
    return ()=>window.removeEventListener("keydown",escape);
  },[clipping]);
  function go(n:number,needle="",y=0){
    clip(false);highlight(undefined);pick(undefined);
    n=bounded(n,pages);
    here.current=n;input(String(n));setPage(n);mark(needle);restore.current=y;
    last.current={page:n,zoom,term:needle,y};focusHit.current=!!needle;
    if(page===n&&term===needle)refresh(i=>i+1);
    if(!busy){from(n);to(n)}
    if(page!==n){setRuns([]);paint(0);edit(draftRef.current.get(n)??"");if(tab==="摘录")select("目录")}
    if(!busy){warn("");notify("")}
  }
  function setKind(n:number,kind:Kind){
    statusRef.current={...statusRef.current,[n]:kind};setStatus(statusRef.current);
  }
  useEffect(()=>{
    if(!doc||!ready)return;
    let live=true,rendering:ReturnType<typeof render>|undefined;
    const canvas=paper.current!;
    wait(true);
    void (async()=>{
      const p=await doc.getPage(page);
      if(!live)return;
      const width=(stage.current!.clientWidth-44)*zoom/100;
      rendering=render(p,canvas,Math.max(1000,width*Math.max(1.5,devicePixelRatio)));
      await rendering.promise;
      if(live){paint(page);wait(false)}
    })().catch(e=>{if(live){wait(false);warn("这页未能显示。"+message(e))}});
    return ()=>{live=false;rendering?.cancel()};
  },[doc,page,zoom,ready,revision,folded]);
  useEffect(()=>{
    if(!doc||!ready)return;
    const ctrl=new AbortController();
    readingPage.current=ctrl;
    void (async()=>{
      if(!statusRef.current[page]&&!task.current){
        const r=await indexPage(doc,id,page,"text",()=>here.current,ctrl.signal);
        if(!ctrl.signal.aborted){setKind(page,r.kind);setRuns(r.runs)}
      }else{
        const r=await data<Run[]>("page",{id,n:page});
        if(!ctrl.signal.aborted)setRuns(r);
      }
    })().catch(e=>{if(!ctrl.signal.aborted)warn(message(e))});
    return ()=>ctrl.abort();
  },[doc,page,ready,revision]);
  const marks=matched(runs,term).filter(r=>r[3]>0);
  const occurrences=clean(term)?clean(runs.map(r=>r[0]).join("")).split(clean(term)).length-1:0;
  useLayoutEffect(()=>{
    const el=stage.current!;
    if(!active||painted!==page||loading)return;
    if(focusHit.current&&marks.length){restore.current=Math.max(0,marks[0][2]-.07);focusHit.current=false}
    if(region&&paper.current){
      el.scrollLeft=Math.max(0,(region.x+region.w/2)*paper.current.clientWidth+20-el.clientWidth/2);
      restore.current=Math.max(0,(region.y*paper.current.clientHeight-40)/el.scrollHeight);
    }
    el.scrollTop=restore.current*el.scrollHeight;
  },[painted,loading,page,runs,term,zoom,revision,active,folded,region]);
  useEffect(()=>{
    const el=stage.current!;let timer:ReturnType<typeof setTimeout>;
    function scroll(){
      if(!loading&&painted===here.current&&el.scrollHeight){
        restore.current=el.scrollTop/el.scrollHeight;last.current.y=restore.current;
        clearTimeout(timer);timer=setTimeout(save,350);
      }
    }
    el.addEventListener("scroll",scroll);return ()=>{el.removeEventListener("scroll",scroll);clearTimeout(timer)};
  },[painted,loading]);
  useEffect(()=>{
    results([]);
    if(tab!=="查找"||!clean(query))return;
    let live=true;
    const t=setTimeout(()=>void data<Hit[]>("search",{id,term:query}).then(list=>{if(live)results(list)}).catch(e=>warn(message(e))),150);
    return ()=>{live=false;clearTimeout(t)};
  },[tab,query,status,id,busy]);
  // Read the first page immediately. Only walk a large PDF when the reader searches it.
  const needText=book.format!=="PDF"||tab==="查找"&&!!clean(query);
  useEffect(()=>{
    if(!active||!doc||!painted||!needText||started.current)return;
    const timer=setTimeout(()=>{
      if(task.current)return;
      started.current=true;
      if(Object.keys(statusRef.current).length<pages)void process(1,pages,"text",true);
    },300);
    return ()=>clearTimeout(timer);
  },[active,doc,painted,needText]);
  useEffect(()=>{
    if(!slides||!doc||busy)return;
    let live=true;
    void data<Record<string,string>>("titles",{id}).then(titles=>{
      if(live)toc(list=>list.map(ch=>({...ch,title:titles[ch.page]||ch.title})));
    }).catch(()=>{});
    return ()=>{live=false};
  },[slides,doc,busy,revision]);
  async function process(first:number,final:number,mode:"text"|"ocr",background=false,retry=false){
    if(!doc||task.current)return;
    if(background)started.current=true;
    readingPage.current?.abort();
    const ctrl=new AbortController();task.current=ctrl;warn("");notify("");
    let failed=0,done=0;
    try{
      for(let n=first;n<=final;n++){
        if(ctrl.signal.aborted)break;
        const existing=statusRef.current[n];
        if(existing==="text"||existing==="corrected"||existing==="ocr"&&!retry||existing==="scan"&&mode==="text")continue;
        job((mode==="text"?"读取原文 ":"Windows 识别 ")+n+" / "+final+" 页");
        try{
          const r=await indexPage(doc,id,n,mode,()=>here.current,ctrl.signal);
          if(ctrl.signal.aborted)break;
          setKind(n,r.kind);done++;
          if(here.current===n)setRuns(r.runs);
        }catch(e){
          if(ctrl.signal.aborted)break;
          if(!existing){await data("put",{id,n,kind:"failed",runs:[]});setKind(n,"failed")}
          failed++;warn("第 "+n+" 页未处理。"+message(e));
          if(failed>=3)break;
        }
      }
      if(ctrl.signal.aborted)started.current=true;
      if(!background||ctrl.signal.aborted)notify((ctrl.signal.aborted?"已暂停":failed?"部分页面未完成":"本次完成")+" · 新处理 "+done+" 页。");
    }catch(e){warn(message(e))}
    finally{task.current=undefined;job("");refresh(i=>i+1)}
  }
  const indexed=Object.values(status).filter(k=>k==="text"||k==="ocr"||k==="corrected").length;
  const scans=Object.values(status).filter(k=>k==="scan").length;
  const invalidRange=!doc||!!busy||!Number.isInteger(start)||!Number.isInteger(end)||start<1||start>end||end>pages;
  const pageLabel=book.format+(flow?" 阅读页 ":" 第 ")+page+(flow?"":" 页");
  const source="《"+book.title+"》 · "+pageLabel;
  const capture=()=>{clip(false);highlight(undefined);pick(undefined);showPanel();edit(draftRef.current.get(page)??prose(runs).slice(0,6000));select("摘录")};
  function crop(area:Area){
    if(!paper.current||painted!==page||loading)return;
    try{
      const selected=cropPage(paper.current,area,runs);
      ink.read();pick({...selected,area});highlight(area);clip(false);showPanel();select("摘录");
      mark("");notify("");
    }catch{warn("截取原图失败，请缩小框选范围重试。");clip(false);showPanel()}
  }
  const excerpt=selection?.text??noteText;
  const refForExcerpt=():BookRef=>{
    const original=clean(runs.map(r=>r[0]).join(""));
    const needle=[term,...excerpt.split("\n")].map(s=>s.trim().slice(0,48)).find(s=>s&&clean(excerpt).includes(clean(s))&&original.includes(clean(s)))||"";
    return {id,page,label:source,y:restore.current,term:needle,area:selection?.area};
  };
  const busyInfo=busy&&<button onClick={()=>task.current?.abort()}>{busy} · 暂停</button>;
  const chapter=outline.filter(ch=>ch.page<=page).at(-1);
  return <>
    <header><button onClick={async()=>{
      if(!parts.length||await confirmAction({title:"放弃暂存摘录？",subject:parts.length+" 段还未保存到笔记",message:"返回书架后将清空当前暂存内容。",action:"放弃并返回"}))back();
    }}><ChevronLeft/>书架</button><strong title={book.title}>{book.title}</strong>
      <span className="tb-flex"/>{busyInfo}
      {!!parts.length&&<button onClick={()=>{showPanel();clip(false);select("摘录")}}>暂存 {parts.length} 段</button>}
      <button aria-pressed={clipping} disabled={painted!==page||loading} onClick={()=>clip(!clipping)}><Scan/>{clipping?"取消框选":"框选摘录"}</button>
      <button onClick={capture} disabled={!runs.length}>摘录 / 提问</button>
    </header>
    <div className="tb-body" data-folded={folded}>
      <aside hidden={folded} aria-label="教材侧栏">
        <nav>{(["目录","查找","索引","摘录","引用","练习"] as Tab[]).map(t=><button key={t} aria-pressed={tab===t} onClick={()=>{clip(false);if(t==="摘录"&&!selection&&!parts.length)capture();else select(t)}}>{t}</button>)}</nav>
        <section>
        {tab==="练习"&&<RelatedQuestions key={page} {...practiceIndex} link={link} chapter={chapter?.title??""} term={term}
          page={{id,page,label:source,y:restore.current,term,area:region}}/>}
        {tab==="目录"&&<>
          <label className="tb-query"><Search/><input type="search" placeholder="筛选目录" value={filter} onChange={e=>narrow(e.target.value)}/></label>
          <ChapterForm key={page+"-"+(nav.chapters[page]??"")} id={id} page={page} value={nav.chapters[page]||""} done={()=>reload(i=>i+1)}/>
          {!!nav.ink.length&&<details className="tb-tools"><summary>手写批注 · {nav.ink.length} 页</summary>
            {nav.ink.map(n=><button key={n} onClick={()=>go(n)}>第 {n} 页</button>)}</details>}
          {slides&&<p>基础预览保留文字和常见图片。复杂排版可能有差异，动画和视频不播放。</p>}
          {flow&&<p>按知时阅读版式分页。{book.format==="MD"?"只显示正文和图片说明，不读取外部图片。":"图片和排版以阅读预览为准。"}</p>}
          {!outline.length&&<p>{doc?"没有可用的目录。可按页码跳转或查找正文。":"正在读取目录…"}</p>}
          {outline.filter(ch=>clean(ch.title).includes(clean(filter))).map((ch,i)=><button className="tb-chapter" style={{paddingLeft:8+Math.min(ch.depth,3)*12}} key={i} aria-current={chapter===ch} onClick={()=>go(ch.page,"",Math.max(0,(ch.y||0)-.04))}>
            <span>{ch.title}</span><small>{ch.page}</small></button>)}
        </>}
        {tab==="查找"&&<>
          <label className="tb-query"><Search/><input autoFocus type="search" aria-label="查找书内文字" placeholder="输入术语或题号" maxLength={100} value={query} onChange={e=>{search(e.target.value);if(!e.target.value)mark("")}}/></label>
          <p>可搜索 {indexed} / {pages} 页 · 无文字层 {scans} 页 <button onClick={()=>select("索引")}>管理索引</button></p>
          {!clean(query)&&<p>输入后会在本机查找全文，不会自动识别图片。</p>}
          {clean(query)&&<p>{hits.length>200?"显示前 200 页":"命中 "+hits.length+" 页"}{busy?" · 正在补充索引…":indexed+scans<pages?" · 还有页面未收录":""}</p>}
          {hits.slice(0,200).map(h=><button className="tb-hit" aria-current={h.n===page} key={h.n} onClick={()=>go(h.n,query)}>
            <b>第 {h.n} 页 · {labels[h.kind]}</b>{h.excerpt}</button>)}
        </>}
        {tab==="索引"&&<>
          <h3>本机文字索引</h3><progress value={indexed+scans} max={pages}/><p>可搜索 {indexed} / {pages} 页 · 无文字层 {scans} 页</p>
          {!busy&&status[page]&&status[page]!=="text"&&(["scan","failed"].includes(status[page])||runs.length>0)&&<PageCorrections key={page+"-"+status[page]+"-"+runs.length} runs={runs} save={async next=>{
            readingPage.current?.abort();
            await data("put",{id,n:page,kind:"corrected",runs:next});
            setKind(page,"corrected");draftRef.current.delete(page);
            if(here.current===page){setRuns(next);notify("校正已保存，可以查找新文字。")}
          }}/>}
          <p>读取文件自带的文字，跳过已收录页。暂停后可选择相同范围继续。</p>
          <div className="tb-range">{[start,end].map((v,i)=><label key={i}>{i?"到":"从"}<input type="number" min={1} max={pages} value={v||""} onChange={e=>(i?to:from)(Number(e.target.value))}/></label>)}</div>
          <button onClick={()=>{from(1);to(pages)}}>选择整本</button>
          <button className="tb-cta" disabled={invalidRange} onClick={()=>process(start,end,"text")}>读取所选页原文</button>
          <h3>图片文字识别 · 可选</h3>
          <p>仅处理所选范围中没有文字的页面，保留已有文字和识别结果。</p>
          <button disabled={invalidRange} onClick={()=>process(start,end,"ocr")}><ScanText/>用 Windows 识别无文字页</button>
          <button onClick={()=>notify("本功能暂未实现。已预留外部 OCR 接口，尚未接入服务商。请先用 Windows 本机识别，资料未外发。")}>外部 OCR API · 预留</button>
          {Object.entries(status).filter(([,k])=>k==="failed"||k==="scan").map(([n,k])=><button key={n} onClick={()=>go(+n)}>{n} · {labels[k]}</button>)}
        </>}
        {tab==="引用"&&<>
          <h3>本页引用 · {linked.length}</h3>
          {!linked.length&&<p>保存摘录后，可从这里打开对应的笔记。</p>}
          {linked.map(({entry,ref},i)=><div key={i} className="tb-link">
            <b>{entry.document?.title||"未命名笔记"}</b>
            <div className="tb-row"><button onClick={()=>locate(ref)}>{ref.area?"查看选区 "+(i+1):"定位原文"}</button>
            <button onClick={()=>visit(entry.id,ref.anchor)}>打开笔记</button></div>
            <button onClick={()=>practice(entry.id)}>用这篇笔记制卡</button></div>)}
          <RebindSource notes={notes} next={{id,page,label:source,y:restore.current,term,area:region}} relink={relink}/>
          <h3>其他引用页</h3>
          {Array.from(links.keys()).sort((a,b)=>a-b).filter(n=>n!==page).map(n=><button key={n} onClick={()=>go(n)}>第 {n} 页 · {links.get(n)!.length} 处</button>)}
        </>}
        <div hidden={tab!=="摘录"}>
          <BookExcerptPanel {...{notes,note,visit,ask,bankDraft}} putInBank={bankDraft=>updateBank({bankDraft})} source={refForExcerpt()} chapter={chapter?.title??""} image={selection?.image}
            inkImage={selection?.inkImage} parts={parts} stage={stageParts}
            clear={()=>{pick(undefined);highlight(undefined);edit("");draftRef.current.delete(page)}}
            text={excerpt} edit={text=>{if(selection)pick({...selection,text});else{draftRef.current.set(page,text);edit(text)}}}
            redraw={()=>clip(true)} reset={capture}/>
          {tab==="摘录"&&selection&&<RebindSource notes={notes} next={refForExcerpt()} relink={relink}/>}
        </div>
        </section>
        <footer>{error&&<p role="alert">{error}</p>}{info&&<p role="status">{info}</p>}
          <small>{status[page]?labels[status[page]]:"正在读取"}{term?" · 命中 "+occurrences+" 次":""}</small>
          {(status[page]==="scan"||status[page]==="ocr")&&<button title="使用 Windows 本机 OCR" disabled={!doc||!!busy} onClick={()=>process(page,page,"ocr",false,true)}><ScanText/>{status[page]==="ocr"?"重新识别":"识别本页"}</button>}
        </footer>
      </aside>
      <div className="tb-right">
        <div className="tb-bar">
          {flow&&<small>阅读页</small>}
          <button aria-label="上一页" disabled={page<=1} onClick={()=>go(page-1)}><ChevronLeft/></button>
          <form onSubmit={e=>{e.preventDefault();go(+jump)}}><input aria-label={book.format+" 页码"} type="number" value={jump} onChange={e=>input(e.target.value)} onBlur={()=>input(String(page))}/> / {pages}</form>
          <button aria-label="下一页" disabled={page>=pages} onClick={()=>go(page+1)}><ChevronRight/></button>
          {numbers?.[page-1]&&<small>页标 {numbers[page-1]}</small>}
          <span className="tb-flex"/>
          <button aria-label="缩小" disabled={zoom<=50} onClick={()=>setZoom(zoom-25)}><Minus/></button>
          <button title="适合宽度" onClick={()=>setZoom(100)}>{zoom===100?"适宽":zoom+"%"}</button>
          <button aria-label="放大" disabled={zoom>=250} onClick={()=>setZoom(zoom+25)}><Plus/></button>
        </div>
        {ink.bar}
        <div ref={stage} className="tb-stage">
          <div className="tb-page" style={{width:zoom+"%",visibility:painted===page?"visible":"hidden"}}>
            <canvas ref={paper} aria-label={pageLabel}/>
            {ink.layer}
            {region&&!clipping&&<div className="tb-box tb-region" style={areaStyle(region)}/>}
            {clipping&&painted===page&&<BookSelection choose={crop}/>}
            {marks.map(([,x,y,w,h],i)=><mark key={i} style={{left:x*100+"%",top:y*100+"%",width:w*100+"%",height:h*100+"%"}}/>)}
          </div>
          {painted!==page&&!error&&<p>正在打开第 {page} 页…</p>}
        </div>
        <div className="tb-foot"><Bookmark/><span>{clipping?"用鼠标或手写笔拖出矩形 · Esc 取消":chapter?.title||pageLabel}</span>
          {!!linked.length&&<button onClick={()=>{clip(false);showPanel();select("引用")}}>本页引用 {linked.length}</button>}
          {region&&<button onClick={()=>highlight(undefined)}>隐藏选区</button>}
          <small>{status[page]==="scan"?"此页没有文字层，可点「识别本页」":status[page]==="ocr"?"本机识别 · 请对照原图核实":"本机阅读"}</small></div>
      </div>
    </div>
  </>
}
