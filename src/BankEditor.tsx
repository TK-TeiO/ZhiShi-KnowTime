import {useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,FilePlus2,LibraryBig,Plus,Sparkles,Trash2} from "lucide-react";
import {askNote} from "./CollectionFiling";
import {NoteServicePicker,useNoteService,destination} from "./NoteServicePicker";
import {ask} from "./PromptHost";
import {checkSecrets} from "./quickIntake";
import {data,prose,type Book,type Run} from "./textbooks";
import {blankProblem,figures,references,withFigures,savedDraft,type Problem,type BankDraft,type Batch} from "./questionBank";
import {bankPrompt,flags,localQuestions,makeBatches,pairAnswers,parseReply,subproblems,linkedBatch,relink,sourceMap,answerChoices,type Original} from "./bankImport";
import {OriginalPanel} from "./OriginalPanel";
import {numberingOptions} from "./bankNumbering";
import {NumberingPanel} from "./NumberingPanel";
import {queueBatches,hasLead,numberAudit} from "./bankImport";
import {workList,insertBatch} from "./bankQueue";
import {EdgePanel,PagePreview} from "./EdgePanel";
import {suggestedSetup,type PracticeIndex} from "./bookPractice";
import {localOnly} from "./excerpts";
import {ProblemText} from "./ProblemText";
import {CorrectionInbox} from "./CorrectionPanel";
import "./bankEditorVolumes.css";

type Props={
  questions:PracticeIndex["questions"];journal:PracticeIndex["journal"];
  draft:BankDraft;token:string;books:Book[];commit:(partial?:boolean)=>Promise<void>;
  update:(d:BankDraft)=>void;back:()=>void;discard:()=>void;
};
const message=(e:unknown)=>e instanceof Error?e.message:"操作失败，请重试。";
const volumeOf=(p:Problem|Batch)=>p.volume?.trim()||"";
const displayVolume=(name:string)=>name||"未分卷";
async function imageData(file:File){
  if(file.size>8*1024*1024||!/^image\/(png|jpeg|webp)$/.test(file.type))throw Error("请选 8 MiB 以内的 PNG、JPEG 或 WebP 图片。");
  const bitmap=await createImageBitmap(file);
  try{
    const c=document.createElement("canvas");
    const factor=Math.min(1,1800/Math.max(bitmap.width,bitmap.height));
    c.width=Math.max(1,Math.round(bitmap.width*factor));c.height=Math.max(1,Math.round(bitmap.height*factor));
    c.getContext("2d")!.drawImage(bitmap,0,0,c.width,c.height);
    const url=c.toDataURL();
    if(url.length>2800000)throw Error("题图过大，请裁切到必要区域。");
    return url;
  }finally{bitmap.close()}
}
export function BankEditor({draft,books,update,token,commit,back,discard,questions,journal}:Props){
  const {bank,pending,answers}=draft,qs=bank.questions;
  const volume=draft.volume?.trim()||"";
  const [stage,show]=useState((qs.length||pending.some(b=>b.done&&b.edge))&&!draft.input?.trim()&&!pending.some(b=>!b.done)?"校对题目":"导入原文");
  const [selected,select]=useState(0),[only,filter]=useState(false);
  const [scope,view]=useState<string|null>(volume&&qs.some(q=>volumeOf(q)===volume)?volume:null);
  const [bookId,choose]=useState(books[0]?.id??""),[from,first]=useState(1),[to,last]=useState(1);
  const [error,warn]=useState(""),[info,say]=useState(""),[busy,lock]=useState(false);
  const [sending,send]=useState(false);
  const [marked,markBatches]=useState<number[]>([]);
  const failed=pending.flatMap((b,i)=>b.failed&&!b.done?[i]:[]);
  const [clips,pick]=useState<string[]>([]),[search,find]=useState("");
  const available=useMemo(()=>questions.filter(r=>!localOnly(r.note)),[questions]);
  const heading=useRef<HTMLDivElement>(null);
  useEffect(()=>{heading.current?.scrollIntoView({block:"nearest"})},[stage,error,info]);
  const active=useRef<AbortController|undefined>(undefined);
  const route=useNoteService();
  const text=useRef<HTMLTextAreaElement>(null);
  const book=books.find(b=>b.id===bookId);
  const originals=useMemo(()=>sourceMap(pending),[pending]);
  const numbering=useMemo(()=>numberingOptions(draft,originals),[qs,originals]);
  const candidates=useMemo(()=>answerChoices(answers,volume),[answers,volume]);
  const reviewed=useMemo(()=>new Set(draft.reviewed),[draft.reviewed]);
  const audit=useMemo(()=>numberAudit(qs),[qs]);
  const issues=useMemo(()=>flags(qs,audit).map((list,i)=>{
    const q=qs[i],refs=originals.byId.get(q.id);
    if(reviewed.has(q.id))return list.filter(s=>s==="缺题干");
    if(numbering.get(q.id)?.suspect)list.push("疑似列表");
    const choices=candidates(q);
    if(choices.length>1)list.push("答案表有冲突");
    else if(choices.length&&q.answer&&choices[0]!==q.answer)list.push("与答案表不同");
    if(refs?.some(r=>!r.item))list.push("仅定位到批次");
    else if(refs&&refs.length>1)list.push("多处原文");
    else if(refs?.length===1){
      const item=refs[0].item!;
      if(item.question!==q.question||item.number!==q.number)list.push("题面有改动");
      if(item.answer&&item.answer!==q.answer)list.push("答案有差异");
    }
    return list;
  }),[qs,audit,originals,reviewed,candidates,numbering]);
  const todo=pending.filter(p=>!p.done);
  const volumeLocked=!!(todo.length||answers.trim()||draft.input?.trim()||clips.length);
  const volumes=useMemo(()=>{
    const count=new Map<string,number>();
    for(const p of qs)count.set(volumeOf(p),(count.get(volumeOf(p))??0)+1);
    return count;
  },[qs]);
  const currentScope=scope!==null&&volumes.has(scope)?scope:null;
  const scoped=qs.map((_,i)=>i).filter(i=>currentScope===null||volumeOf(qs[i])===currentScope);
  const flagged=scoped.filter(i=>issues[i].length);
  const clean=scoped.filter(i=>!issues[i].length&&!reviewed.has(qs[i].id));
  async function markClean(){
    if(!clean.length)return;
    if(!await ask({title:"将这些题标为已核对？",subject:(currentScope===null?"全部试卷":displayVolume(currentScope))+" · "+clean.length+" 题",
      message:"只包括当前范围内没有提示且尚未核对的题。请自行检查题干和答案。标记后仍可逐题撤销。",
      detail:<pre className="qb-proof">{clean.map(i=>{const p=qs[i];return displayVolume(volumeOf(p))+" · "+p.number+"　"+(p.question||"题图")+"\n答案　"+p.answer}).join("\n\n")}</pre>,
      action:"确认批量标记"}))return;
    change({reviewed:[...reviewed,...clean.map(i=>qs[i].id)]});
    say("已为 "+clean.length+" 题添加核对标记。");
  }
  // Keep a corrected question on screen until the user chooses another one.
  const visible=only?scoped.filter(i=>i===selected||issues[i].length):scoped;
  const at=visible.includes(selected)?selected:visible[0]??-1;
  const position=visible.indexOf(at);
  const q=qs[at];
  const refs=q&&originals.byId.get(q.id);
  const choices=q?candidates(q):[];
  const gaps=originals.missing.filter(o=>currentScope===null||volumeOf(pending[o.batch])===currentScope);
  const side=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const list=side.current,button=list?.querySelector("button[aria-pressed=true]");
    if(!list||!button)return;
    const box=list.getBoundingClientRect(),active=button.getBoundingClientRect();
    if(active.top<box.top)list.scrollTop+=active.top-box.top;
    else if(active.bottom>box.bottom)list.scrollTop+=active.bottom-box.bottom;
  },[stage,at,only,currentScope]);
  useEffect(()=>()=>active.current?.abort(),[]);
  function change(delta:Partial<BankDraft>){
    if(delta.answers?.trim()&&delta.answers!==answers&&reviewed.size){
      delta={...delta,reviewed:qs.filter(p=>reviewed.has(p.id)&&volumeOf(p)!==volume).map(p=>p.id)};
    }
    if(delta.bank&&delta.bank.questions!==qs&&reviewed.size&&!delta.reviewed){
      const before=new Set(qs);
      delta={...delta,reviewed:delta.bank.questions.filter(p=>reviewed.has(p.id)&&before.has(p)).map(p=>p.id)};
    }
    warn("");say("");update({...draft,...delta});
  }
  function mark(){
    const done=reviewed.has(q.id);
    change({reviewed:done?[...reviewed].filter(id=>id!==q.id):[...reviewed,q.id]});
    if(!done){
      const next=flagged.find(i=>i>at)??flagged.find(i=>i!==at);
      if(next!==undefined)select(next);
    }
  }
  function recover(o:Original){
    if(!o.item||qs.length>=1000)return warn("请先检查原文和题库容量。");
    const item={...o.item,id:crypto.randomUUID()};
    const b=pending[o.batch];
    const links=b.links??[];
    const after=new Set(links.filter(l=>l.row>o.row).map(l=>l.id));
    const index=qs.findIndex(p=>after.has(p.id));
    const list=qs.slice(),pos=index<0?insertBatch(list,pending,o.batch,[item]):index;
    if(index>=0)list.splice(pos,0,item);
    const batches=pending.slice();
    batches[o.batch]={...b,links:[...links,{id:item.id,row:o.row}]};
    change({bank:{...bank,questions:list},pending:batches});review(pos,volumeOf(item));
    say("已按原文补入一道题，请核对顺序和答案。");
  }
  function modify(fields:Partial<typeof bank>){change({bank:{...bank,...fields}})}
  function replace(delta:Partial<Problem>){
    modify({questions:qs.map((p,i)=>i===at?{...p,...delta}:p)});
  }
  function review(index:number,name:string|null){
    view(name);select(index);filter(false);show("校对题目");
  }
  function assignUnnamed(){
    const first=qs.findIndex(p=>!volumeOf(p));
    if(!volume||first<0||volumeLocked)return;
    change({bank:{...bank,questions:qs.map(p=>volumeOf(p)?p:{...p,volume})},
      pending:pending.map(b=>volumeOf(b)?b:{...b,volume})});
    review(first,volume);
    say("已将 "+volumes.get("")+" 道未分卷的题归入「"+volume+"」。请核对本卷题号。");
  }
  async function clearAnswers(){
    if(await ask({title:"清空本卷答案表？",subject:displayVolume(volume),
      message:"已填到各题的答案会保留，未匹配的答案表内容会清除。",action:"确认清空答案表",danger:true}))change({answers:""});
  }
  async function clearCompleted(){
    if(originals.edges.some(e=>!e.joined&&pending[e.batch].edge!=="skip"))
      return warn("还有页首文字待核对。请先到「校对题目」处理。");
    if(await ask({title:"移除已处理的原文？",message:"可腾出草稿容量继续导入。保留整理好的题目、答案、出处和未处理批次，移除后无法对照这些原文、撤回接续或撤回列表还原。",
      action:"移除已处理原文",danger:true}))change({pending:todo});
  }
  function append(list:Problem[]){
    if(qs.length+list.length>1000)return warn("请将超过 1000 题的内容分库保存。");
    modify({questions:[...qs,...list.map(p=>({...p,volume:volume||undefined}))]});review(qs.length,volume);
  }
  function takeClips(){
    const items=available.filter(r=>clips.includes(r.note.id)).map(r=>{
      const setup=journal.get(r.note.id)?.setup??suggestedSetup(r.note);
      return {...blankProblem(),question:setup.question,topic:setup.topic.slice(0,60),number:setup.number.slice(0,60),source:r.refs[0]};
    });
    if(items.length){append(items);pick([])}
  }
  async function run(work:()=>Promise<void>){
    if(busy)return;
    lock(true);say("");warn("");
    try{await work()}catch(e){say("");warn(message(e))}
    finally{lock(false)}
  }
  function addBatches(rows:Batch[],consumeInput=false){
    if(!rows.length)throw Error("没有可读取的文字，请检查原文或先在书架完成索引。");
    if(rows.length+pending.length>1000||[...pending,...rows].reduce((n,v)=>n+v.raw.length,0)>120000)
      throw Error("每次最多整理 12 万字。请先完成这一卷。");
    change({pending:queueBatches(pending,rows,volume),...(consumeInput?{input:""}:{})});
  }
  async function readPages(key:boolean){
    if(!book||!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<from||to>book.pages||to-from>=30)
      throw Error("请在这份资料内选择连续 1–30 页。");
    const rows:Batch[]=[],missing:number[]=[];
    for(let page=from;page<=to;page++){
      const raw=prose(await data<Run[]>("page",{id:book.id,n:page})).trim();
      if(!raw){missing.push(page);continue}
      rows.push(...makeBatches(raw,{id:book.id,page,y:0,term:"",label:book.title.slice(0,250)+" · 第 "+page+" 页"}));
    }
    if(missing.length)throw Error("第 "+missing.join("、")+" 页没有文字。请先在书架读取原文、识别扫描页或调整范围。");
    if(key)addAnswers(rows.map(r=>r.raw).join("\n"));
    else addBatches(rows);
  }
  function addAnswers(raw:string){
    const value=[answers,raw].filter(Boolean).join("\n");
    if(value.length>60000)throw Error("答案超过 6 万字，请缩小范围。");
    change({answers:value});
  }
  async function readFile(f:File,asAnswer:boolean){
    if(f.size>500000)throw Error("单次支持 500 KB 以内的 UTF-8 文字文件。");
    const raw=new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer());
    if(asAnswer)addAnswers(raw);else addBatches(makeBatches(raw));
  }
  async function process(ai:boolean,selectedBatches?:number[]){
    const batches=queueBatches(pending,!selectedBatches&&draft.input?.trim()?makeBatches(draft.input):[],volume);
    const left=workList(batches,selectedBatches);
    if(!left.length)throw Error("请先填入原文。");
    if(batches.length>1000||batches.reduce((s,b)=>s+b.raw.length,0)>120000)throw Error("请分卷处理，每次最多 12 万字。");
    if(ai){
      const texts=left.map(t=>t.raw).filter(Boolean);
      if(!texts.length)throw Error("这批没有题号。可在本地拆题后核对接续。若要整批发给 AI，请先加入待处理，展开该批并取消「单独核对页首」。");
      for(const raw of texts)checkSecrets(raw);
      const pages=new Set<string>();
      for(const {index,raw} of left){
        const ref=batches[index].ref;
        if(raw&&ref)pages.add(ref.id+"/"+ref.page);
      }
      const size=texts.reduce((sum,raw)=>sum+bankPrompt(raw).length,0);
      if(!await ask({title:"发送这些试题给 AI 整理？",subject:destination(route.service),
        message:"只发送第 "+left.filter(t=>t.raw).map(t=>t.index+1).join("、")+" 批原文（共 "+texts.reduce((n,t)=>n+t.length,0)+" 字符）和整理指令。"+(pages.size?"可定位到 "+pages.size+" 个原页。":"")+"预计 "+texts.length+" 次请求，含指令约 "+size+" 字符。实际用量及费用未知。只发文字，不含题图、待核对的页首、单独答案表或个人作答。"+(texts.length>1?"格式错误会标记该批并继续，连接失败会暂停。":""),
        detail:<pre className="qb-proof">{texts.join("\n\n")}</pre>,action:"确认发送并整理"}))return;
    }
    const next=[...qs];
    let firstNew=-1;
    const failures:number[]=[];
    const progress=()=>update({...draft,bank:{...bank,questions:next.slice()},pending:batches.slice(),input:selectedBatches?draft.input:""});
    markBatches([]);
    progress();
    send(ai);
    try{
      for(const [step,{index:i,raw}] of left.entries()){
        const b=batches[i];
        if(next.length>=1000&&raw)throw Error("题库已满，请先处理容量问题。");
        let items:Problem[];
        const body={...b,raw,edge:undefined};
        if(!raw)items=[];
        else if(ai){
          const c=new AbortController();
          active.current=c;
          say("正在整理第 "+(i+1)+" 批 · 本次 "+(step+1)+" / "+left.length);
          let output:string;
          try{
            output=await askNote(bankPrompt(raw),route.service,token,c);
            if(c.signal.aborted)throw Error();
          }catch{
            say("");
            if(c.signal.aborted)throw Error("已停止或请求超时。未完成的批次可重新选择。");
            batches[i]={...b,failed:true};progress();
            throw Error("第 "+(i+1)+" 批未取得可用结果。后续请求已暂停。可只重试失败批次或改用本地拆题。");
          }
          try{
            items=parseReply(output,body);
            for(const item of items)checkSecrets(JSON.stringify(item));
          }catch{
            batches[i]={...b,failed:true};failures.push(i+1);progress();continue;
          }
        }else items=localQuestions(body);
        if(next.length+items.length>1000)throw Error("题库已满，请先调整题目数量。");
        const pos=insertBatch(next,batches,i,items);
        if(firstNew<0&&items.length)firstNew=pos;
        batches[i]=linkedBatch({...b,failed:undefined},items,ai&&!!raw);
        if(ai)progress();
      }
      if(!ai)progress();
      if(failures.length){
        say("");throw Error("第 "+failures.join("、")+" 批未取得可用结果。本次已保留 "+(next.length-qs.length)+" 道题，可只重试失败批次。");
      }
      review(Math.max(firstNew,0),volumeOf(batches[left[0].index]));
      say("整理出 "+(next.length-qs.length)+" 道题。请对照原题检查公式、题号、选项和答案。");
    }finally{active.current=undefined;send(false)}
  }
  function pair(){
    const first=qs.findIndex(p=>volumeOf(p)===volume);
    if(first<0)return warn("「"+displayVolume(volume)+"」中还没有题目。请先拆题，或检查导入卷名。");
    const {next,count,skipped}=pairAnswers(qs,answers,volume);
    modify({questions:next});review(first,volume);
    say("「"+displayVolume(volume)+"」按唯一题号匹配 "+count+" 题，未匹配 "+skipped+" 条。已有答案不会覆盖。请核对后清空答案表再换卷。");
  }
  async function splitParts(){
    const items=subproblems(q);
    if(!items)throw Error("请在题干中将各小问另起一行，用（1）（2）依次编号，支持 2–20 问。");
    const list=qs.slice();
    list.splice(at,1,...items);
    savedDraft({...draft,bank:{...bank,questions:list}});
    if(!await ask({title:"拆为 "+items.length+" 道独立小问？",subject:q.number||"当前题",
      message:"每问带上公共题干、题图和提示，答案按序分配。拆分后独立练习，原整题记录不转移。"+(q.points?"请重新分配原题的 "+q.points+" 分。":"请分别填分。"),
      detail:<pre className="qb-proof">{items.map(p=>p.number+"　"+p.question+"\n答案　"+(p.answer||"待填")).join("\n\n")}</pre>,
      action:"确认拆分小问"}))return;
    change({bank:{...bank,questions:list},pending:relink(pending,[q.id],items.map(p=>p.id))});review(at,volumeOf(q));say("已拆为 "+items.length+" 问。请核对每问的内容与分值。");
  }
  function split(){
    const pos=text.current?.selectionStart??0;
    if(!pos||pos>=q.question.length)return warn("先在题干中点一下要拆开的位置。");
    if(qs.length>=1000)return warn("题库已满。");
    const list=qs.slice();
    list.splice(at,1,{...q,question:q.question.slice(0,pos).trim()},
      {...blankProblem(),volume:q.volume,source:q.source,question:q.question.slice(pos).trim(),ai:q.ai});
    change({bank:{...bank,questions:list},pending:relink(pending,[q.id],[q.id,list[at+1].id])});select(at+1);filter(false);say("已拆分。原答案和题图保留在前一题，请核对。");
  }
  function merge(){
    const b=qs[at+1];
    if(!b||volumeOf(q)!==volumeOf(b)||visible[position+1]!==at+1)return;
    const images=[...figures(q),...figures(b)],refs=[...references(q),...references(b)];
    if(images.length>10||refs.length>10)return warn("合并后超过 10 张题图或 10 个出处，请先调整。");
    const join=(a:string,b:string)=>[a,b].filter(Boolean).join("\n");
    const list=qs.slice();
    list.splice(at,2,withFigures({...q,question:join(q.question,b.question),answer:join(q.answer,b.answer),hint:join(q.hint,b.hint),
      ai:q.ai||b.ai,points:(q.points??0)+(b.points??0)||undefined,source:refs[0],extraRefs:refs.length>1?refs.slice(1):undefined},images));
    try{savedDraft({...draft,bank:{...bank,questions:list}});change({bank:{...bank,questions:list},pending:relink(pending,[q.id,b.id],[q.id])});say("已合并。保留题图与出处，请核对分值、题号、考点和答案。")}
    catch(e){warn(message(e))}
  }
  const remaining=todo.reduce((n,b)=>n+b.raw.length,0)+(draft.input?.trim().length||0);
  return <div className="qb-editor">
    <div className="qb-line" ref={heading}>
      <button disabled={busy} onClick={back}><ArrowLeft/>保留草稿并返回</button>
      <span className="qb-grow"/><small>当前 {qs.length} 题 · 本机草稿</small>
      <button disabled={busy} onClick={discard}>放弃草稿</button>
      {!!reviewed.size&&<button disabled={busy} onClick={()=>void run(()=>commit(true))}>先入库已核对题 · {reviewed.size}</button>}
      <button className="tb-cta" disabled={busy||!qs.length} onClick={()=>void run(async()=>{
        const open=originals.edges.find(e=>!e.joined&&pending[e.batch].edge!=="skip");
        if(open){review(0,volumeOf(open.item));throw Error("请先处理页首文字，再确认入库。")}
        await commit();
      })}>确认入库</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {info&&<p role="status">{info}</p>}
    {sending&&<button onClick={()=>active.current?.abort()}>停止整理</button>}
    <fieldset disabled={busy}>
      <div className="qb-meta">
        <label>题库名称<input value={bank.title} placeholder="如 408 操作系统 · 专项训练" maxLength={100} onChange={e=>modify({title:e.target.value})}/></label>
        <label>年份（可选）<input value={bank.year} maxLength={4} onChange={e=>modify({year:e.target.value})}/></label>
        <label>整理者（可选）<input maxLength={60} value={bank.author} onChange={e=>modify({author:e.target.value})}/></label>
      </div>
      <label className="qb-release-note">版本说明（可选，随题库公开）
        <input aria-label="版本说明" value={bank.revisionNote??""} maxLength={400} placeholder="例如新增 2024 年卷，修正 2023 年卷第 8 题答案"
          onChange={e=>modify({revisionNote:e.target.value})}/>
      </label>
      {draft.origin&&<CorrectionInbox draft={draft} update={change} run={run} locate={(index,scroll)=>{
        review(index,volumeOf(qs[index]));
        if(scroll)requestAnimationFrame(()=>side.current?.nextElementSibling?.scrollIntoView({block:"start"}));
      }}/>}
      <div className="qb-volume-source">
        <label>导入卷名（可选）
          <input aria-label="导入卷名" list="qb-volume-options" value={draft.volume??""} maxLength={60} disabled={volumeLocked}
            placeholder="例如 2024 年 · 408" onChange={e=>change({volume:e.target.value})}/>
        </label>
        <datalist id="qb-volume-options">{Array.from(volumes.keys()).filter(Boolean).map(name=><option key={name} value={name}/>)}</datalist>
        <div className="qb-grow">
          <b>新增题目和答案表 → {displayVolume(volume)}</b>
          <small>{volumeLocked?"请先处理本卷原文、所选摘题和答案表，再换卷。":"可输入新卷名或选择已有卷。修改此处不会移动已整理的题目。"}</small>
        </div>
        {answers.trim()&&<button onClick={()=>void clearAnswers()}>清空答案表</button>}
        {volume&&volumes.has("")&&!volumeLocked&&<><small>未分卷 {volumes.get("")} 题</small><button onClick={assignUnnamed}>归入当前卷</button></>}
      </div>
      <div className="qb-line qb-nav">{["导入原文","校对题目"].map((s,i)=><button key={s} aria-pressed={stage===s} onClick={()=>show(s)}>{i+1}　{s}</button>)}
        <span className="qb-grow"/><button onClick={()=>append([blankProblem()])}><Plus/>手动加题</button>
      </div>
      {stage==="导入原文"?<div className="qb-two">
        <div className="qb-panel">
          <h3>试卷或题目文字</h3>
          <p>支持「1.」「第 2 题」等行首题号和另起一行的「答案：」。连续选页或分批粘贴时，后页题号前的文字留在本机，拆题后再核对是否接到上题。</p>
          <textarea aria-label="试题原文" value={draft.input??""} maxLength={120000} rows={7} placeholder={"1. 请写下题目\nA. 选项一　B. 选项二\n答案：A\n2. 第二道题…"} onChange={e=>change({input:e.target.value})}/>
          <div className="qb-line"><label className="qb-file"><FilePlus2/>追加 TXT / MD<input type="file" aria-label="选择试题文件" accept=".txt,.md,.markdown" onChange={e=>{
            const file=e.target.files?.[0];e.target.value="";if(file)void run(()=>readFile(file,false));
          }}/></label>
          {!!draft.input?.trim()&&<button onClick={()=>void run(async()=>addBatches(makeBatches(draft.input!),true))}>加入待处理</button>}</div>
          {pending.some(b=>b.done)&&<button onClick={()=>{markBatches([]);void clearCompleted()}}>移除已处理原文</button>}
          {(todo.length>1||failed.length>0||marked.length>0)&&<div className="qb-batch-selection">
            <div className="qb-line"><b>已选 {marked.length} / {todo.length} 批</b>
              <button onClick={()=>markBatches(pending.flatMap((b,i)=>b.done?[]:[i]))}>选中全部待处理</button>
              {marked.length>0&&<button onClick={()=>markBatches([])}>取消选择</button>}
            </div>
            {!!failed.length&&<div className="qb-line">
              <button onClick={()=>markBatches(failed)}>只选失败批次 · {failed.length}</button>
              <button disabled={!!route.issue} onClick={()=>void run(()=>process(true,failed))}>预览重试失败批次</button>
            </div>}
            {!!marked.length&&<small>仅处理已勾选的批次。输入框里未加入的文字会保留。</small>}
          </div>}
          {pending.map((b,i)=><div className="qb-batch" key={i}>
            {!b.done&&<input type="checkbox" aria-label={"选择第 "+(i+1)+" 批"} checked={marked.includes(i)}
              onChange={e=>markBatches(e.target.checked?[...marked,i]:marked.filter(n=>n!==i))}/>}
            <details><summary>{displayVolume(volumeOf(b))} · 第 {i+1} 批 · {b.done?"已处理":b.failed?"整理失败":"待处理"} · {b.ref?.label||b.raw.length+" 字"}</summary>
            <pre>{b.raw}</pre>
            {!b.done&&(b.edge||hasLead(pending[i-1],b))&&<div className="qb-lead">
              <label><input type="checkbox" checked={!!b.edge} onChange={e=>change({pending:pending.map((p,j)=>j!==i?p:
                {...p,edge:e.target.checked?"open":undefined})})}/>单独核对页首</label>
              <small>{b.edge?"首个题号之前的文字只留在本机，拆题后再决定是否接续。没有题号时保留整批。":"按完整原文拆题。选择 AI 整理时，预览会包含整批文字。"}</small>
            </div>}
            {!b.done&&<div className="qb-line">
              <button onClick={()=>void run(()=>process(false,[i]))}>只在本机拆这批</button>
              <button disabled={!!route.issue} onClick={()=>void run(()=>process(true,[i]))}>只让 AI 整理这批</button>
              <button onClick={()=>{markBatches([]);change({pending:pending.filter((_,j)=>i!==j)})}}>移除这批</button>
            </div>}
          </details></div>)}
          {!!available.length&&<details><summary>从「我的题集」选择 · {available.length} 题</summary>
            <p>取本计划题干、题号、考点和首个出处。不会自动带入笔记解答、题图、手写和个人作答。入库前请核对文字。</p>
            <input type="search" aria-label="查找已有摘题" value={search} onChange={e=>find(e.target.value)} placeholder="按标题筛选，最多显示 40 项"/>
            <div className="qb-side">{available.filter(r=>r.note.document?.title.toLowerCase().includes(search.trim().toLowerCase())).slice(0,40).map(r=>
              <button key={r.note.id} aria-pressed={clips.includes(r.note.id)} onClick={()=>pick(clips.includes(r.note.id)?clips.filter(s=>s!==r.note.id):[...clips,r.note.id])}>{r.note.document?.title}</button>)}</div>
            <button disabled={!clips.length} onClick={takeClips}>加入所选 {clips.length} 题</button>
          </details>}
          <details open={!!answers}><summary>单独匹配答案表</summary>
            <p>只匹配「{displayVolume(volume)}」内唯一的题号。换卷前请先核对已填答案并清空答案表。</p>
            <textarea aria-label="答案表" value={answers} maxLength={60000} rows={4} onChange={e=>change({answers:e.target.value})} placeholder={"每行一题，拆题后再匹配\n1. A\n2. B"}/>
            <div className="qb-line">
              <label className="qb-file">追加答案文件<input type="file" accept=".txt,.md" onChange={e=>{
                const f=e.target.files?.[0];e.target.value="";if(f)void run(()=>readFile(f,true));
              }}/></label>
              <button disabled={!qs.length||!answers.trim()} onClick={pair}>按题号匹配</button></div>
          </details>
        </div>
        <div>
          <div className="qb-panel">
            <h3><LibraryBig/> 从学习资料选页</h3>
            <p>PDF、Word、PPTX、EPUB 请先导入书架并读取文字。每次最多 30 页，逐页保留原文入口。题图可在校对时补充。</p>
            {books.length>0&&<>
              <select aria-label="来源资料" value={bookId} onChange={e=>{choose(e.target.value);first(1);last(1)}}>{books.map(b=><option value={b.id} key={b.id}>{b.title} · {b.indexed}/{b.pages} 页已索引</option>)}</select>
              <div className="qb-line qb-pages"><label>起始页<input type="number" min={1} max={book?.pages} value={from||""} onChange={e=>first(+e.target.value)}/></label>
              <label>结束页<input type="number" min={1} max={book?.pages} value={to||""} onChange={e=>last(+e.target.value)}/></label>
              <button onClick={()=>void run(()=>readPages(false))}>追加试题页</button><button onClick={()=>void run(()=>readPages(true))}>追加答案页</button></div>
            </>}
          </div>
          <div className="qb-panel">
            <h3>整理方式</h3>
            <p>待处理约 {remaining} 字 · {todo.length+(draft.input?.trim()?makeBatches(draft.input).length:0)} 批。优先本地拆题，复杂排版可选 AI。已完成批次自动跳过。</p>
            <button className="tb-cta" disabled={!remaining} onClick={()=>void run(()=>process(false,marked.length?marked:undefined))}>{marked.length?"本地拆选中批次":"本地拆题"}</button>
            <hr/><NoteServicePicker route={route} label="整理服务" disabled={busy}/>
            <p>AI 只处理原文文字，请先核对发送范围。实际费用由所选服务计算。</p>
            <button className="qb-ai" disabled={!remaining||!!route.issue} onClick={()=>void run(()=>process(true,marked.length?marked:undefined))}><Sparkles/>{marked.length?"预览 AI 整理选中批次":"预览 AI 整理"}</button>
          </div>
        </div>
      </div>:<>
        <div className="qb-line qb-volume-filter">
          {Array.from(volumes.keys()).some(Boolean)&&<label>按卷校对
            <select aria-label="按卷校对" value={currentScope===null?"":currentScope||" "} onChange={e=>{
              const name=e.target.value?e.target.value.trim():null;
              review(name===null?0:qs.findIndex(p=>volumeOf(p)===name),name);
            }}>
              <option value="">全部试卷 · {qs.length} 题</option>
              {Array.from(volumes,([name,n])=><option key={name} value={name||" "}>{displayVolume(name)} · {n} 题</option>)}
            </select>
          </label>}
          <button aria-pressed={only} disabled={!flagged.length&&!only} onClick={()=>{
            if(!only&&!flagged.includes(at))select(flagged[0]);
            filter(!only);
          }}>只看待核对 · {flagged.length}</button>
          {clean.length>0&&!only&&<button onClick={()=>void run(markClean)}>批量核对无提示题 · {clean.length}</button>}
          {answers.trim()&&<button disabled={!qs.length} onClick={pair} title={"仅匹配"+displayVolume(volume)}>按题号匹配</button>}
          <small>共 {scoped.length} 题，{scoped.filter(i=>!!qs[i].answer.trim()).length} 题有答案。可保留无答案题自评。</small>
        </div>
        {!!qs.length&&<details className="qb-gaps">
          <summary>逐卷核对题号与缺口</summary>
          <p>只统计每卷已整理的整数题号。只检查最小号与最大号之间的缺口，按编号排序，不推断卷首、卷尾和小问。点击缺号可查看其后一题。</p>
          {audit.filter(v=>currentScope===null||currentScope===v.name).map(v=>{
            const group=scoped.filter(i=>volumeOf(qs[i])===v.name);
            return <div className="qb-line" key={v.name}>
              <b>{displayVolume(v.name)}</b>
              <span>{group.length} 题 · {v.numbers.length} 个不同整数题号 · 缺 {v.missing} 号 · {v.repeated.length} 个重号 · {group.filter(i=>issues[i].length).length} 题待核对</span>
              {v.gaps.map(g=><button key={"gap"+g.index} onClick={()=>review(g.index,v.name)}>缺 {g.label}</button>)}
              {v.repeated.map(g=><button key={"dup"+g.index} onClick={()=>review(g.index,v.name)}>重复 {g.label}</button>)}
            </div>;
          })}
        </details>}
        <EdgePanel draft={draft} books={books} edges={originals.edges} scope={currentScope} warn={warn}
          apply={(delta,index,msg)=>{
            change(delta);
            if(index>=0)review(index,volumeOf(delta.bank.questions[index]));
            say(msg);
          }}/>
        {gaps.length>0&&<details className="qb-gaps"><summary>原文中另有 {gaps.length} 处题号未对上</summary>
          <p>可能是漏题、误识别的编号，或已经手动移除。看过原文再补入，避免重复。</p>
          {gaps.map(o=><details key={o.batch+"-"+o.row}><summary>{displayVolume(volumeOf(pending[o.batch]))} · 第 {o.batch+1} 批 · {o.item!.number}　{o.item!.question.slice(0,40)}</summary>
            <pre>{o.item!.question}{"\n"}{o.item!.answer}</pre><button onClick={()=>recover(o)}>按原文补入这题</button>
          </details>)}
        </details>}
        <div className="qb-review">
          <div className="qb-side" ref={side}>{visible.map(i=><button key={qs[i].id} aria-pressed={i===at} onClick={()=>select(i)}>
            {currentScope===null&&volumes.size>1&&<small>{displayVolume(volumeOf(qs[i]))}</small>}
            <b>{qs[i].number||i+1}　{qs[i].topic||qs[i].question.slice(0,25)||"未填题干"}</b><small>{issues[i].join(" · ")||(reviewed.has(qs[i].id)?"已核对":"已填答案")}</small>
          </button>)}</div>
          {!q?<p>{qs.length?"本组没有待核对题目。":"点「手动加题」录入，或先从原文拆题。"}</p>:<div className="qb-panel" key={q.id}>
            <div className="qb-line">
              <button disabled={!position} onClick={()=>select(visible[position-1])}>上一题</button><strong>{position+1} / {visible.length}</strong>
              <button disabled={position+1===visible.length} onClick={()=>select(visible[position+1])}>下一题</button>
              <span className="qb-grow"/><button onClick={split}>从光标拆开</button>
              <button onClick={()=>void run(splitParts)}>按小问拆分</button>
              <button disabled={visible[position+1]!==at+1||volumeOf(qs[at+1])!==volumeOf(q)} title="只能合并同卷且相邻的题目" onClick={merge}>合并下一题</button>
              <button aria-label="移除当前题" onClick={async()=>{
                if(await ask({title:"从草稿移除当前题？",message:"已安装的版本在确认入库前不变。",action:"移除"})){
                  change({bank:{...bank,questions:qs.filter((_,i)=>i!==at)},pending:relink(pending,[q.id],[])});
                  select(position?visible[position-1]:(visible[1]??1)-1);
                  if(visible.length===1)filter(false);
                }
              }}><Trash2/></button>
            </div>
            {q.source&&<div className="qb-line">出处 {references(q).map((r,i)=><PagePreview key={i} source={r} books={books}/>)}</div>}
            <div className="qb-line">
              <b>{issues[at].join(" · ")||(reviewed.has(q.id)?"本题已核对":"未发现异常提示")}</b><span className="qb-grow"/>
              <button disabled={!q.question.trim()&&!q.picture} onClick={mark}>{reviewed.has(q.id)?"撤销核对":"标为已核对"}</button>
            </div>
            {numbering.has(q.id)&&<NumberingPanel draft={draft} id={q.id} options={numbering.get(q.id)!} run={run}
              apply={(delta,index,msg)=>{change(delta);review(index,volumeOf(delta.bank.questions[index]));say(msg)}}/>}
            {pending.length>0&&<details><summary>{refs?.length?"查看全部批次":"对照试题原文"}</summary>{pending.map((b,i)=><details key={i} open={!refs?.length&&volumeOf(b)===volumeOf(q)}>
              <summary>{displayVolume(volumeOf(b))} · 第 {i+1} 批</summary><pre>{b.raw}</pre>
            </details>)}</details>}
            <div className="qb-volume-row"><label>本题卷名<input aria-label="本题卷名" list="qb-volume-options" placeholder="未分卷" value={q.volume??""} maxLength={60} onChange={e=>{
              view(null);select(at);replace({volume:e.target.value});
            }}/></label>
            <label>题号<input value={q.number} maxLength={60} onChange={e=>replace({number:e.target.value})}/></label>
            <label>考点<input value={q.topic} maxLength={60} onChange={e=>replace({topic:e.target.value})}/></label></div>
            <div className={refs?.length||choices.length?"qb-proof-pair":undefined}>
            {refs?.length||choices.length?<OriginalPanel originals={refs??[]} choices={choices} q={q} replace={replace}/>:null}
            <div>
            <label>题干和选项<textarea ref={text} rows={5} maxLength={6000} value={q.question} onChange={e=>replace({question:e.target.value})}/></label>
            {/\$|\\\(|\\\[/.test(q.question)&&<pre><ProblemText text={q.question}/></pre>}
            <label>参考答案与解析<textarea rows={3} maxLength={6000} value={q.answer} onChange={e=>replace({answer:e.target.value})}/></label>
            </div></div>
            <div className="qb-line">
              <label>模拟分值（可选）<input type="number" aria-label="模拟分值" min="0.5" max="1000" step="0.5" value={q.points??""} onChange={e=>replace({points:e.target.value?Number(e.target.value):undefined})}/></label>
              {q.points&&<button onClick={()=>modify({questions:qs.map(p=>volumeOf(p)===volumeOf(q)&&!p.points?{...p,points:q.points}:p)})}>为本卷未设分值的题填入 {q.points} 分</button>}
            </div>
            {figures(q).map((src,i)=><div className="qb-line" key={i}>
              <img src={src} alt={i?"题图预览 "+(i+1):"题图预览"}/>
              <small>图 {i+1}</small>
              {i>0&&<button onClick={()=>{const list=figures(q);list.splice(i,1);list.splice(i-1,0,src);replace(withFigures(q,list))}}>上移题图</button>}
              <button onClick={()=>replace(withFigures(q,figures(q).filter((_,j)=>j!==i)))}>去掉题图</button>
            </div>)}
            <label className="qb-file">{q.picture?"追加题图":"选择题图"}<input type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e=>{
              const files=Array.from(e.target.files??[]);e.target.value="";
              if(files.length)void run(async()=>{
                const images=figures(q);
                if(files.length+images.length>10)throw Error("每题最多 10 张图。");
                for(const file of files)images.push(await imageData(file));
                const changed=withFigures(q,images);
                savedDraft({...draft,bank:{...bank,questions:qs.map(p=>p===q?changed:p)}});replace(changed);
              });
            }}/></label>
            <label>提示<input value={q.hint} maxLength={1000} onChange={e=>replace({hint:e.target.value})}/></label>
          </div>}
        </div>
      </>}
    </fieldset>
  </div>;
}
