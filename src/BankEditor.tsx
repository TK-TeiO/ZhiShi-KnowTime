import {useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,FilePlus2,LibraryBig,Plus,Sparkles,Trash2} from "lucide-react";
import {askNote} from "./CollectionFiling";
import {NoteServicePicker,useNoteService,destination} from "./NoteServicePicker";
import {ask} from "./PromptHost";
import {checkSecrets} from "./quickIntake";
import {data,prose,type Book,type Run} from "./textbooks";
import {blankProblem,savedDraft,type Problem,type BankDraft,type Batch} from "./questionBank";
import {bankPrompt,flags,localQuestions,makeBatches,pairAnswers,parseReply} from "./bankImport";
import {suggestedSetup,type PracticeIndex} from "./bookPractice";
import {localOnly} from "./excerpts";
import {ProblemText} from "./ProblemText";

type Props={
  questions:PracticeIndex["questions"];journal:PracticeIndex["journal"];
  draft:BankDraft;token:string;books:Book[];commit:()=>Promise<void>;
  update:(d:BankDraft)=>void;back:()=>void;discard:()=>void;
};
const message=(e:unknown)=>e instanceof Error?e.message:"操作失败，请重试。";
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
  const [stage,show]=useState(qs.length&&!pending.some(b=>!b.done)?"校对题目":"导入原文");
  const [at,select]=useState(0),[only,filter]=useState(false);
  const [bookId,choose]=useState(books[0]?.id??""),[from,first]=useState(1),[to,last]=useState(1);
  const [error,warn]=useState(""),[info,say]=useState(""),[busy,lock]=useState(false);
  const [sending,send]=useState(false);
  const [clips,pick]=useState<string[]>([]),[search,find]=useState("");
  const available=useMemo(()=>questions.filter(r=>!localOnly(r.note)),[questions]);
  const heading=useRef<HTMLDivElement>(null);
  useEffect(()=>{heading.current?.scrollIntoView({block:"nearest"})},[stage,error,info]);
  const active=useRef<AbortController|undefined>(undefined);
  const route=useNoteService();
  const text=useRef<HTMLTextAreaElement>(null);
  const book=books.find(b=>b.id===bookId);
  const issues=useMemo(()=>flags(qs),[qs]);
  const todo=pending.filter(p=>!p.done);
  const q=qs[at];
  useEffect(()=>()=>active.current?.abort(),[]);
  function change(delta:Partial<BankDraft>){
    warn("");say("");update({...draft,...delta});
  }
  function modify(fields:Partial<typeof bank>){change({bank:{...bank,...fields}})}
  function replace(delta:Partial<Problem>){
    modify({questions:qs.map((p,i)=>i===at?{...p,...delta}:p)});
  }
  function append(list:Problem[]){
    if(qs.length+list.length>1000)return warn("请将超过 1000 题的内容分库保存。");
    modify({questions:[...qs,...list]});select(qs.length);show("校对题目");filter(false);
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
    try{await work()}catch(e){warn(message(e))}
    finally{lock(false)}
  }
  function addBatches(rows:Batch[],consumeInput=false){
    if(!rows.length)throw Error("没有可读取的文字，请检查原文或先在书架完成索引。");
    if(rows.length+pending.length>1000||[...pending,...rows].reduce((n,v)=>n+v.raw.length,0)>120000)
      throw Error("每次最多整理 12 万字。请先完成这一卷。");
    change({pending:[...pending,...rows],...(consumeInput?{input:""}:{})});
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
  async function process(ai:boolean){
    const batches=pending.slice();
    if(draft.input?.trim())batches.push(...makeBatches(draft.input));
    const left=batches.filter(b=>!b.done);
    if(!left.length)throw Error("请先填入原文。");
    if(batches.length>1000||batches.reduce((s,b)=>s+b.raw.length,0)>120000)throw Error("请分卷处理，每次最多 12 万字。");
    if(ai){
      for(const b of left)checkSecrets(b.raw);
      if(!await ask({title:"发送这些试题给 AI 整理？",subject:destination(route.service),
        message:"只发送待处理的 "+left.length+" 批原文和整理指令，不附单独答案表、个人作答或其他资料。可能产生费用。请核对下方全部原文。",
        detail:<pre className="qb-proof">{left.map(b=>b.raw).join("\n\n")}</pre>,action:"确认发送并整理"}))return;
    }
    const next=[...qs];
    const progress=()=>update({...draft,bank:{...bank,questions:next.slice()},pending:batches.slice(),input:""});
    progress();
    send(ai);
    try{
      for(let i=0;i<batches.length;i++){
        const b=batches[i];
        if(b.done)continue;
        let items:Problem[];
        if(ai){
          const c=new AbortController();
          active.current=c;
          say("正在整理第 "+(i+1)+" / "+batches.length+" 批…");
          try{
            const output=await askNote(bankPrompt(b.raw),route.service,token,c);
            if(c.signal.aborted)throw Error();
            items=parseReply(output,b);
            for(const item of items)checkSecrets(JSON.stringify(item));
          }catch{throw Error((c.signal.aborted?"已停止或请求超时。":"第 "+(i+1)+" 批未取得可用结果。")+"已完成的批次保留，可重试剩余批次或改用本地拆题。")}
        }else items=localQuestions(b);
        if(next.length+items.length>1000)throw Error("题库已满，请先保存现有题目。");
        next.push(...items);batches[i]={...b,done:true};
        if(ai)progress();
      }
      if(!ai)progress();
      show("校对题目");select(qs.length);filter(false);
      say("整理出 "+(next.length-qs.length)+" 道题。请对照原题检查公式、题号、选项和答案。");
    }finally{active.current=undefined;send(false)}
  }
  function pair(){
    const {next,count,skipped}=pairAnswers(qs,answers);
    modify({questions:next});show("校对题目");
    say("按唯一题号匹配 "+count+" 题，未匹配 "+skipped+" 条。请核对结果。已有答案不会覆盖。");
  }
  function split(){
    const pos=text.current?.selectionStart??0;
    if(!pos||pos>=q.question.length)return warn("先在题干中点一下要拆开的位置。");
    if(qs.length>=1000)return warn("题库已满。");
    const list=qs.slice();
    list.splice(at,1,{...q,question:q.question.slice(0,pos).trim()},
      {...blankProblem(),source:q.source,question:q.question.slice(pos).trim(),ai:q.ai});
    modify({questions:list});select(at+1);filter(false);say("已拆分。原答案和题图保留在前一题，请核对。");
  }
  function merge(){
    const b=qs[at+1];
    if(!b)return;
    if(q.picture&&b.picture)return warn("两题都有图片，请先单独保存或调整图片。");
    const join=(a:string,b:string)=>[a,b].filter(Boolean).join("\n");
    const list=qs.slice();
    list.splice(at,2,{...q,question:join(q.question,b.question),answer:join(q.answer,b.answer),hint:join(q.hint,b.hint),
      ai:q.ai||b.ai,picture:q.picture||b.picture,source:q.source||b.source});
    try{savedDraft({...draft,bank:{...bank,questions:list}});modify({questions:list});say("已合并。保留首个出处，请核对题号、考点和答案。")}
    catch(e){warn(message(e))}
  }
  const remaining=todo.reduce((n,b)=>n+b.raw.length,0)+(draft.input?.trim().length||0);
  return <div className="qb-editor">
    <div className="qb-line" ref={heading}>
      <button disabled={busy} onClick={back}><ArrowLeft/>保留草稿并返回</button>
      <span className="qb-grow"/><small>当前 {qs.length} 题 · 本机草稿</small>
      <button disabled={busy} onClick={discard}>放弃草稿</button>
      <button className="tb-cta" disabled={busy||!qs.length} onClick={()=>void run(commit)}>确认入库</button>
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
      <div className="qb-line qb-nav">{["导入原文","校对题目"].map((s,i)=><button key={s} aria-pressed={stage===s} onClick={()=>show(s)}>{i+1}　{s}</button>)}
        <span className="qb-grow"/><button onClick={()=>append([blankProblem()])}><Plus/>手动加题</button>
      </div>
      {stage==="导入原文"?<div className="qb-two">
        <div className="qb-panel">
          <h3>试卷或题目文字</h3>
          <p>支持「1.」「第 2 题」等行首题号。题干下一行的「答案：」可自动分开。原文只留在整理草稿里。</p>
          <textarea aria-label="试题原文" value={draft.input??""} maxLength={120000} rows={7} placeholder={"1. 请写下题目\nA. 选项一　B. 选项二\n答案：A\n2. 第二道题…"} onChange={e=>change({input:e.target.value})}/>
          <div className="qb-line"><label className="qb-file"><FilePlus2/>追加 TXT / MD<input type="file" aria-label="选择试题文件" accept=".txt,.md,.markdown" onChange={e=>{
            const file=e.target.files?.[0];e.target.value="";if(file)void run(()=>readFile(file,false));
          }}/></label>
          {!!draft.input?.trim()&&<button onClick={()=>void run(async()=>addBatches(makeBatches(draft.input!),true))}>加入待处理</button>}</div>
          {pending.map((b,i)=><details key={i}><summary>第 {i+1} 批 · {b.done?"已处理":"待处理"} · {b.ref?.label||b.raw.length+" 字"}</summary>
            <pre>{b.raw}</pre>
            {!b.done&&<button onClick={()=>change({pending:pending.filter((_,j)=>i!==j)})}>移除这批</button>}
          </details>)}
          {!!available.length&&<details><summary>从「我的题集」选择 · {available.length} 题</summary>
            <p>取本计划题干、题号、考点和首个出处。不会自动带入笔记解答、题图、手写和个人作答。入库前请核对文字。</p>
            <input type="search" aria-label="查找已有摘题" value={search} onChange={e=>find(e.target.value)} placeholder="按标题筛选，最多显示 40 项"/>
            <div className="qb-side">{available.filter(r=>r.note.document?.title.toLowerCase().includes(search.trim().toLowerCase())).slice(0,40).map(r=>
              <button key={r.note.id} aria-pressed={clips.includes(r.note.id)} onClick={()=>pick(clips.includes(r.note.id)?clips.filter(s=>s!==r.note.id):[...clips,r.note.id])}>{r.note.document?.title}</button>)}</div>
            <button disabled={!clips.length} onClick={takeClips}>加入所选 {clips.length} 题</button>
          </details>}
          <details open={!!answers}><summary>单独匹配答案表</summary>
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
            <button className="tb-cta" disabled={!remaining} onClick={()=>void run(()=>process(false))}>本地拆题</button>
            <hr/><NoteServicePicker route={route} label="整理服务" disabled={busy}/>
            <p>AI 只处理原文文字，请先核对发送范围。实际费用由所选服务计算。</p>
            <button className="qb-ai" disabled={!remaining||!!route.issue} onClick={()=>void run(()=>process(true))}><Sparkles/>预览 AI 整理</button>
          </div>
        </div>
      </div>:<>
        <div className="qb-line">
          <button aria-pressed={only} onClick={()=>filter(!only)}>只看待核对 · {issues.filter(row=>row.length).length}</button>
          {answers.trim()&&<button disabled={!qs.length} onClick={pair}>按题号匹配</button>}
          <small>共 {qs.length} 题，{qs.filter(p=>!!p.answer.trim()).length} 题有答案。可保留无答案题自评。</small>
        </div>
        <div className="qb-review">
          <div className="qb-side">{qs.map((item,i)=>only&&!issues[i].length?null:<button key={item.id} aria-pressed={i===at} onClick={()=>select(i)}>
            <b>{item.number||i+1}　{item.topic||item.question.slice(0,25)||"未填题干"}</b><small>{issues[i].join(" · ")||"已填答案"}</small>
          </button>)}</div>
          {!q?<p>点「手动加题」录入，或先从原文拆题。</p>:<div className="qb-panel" key={q.id}>
            <div className="qb-line">
              <button disabled={!at} onClick={()=>select(at-1)}>上一题</button><strong>{at+1} / {qs.length}</strong>
              <button disabled={at+1===qs.length} onClick={()=>select(at+1)}>下一题</button>
              <span className="qb-grow"/><button onClick={split}>从光标拆开</button><button disabled={!qs[at+1]} onClick={merge}>合并下一题</button>
              <button aria-label="移除当前题" onClick={async()=>{
                if(await ask({title:"从草稿移除当前题？",message:"已安装的版本在确认入库前不变。",action:"移除"})){
                  modify({questions:qs.filter((_,i)=>i!==at)});select(Math.max(0,at-1));
                }
              }}><Trash2/></button>
            </div>
            {q.source&&<p>来自 {q.source.label}</p>}
            {pending.length>0&&<details><summary>对照试题原文</summary>{pending.map((b,i)=><pre key={i}>{b.raw}</pre>)}</details>}
            <div className="qb-two"><label>题号<input value={q.number} maxLength={60} onChange={e=>replace({number:e.target.value})}/></label>
            <label>考点<input value={q.topic} maxLength={60} onChange={e=>replace({topic:e.target.value})}/></label></div>
            <label>题干和选项<textarea ref={text} rows={5} maxLength={6000} value={q.question} onChange={e=>replace({question:e.target.value})}/></label>
            {/\$|\\\(|\\\[/.test(q.question)&&<pre><ProblemText text={q.question}/></pre>}
            {q.picture&&<><img src={q.picture} alt="题图预览"/><button onClick={()=>replace({picture:undefined})}>去掉题图</button></>}
            <label className="qb-file">选择题图<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
              const file=e.target.files?.[0];e.target.value="";
              if(file)void run(async()=>{
                const picture=await imageData(file);
                savedDraft({...draft,bank:{...bank,questions:qs.map(p=>p===q?{...q,picture}:p)}});replace({picture});
              });
            }}/></label>
            <label>提示<input value={q.hint} maxLength={1000} onChange={e=>replace({hint:e.target.value})}/></label>
            <label>参考答案与解析<textarea rows={3} maxLength={6000} value={q.answer} onChange={e=>replace({answer:e.target.value})}/></label>
          </div>}
        </div>
      </>}
    </fieldset>
  </div>;
}
