import {openBank} from "./bankStorage";
import {useBank} from "./useBanks";
import {useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,BookOpen,Check,ChevronRight,Download,FileInput,FolderOpen,LibraryBig,Plus,Search,Shuffle} from "lucide-react";
import {call} from "./model";
import {ask} from "./PromptHost";
import {checkSecrets} from "./quickIntake";
import {latestTrial,readyToReview,type PracticeIndex,type PracticeProps} from "./bookPractice";
import {BankPaper} from "./BankPaper";
import {makePaper,topicGroups,scoreLabel,type Paper,type Report,type ExamPatch} from "./bankExam";
import {BankReview} from "./BankReview";
import {type Book} from "./textbooks";
import {bankFile,blankBank,changes,install,limit,parseBank,problemKey,savedBank,type Bank,type BankEntry,type BankDraft,type BankChanges} from "./questionBank";
import {example,sourceMap} from "./bankImport";
import {BankEditor} from "./BankEditor";
import {reviewedEdition} from "./bankProgress";
import {BankPreview} from "./BankPreview";
import {addSubject,subjectOf,subjects} from "./pastSubject";
import {PastPaperPicker} from "./PastPaperPicker";
import {ProblemText} from "./ProblemText";
import {verifyBankImages} from "./bankImages";
import {collectVolumes,extractVolume,volumeList} from "./bankVolumes";
import "./banks.css";

export type BankProps={
  banks?:BankEntry[];bankDraft?:BankDraft;token:string;updateBank:(change:BankChanges&ExamPatch)=>void;
  papers?:Paper[];reports?:Report[];parkedBanks?:BankDraft[];
};
type Props=BankProps&PracticeIndex&PracticeProps&{mastery:React.ReactNode;books:Book[];locked:boolean;initialPreview?:Bank;onExam:(active:boolean)=>void};
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
const countAnswers=(b:Bank)=>b.questions.filter(q=>q.answer.trim()).length;
function short(b:BankEntry){
  if("indexed" in b&&b.pending)return "目录待整理 · 可打开";
  const n="indexed" in b?b.volumes:volumeList(b).length;
  return [b.author||"未署名",b.year,n>1?n+" 卷":"",b.questions.length+" 题",("indexed" in b?b.answers:countAnswers(b))+" 份答案","第 "+b.edition+" 版"].filter(Boolean).join(" · ");
}
async function download(bank:Bank){
  for(const value of [bank.id,bank.title,bank.author,bank.revisionNote])if(value)checkSecrets(value);
  for(const q of bank.questions){
    for(const value of [q.id,q.volume,q.number,q.topic,q.question,q.hint,q.answer])if(value)checkSecrets(value);
  }
  const raw=bankFile(bank);
  await verifyBankImages(bank);
  const url=URL.createObjectURL(new Blob([raw],{type:"application/octet-stream"}));
  const a=document.createElement("a");
  a.download=(bank.title.replace(/[\\/:*?"<>|]/g," ").trim().slice(0,80)||"知时题库")+".zqb";
  a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function randomSample(ids:string[],count:number){
  const next=ids.slice();
  for(let i=next.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [next[i],next[j]]=[next[j],next[i]];
  }
  return next.slice(0,count);
}
export function BankLibrary({mastery,banks=[],bankDraft,updateBank,token,books,journal,begin,bookName,today,locked,bookId,records,
  papers=[],reports=[],parkedBanks=[],questions,initialPreview,onExam}:Props){
  const [id,open]=useState(""),[editing,edit]=useState(false);
  const [incoming,preview]=useState<Bank|undefined>(initialPreview),[url,link]=useState("");
  const [busy,lock]=useState(false),[problem,warn]=useState(""),[notice,say]=useState("");
  const [query,find]=useState(""),[filter,pick]=useState("全部"),[max,more]=useState(30),[count,amount]=useState(5);
  const [bundle,setBundle]=useState<Bank[]>([]);
  const [expandedSubject,expandSubject]=useState("");
  const grouped=useMemo(()=>{
    const groups=new Map<string,BankEntry[]>();
    for(const b of banks){
      const key=subjectOf(b);
      if(!key)continue;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key)!.push(b);
    }
    for(const group of groups.values())group.sort((a,b)=>Number(b.year)-Number(a.year));
    return groups;
  },[banks]);
  const wanted=editing?bankDraft?.bank.id:incoming?.id??id;
  const opened=useBank(banks.find(b=>b.id===wanted));
  const bank=id===wanted?opened.bank:undefined;
  const [topic,setTopic]=useState(""),[exam,enter]=useState(false),[config,configure]=useState(false);
  const [minutes,time]=useState(30),[random,shuffle]=useState(false);
  const paper=papers.find(p=>p.bankId===id&&p.bookId===bookId);
  const answering=!!(bank&&exam&&paper&&!paper.submitted);
  useLayoutEffect(()=>{
    onExam(answering);
    return ()=>onExam(false);
  },[answering,onExam]);
  const history=reports.filter(r=>r.bankId===id&&r.bookId===bookId);
  const inUse=(bid:string)=>papers.some(p=>p.bankId===bid);
  const hasDraft=(bid:string)=>bankDraft?.bank.id===bid||parkedBanks.some(d=>d.bank.id===bid);
  function activate(draft?:BankDraft){
    const rest=parkedBanks.filter(d=>d.bank.id!==draft?.bank.id);
    updateBank({bankDraft:draft,parkedBanks:bankDraft?[bankDraft,...rest]:rest});
    chooseBanks(null);clear();edit(!!draft);
  }
  const old=incoming&&opened.bank;
  const [volume,chooseVolume]=useState<string|null>(null),[selection,chooseBanks]=useState<string[]|null>(null);
  const volumes=useMemo(()=>bank?volumeList(bank):[],[bank]);
  const rollback=!!old&&old.previous===incoming&&!!incoming;
  const blocked=old&&(inUse(old.id)?"该题库还有未结束的模拟，结束后才可替换。":
    hasDraft(old.id)?"这份题库仍有草稿，请先完成或放弃整理。":"")||"";
  const rows=useMemo(()=>bank?.questions.map((q,i)=>{
    const key=problemKey(bank,q);
    const record=journal.get(key),latest=latestTrial(record);
    return {q,i,key,latest,record,draft:!!record?.draft,due:readyToReview(record,today)};
  })??[],[bank,journal,today]);
  const scoped=useMemo(()=>volume===null?rows:rows.filter(({q})=>(q.volume??"")===volume),[volume,rows]);
  const groups=useMemo(()=>topicGroups(scoped),[scoped]);
  const visible=scoped.filter(({q,draft,due,latest})=>
    (!topic||(q.topic.trim()||"未标考点")===topic)&&
    [q.volume,q.number,q.topic,q.question].join(" ").toLowerCase().includes(query.trim().toLowerCase())&&
    (filter==="全部"||filter==="未做"&&!latest||filter==="待巩固"&&latest&&latest.rating!=="独立完成"||
     filter==="到期"&&due||filter==="有草稿"&&draft||filter==="无答案"&&!q.answer.trim()));
  const ids=visible.map(r=>r.key);
  const sample=Math.min(ids.length,Math.max(0,Math.floor(count)));
  function clear(){warn("");say("")}
  function go(value=""){
    setTopic("");enter(false);configure(false);chooseVolume(null);chooseBanks(null);
    open(value);edit(false);preview(undefined);setBundle([]);clear();pick("全部");find("");more(30);
  }
  const mergeRequest=useRef(0);
  useLayoutEffect(()=>()=>{mergeRequest.current++},[selection,id,bankDraft,incoming,editing]);
  async function combine(){
    if(!selection||bankDraft||busy)return;
    const request=++mergeRequest.current;
    lock(true);
    try{
      const chosen:Bank[]=[];
      for(const id of selection){
        chosen.push(await openBank(banks.find(b=>b.id===id)!));
        if(request!==mergeRequest.current)return;
      }
      const bank=collectVolumes(chosen);
      updateBank({bankDraft:{bank,pending:[],answers:""}});chooseBanks(null);clear();edit(true);
    }catch(e){if(request===mergeRequest.current)warn(errorText(e))}finally{lock(false)}
  }
  function create(b?:Bank){
    clear();
    const parked=b&&parkedBanks.find(d=>d.bank.id===b.id);
    activate(parked??{bank:b?{...b,previous:undefined,revisionNote:undefined,edition:b.edition+1}:blankBank(),pending:[],answers:"",origin:b?.id});
  }
  async function commit(partial=false){
    if(!bankDraft)return;
    if(bankDraft.corrections?.length)throw Error("还有待处理的纠错单，请采纳或略过后再入库。");
    if(inUse(bankDraft.bank.id))throw Error("还有未结束的模拟。请先在对应计划中交卷并完成自评，或放弃模拟。");
    if(partial){
      const prior=opened.bank;
      const {edition,working,chosen,diff}=reviewedEdition(bankDraft,prior);
      await verifyBankImages(edition);
      if(!await ask({title:"先将已核对的题目入库？",subject:edition.title+" · 第 "+edition.edition+" 版",
        message:"新增 "+diff.added+" 题，更新 "+diff.edited+" 题，本版共 "+edition.questions.length+" 题。题库名称、署名与版本说明随本版保存。其余题目的修改、未处理原文和答案表留在完整草稿里。"+(prior?"已安装的未核对题仍沿用上一版。只保留最近一版供回退。":""),
        detail:<pre className="qb-proof">{chosen.map(q=>(q.volume||"未分卷")+" · "+(q.number||"未编号")+"　"+(q.question.slice(0,64)||"题图")).join("\n")}</pre>,
        action:"入库并保留草稿"}))return;
      updateBank({questionBanks:install(banks,edition,prior),bankDraft:working});
      go(edition.id);say("已可练习。点「继续整理」可回到完整草稿。");return;
    }
    const next=savedBank(bankDraft.bank);
    await verifyBankImages(next);
    const remaining=bankDraft.pending.some(b=>!b.done)||bankDraft.input?.trim();
    if(remaining)throw Error("还有未处理的原文，请先拆题或移除待处理内容。");
    const previous=opened.bank;
    const {missing:gaps,edges}=sourceMap(bankDraft.pending);
    if(edges.some(e=>!e.joined&&bankDraft.pending[e.batch].edge!=="skip"))
      throw Error("还有页首文字待核对。请到「校对题目」选择接续、独立成题或略过。");
    if(gaps.length&&!await ask({title:"还有 "+gaps.length+" 处原题号未对上",subject:next.title,
      message:"可能漏了题，也可能是误识别的编号或手动删去的题。返回校对题目可逐条补入。继续入库会清除未保留的原文。",action:"略过并继续入库"}))return;
    if(bankDraft.answers.trim()&&!await ask({title:"已核对单独的答案表？",subject:"已填答案 "+countAnswers(next)+" / "+next.questions.length+" 题",
      message:"只保存已填到题目中的答案。尚未匹配的内容和原文草稿将清除。",action:"已核对，继续入库"}))return;
    if(previous){
      const diff=changes(previous,next);
      if(!await ask({title:"更新这份题库？",subject:next.title,
        message:"新增 "+diff.added+" 道，修改 "+diff.edited+" 道，移除 "+diff.removed+" 道。题干、答案或图片变化后重新计算进度，旧作答保留。可切回本次修改前的版本，更早的版本请另存文件。",action:"应用更新"}))return;
    }
    updateBank({questionBanks:install(banks,next,previous),bankDraft:undefined});
    go(next.id);say("已加入我的题库。可直接练习，或导出给其他人。");
  }
  async function discard(){
    if(await ask({title:"放弃这份整理草稿？",message:"会清除草稿里的原文、已整理的题目和修改，不影响已安装的题库。",action:"放弃整理",danger:true})){
      updateBank({bankDraft:undefined});go();
    }
  }
  async function read(file?:File){
    clear();lock(true);
    try{
      if(file&&file.size>limit)throw Error("请选择 16 MiB 以内的知时题库。");
      const raw=file?new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()):
        await call<string>("download_question_bank",{address:url.trim()});
      const bank=parseBank(raw);
      await verifyBankImages(bank);
      preview(bank);link("");
    }catch(e){warn(e instanceof TypeError?"文件无法读取，请选择 .zqb 题库。":errorText(e))}
    finally{lock(false)}
  }
  async function share(b:Bank){
    clear();
    if(!await ask({title:"导出可分享的题库？",subject:b.title,
      message:"包含全部 "+b.questions.length+" 道题的题干、题图、提示、答案、考点、卷名、版本说明和署名。请确认内容允许分享，文字和图片里没有隐私。不含原始试卷、作答、手写或账号配置。",
      action:"导出题库"}))return;
    try{await download(b);say("已请求保存 .zqb 文件，请查看下载位置。")}catch(e){warn(errorText(e))}
  }
  function acceptSubject(){
    if(locked||busy)return;
    try{
      const next=addSubject(banks,bundle,id=>hasDraft(id)||inUse(id));
      const key=subjectOf(bundle[0]);
      updateBank({questionBanks:next});
      go();expandSubject(key);
      say(subjects[key]+" 已加入 "+bundle.length+" 个年份，可按年离线练习。");
    }catch(e){warn(errorText(e))}
  }
  function accept(next:Bank){
    if(inUse(next.id))return warn("该题库有未完成的模拟，请先结束模拟或另存副本。");
    if(hasDraft(next.id))return warn("该题库仍有草稿，请先完成或放弃整理。");
    try{
      const previous=old?.id===next.id?old:undefined;
      if(previous&&!rollback){
        const known=new Map(previous.questions.map(q=>[problemKey(previous,q),{source:q.source,extraRefs:q.extraRefs}]));
        next={...next,questions:next.questions.map(q=>({...q,...known.get(problemKey(next,q))}))};
      }
      updateBank({questionBanks:install(banks,next,previous)});go(next.id);
      say(rollback?"已切回第 "+next.edition+" 版。可再次切换版本。":"题库已安装到本机，可以离线练习。");
    }catch(e){warn(errorText(e))}
  }
  async function remove(b:Bank){
    if(await ask({title:"移除这份题库？",subject:b.title,message:"当前题库和本机保留的上一版将一起移除，请先导出需要的版本。保留已有作答和周历时段，重装同一份题库可恢复未改题目的关联。",action:"确认移除",danger:true})){
      updateBank({questionBanks:banks.filter(x=>x.id!==b.id)});go();
    }
  }
  function play(list:string[]){if(list.length)begin(list[0],list.slice(1))}
  function startPaper(){
    if(!bank||paper)return;
    try{
      const sheet=makePaper(bank,bookId,random?randomSample(ids,sample):ids,minutes);
      updateBank({bankPapers:[sheet,...papers]});enter(true);configure(false);clear();
    }catch(e){warn(errorText(e))}
  }
  if(opened.loading)return <div className="qb"><button onClick={()=>go()}><ArrowLeft/>全部题库</button>
    {opened.error?<p role="alert">无法读取这份题库 · {opened.error} <button onClick={opened.retry}>重试</button></p>:<p role="status">正在打开题库…</p>}</div>;
  if(bank&&exam&&paper)return <div className="qb"><BankPaper token={token} paper={paper} bank={bank} records={records} papers={papers} reports={reports}
    update={updateBank} bookName={bookName} close={()=>enter(false)}/></div>;
  return <div className="qb">
    {notice&&<p role="status">{notice}</p>}{problem&&<p role="alert">{problem}</p>}
    {editing&&bankDraft?<BankEditor draft={bankDraft} books={books} questions={questions} journal={journal} token={token} commit={commit}
      update={bankDraft=>updateBank({bankDraft})} discard={()=>void discard()} back={()=>go()}/>:
    incoming?<div>
      {!!bundle.length&&<div className="qb-panel">
        <h3>{subjects[subjectOf(incoming)]} · 整科安装</h3>
        <p>本次新增 {bundle.length} 个年份，共 {bundle.reduce((n,b)=>n+b.questions.length,0)} 个练习条目。切换年份只影响预览，确认后一次安装全部新增年份。</p>
        <label>按年预览<select aria-label="按年预览" value={incoming.id} onChange={e=>preview(bundle.find(b=>b.id===e.target.value))}>
          {bundle.map(b=><option key={b.id} value={b.id}>{b.title} · {b.questions.length} 题</option>)}
        </select></label>
      </div>}
      <BankPreview key={incoming.id} bank={incoming} old={old} journal={journal} blocked={bundle.length&&locked?"请等待当前操作完成。":blocked} rollback={rollback}
      subjectCount={bundle.length||undefined}
      back={()=>go(rollback?id:"")} accept={bundle.length?acceptSubject:accept} share={share}/>
    </div>:bank?<>
      <div className="qb-line">
        <button onClick={()=>go()}><ArrowLeft/>全部题库</button>
        <span className="qb-grow"/>
        {bank.previous&&<button onClick={()=>{clear();preview(bank.previous)}}>切换版本</button>}
        <button onClick={()=>bankDraft?.bank.id===bank.id?edit(true):create(bank)}>{hasDraft(bank.id)?"继续整理":"编辑题库"}</button>
        <button onClick={()=>void share(bank)}><Download/>导出分享</button>
        <button disabled={hasDraft(bank.id)||inUse(bank.id)} onClick={()=>void remove(bank)}>移除题库</button>
      </div>
      <h2>{bank.title}</h2><p>{short(bank)}</p>
      {bank.revisionNote&&<p>版本说明　{bank.revisionNote}</p>}
      <details className="qb-help"><summary>如何提交或处理纠错？</summary>
        <p>练习中点「核对答案 → 反馈这道题」，导出 .zqc 纠错单，自己发给整理者。题库整理者点「编辑题库 → 导入纠错单」逐条核对，确认入库后再导出新版。</p>
      </details>
      {volumes.some(v=>v.name)&&<div className="qb-line qb-volumes">
        <label>按卷练习
          <select aria-label="按卷练习" value={volume===null?"":volumes.findIndex(v=>v.name===volume)} onChange={e=>{
            chooseVolume(e.target.value===""?null:volumes[+e.target.value].name);
            setTopic("");find("");pick("全部");more(30);configure(false);
          }}>
            <option value="">全部试卷 · {rows.length} 题</option>
            {volumes.map((v,i)=><option key={v.name} value={i}>{v.name||"未分卷"} · {v.total} 题 · {v.answered} 份答案</option>)}
          </select>
        </label>
        {volumes.length>1&&volume!==null&&<button onClick={()=>void share(extractVolume(bank,volume))}><Download/>单独导出本卷</button>}
      </div>}
      <div className="qb-banner">
        <div><strong>{bookName} · {volume!==null&&(volume||"未分卷")+" · "}已练 {scoped.filter(r=>r.latest).length} / {scoped.length} 题</strong>
          <p>按本计划最近一次自评统计，{scoped.filter(r=>r.latest?.rating==="独立完成").length} 题独立完成。</p></div>
        <div className="qb-line">
          <input type="number" aria-label="抽题数量" min={1} max={Math.max(1,ids.length)} value={sample||""} onChange={e=>amount(+e.target.value)}/>
          <button disabled={!ids.length||!Number.isInteger(count)||count<1} onClick={()=>play(randomSample(ids,count))}><Shuffle/>随机练 {Math.min(ids.length,Math.max(0,Math.floor(count)))} 题</button>
          <button disabled={!ids.length} className="tb-cta" onClick={()=>play(ids)}>顺序练习</button>
          {paper?<button className="tb-cta" onClick={()=>enter(true)}>{paper.submitted?"继续核对":"继续模拟"}</button>:
            <button disabled={!ids.length} aria-pressed={config} onClick={()=>configure(!config)}>限时模拟</button>}
        </div>
      </div>
      {config&&!paper&&<div className="qb-panel">
        <h3>用筛选结果组卷</h3>
        <div className="qb-line qb-pages">
          <button aria-pressed={!random} onClick={()=>shuffle(false)}>全部 {ids.length} 题</button>
          <button aria-pressed={random} onClick={()=>shuffle(true)}>随机抽题</button>
          {random&&<label>题数<input type="number" min={1} max={Math.min(ids.length,200)} value={sample||""} onChange={e=>amount(+e.target.value)}/></label>}
          <label>时长（分钟）<input type="number" min={1} max={360} value={minutes||""} onChange={e=>time(+e.target.value)}/></label>
          <button className="tb-cta" disabled={!ids.length||random&&(!Number.isInteger(count)||!sample)} onClick={startPaper}>开始模拟</button>
        </div>
        <p>最多 200 题，支持文字与多页手写，退出期间继续计时。交卷后对照答案自评。已设分值的题按半分给分，未答计零分，未设分值的题只计自评。</p>
      </div>}
      {inUse(id)&&!paper&&<p>其他计划书有未完成的模拟，请先结束再更新或移除本题库。</p>}
      {!!history.length&&<details><summary>模拟记录 · {history.length} 场　最近一次独立完成 {history[0].independent} / {history[0].total} 题{scoreLabel(history[0])}</summary>
        {history.map(r=><p key={r.id}>{r.title}　{r.day}　用时 {Math.floor(r.seconds/60)} 分 {r.seconds%60} 秒 · 共 {r.total} 题 · 独立 {r.independent} · 借助提示 {r.helped} · 重练 {r.retry} · 未答 {r.blank}{scoreLabel(r)}</p>)}
      </details>}
      <BankReview key={JSON.stringify([bookId,id,volume])} rows={scoped} today={today} play={play} topic={topic} focus={name=>{setTopic(name);pick("全部");find("");more(30)}}/>
      <details><summary>考点进度 · {groups.length} 组</summary>
        <p>按本计划最近一次自评汇总，进度条表示独立完成题数占本组总题数的比例。点击考点筛题。</p>
        <div className="qb-topics">{groups.map(g=><button key={g.topic} aria-pressed={topic===g.topic} onClick={()=>{
          setTopic(topic===g.topic?"":g.topic);pick("全部");find("");more(30);
        }}><b>{g.topic}</b><progress value={g.independent} max={g.total}/><small>独立 {g.independent}/{g.total} · 待巩固 {g.tried-g.independent} · 未做 {g.total-g.tried}</small></button>)}</div>
      </details>
      <div className="qb-line qb-filters">
        {topic&&<button onClick={()=>setTopic("")}>{topic} ×</button>}
        <label><Search/><input type="search" placeholder="搜题号、考点和题干" aria-label="库内找题" value={query} onChange={e=>{find(e.target.value);more(30)}}/></label>
        {["全部","未做","待巩固","到期","有草稿","无答案"].map(name=><button key={name} aria-pressed={filter===name} onClick={()=>{pick(name);more(30)}}>{name}</button>)}
        <small>{ids.length} 题</small>
      </div>
      {visible.slice(0,max).map(({q,key,i,latest,draft,due})=><button className="qb-problem" key={key} onClick={()=>play([key])}>
        <span>{q.number||i+1}</span><b>{volume===null&&q.volume&&<small>{q.volume}</small>}{q.topic||"综合"}</b><span><ProblemText text={q.question||"图片题"}/></span>
        <small>{draft?"继续作答":due?"到期重练":latest?.rating||"未做"}</small><ChevronRight/></button>)}
      {max<ids.length&&<button onClick={()=>more(max+30)}>再看 30 题</button>}
      {!ids.length&&<p>当前筛选下没有题目。</p>}
    </>:<>
      {mastery}
      <div className="qb-line qb-heading">
        <h3>我的题库　<small>{banks.length} 份</small></h3><span className="qb-grow"/>
        {banks.length>1&&!bankDraft&&<button disabled={busy||locked} aria-pressed={!!selection} onClick={()=>{clear();chooseBanks(selection?null:[])}}>合订题库</button>}
        <label className="qb-file"><FileInput/>导入题库<input type="file" disabled={busy||locked} aria-label="导入题库文件" accept=".zqb,.json" onChange={e=>{
          const f=e.target.files?.[0];e.target.value="";if(f)void read(f);
        }}/></label>
        <button className="tb-cta" disabled={busy||locked} onClick={()=>bankDraft?edit(true):create()}><Plus/>{bankDraft?"继续整理":"创建题库"}</button>
      </div>
      {selection&&<div className="qb-panel">
        <h3>按选择顺序合为一套新题库</h3>
        <p>用题库名区分各卷。只复制可分享的题目，原库和个人进度保持独立。入库前请核对署名和卷名。</p>
        <div className="qb-line">{banks.map(b=><button key={b.id} aria-pressed={selection.includes(b.id)} onClick={()=>{
          clear();chooseBanks(selection.includes(b.id)?selection.filter(id=>id!==b.id):[...selection,b.id]);
        }}>{selection.includes(b.id)?(selection.indexOf(b.id)+1)+" · ":""}{b.title}（{b.questions.length} 题）</button>)}</div>
        <div className="qb-line"><button className="tb-cta" disabled={busy||selection.length<2} onClick={combine}>生成合订草稿</button>
          <button onClick={()=>{clear();chooseBanks(null)}}>取消合订</button></div>
      </div>}
      {bankDraft&&<div className="qb-banner"><div><strong>整理草稿 · {bankDraft.bank.title||"未命名"}</strong><p>已整理 {bankDraft.bank.questions.length} 道，已核对 {bankDraft.reviewed?.length??0} 道，待处理 {bankDraft.pending.filter(b=>!b.done).length} 批。{bankDraft.pending.some(b=>b.failed)&&"含整理失败的批次，可单独重试。"}原文与修改保存在本机。</p></div>
        <div className="qb-line"><button onClick={()=>activate()}>暂存草稿</button>
          <button onClick={()=>create()}>另建题库</button>
          <button onClick={()=>void discard()}>放弃草稿</button></div></div>}
      {!!parkedBanks.length&&<div className="qb-panel">
        <h3>暂存的题库 · {parkedBanks.length} 份</h3>
        <small>继续其中一份会暂存当前草稿。教材摘录只进入当前草稿。</small>
        {parkedBanks.map(d=><div className="qb-line" key={d.bank.id}>
          <b>{d.bank.title||"未命名"}</b><span>{d.bank.questions.length} 题 · 待整理 {d.pending.filter(b=>!b.done).length+Number(!!d.input?.trim())} 批 · 待核对 {d.corrections?.length??0} 条纠错</span>
          <button onClick={()=>activate(d)}>继续此稿</button>
        </div>)}
      </div>}
      {!banks.length&&!bankDraft&&<div className="qb-banner"><LibraryBig/><div className="qb-grow">
        <strong>从一份试卷开始</strong>
        <p>粘贴试题、选书架页或手动录入。可用本地规则拆题，也可请 AI 整理。已有的教材摘题仍在「我的题集」。</p></div></div>}
      {Array.from(grouped,([key,group])=><details key={key} className="qb-panel" open={expandedSubject===key}
        onToggle={e=>{if(e.currentTarget.open)expandSubject(key);else expandSubject(prev=>prev===key?"":prev)}}>
        <summary style={{cursor:"pointer"}}><strong>{subjects[key]} · 历年真题</strong>　{group.length} 个年份 · {group.reduce((n,b)=>n+b.questions.length,0)} 题
          {group.some(b=>papers.some(p=>p.bankId===b.id&&p.bookId===bookId))?" · 模拟未结束":""}</summary>
        <div className="qb-grid">{group.map(b=><button key={b.id} onClick={()=>go(b.id)}>
          <BookOpen/><span><b>{b.title}</b><small>{b.questions.length} 题{papers.some(p=>p.bankId===b.id&&p.bookId===bookId)?" · 模拟未结束":""}</small></span><ChevronRight/>
        </button>)}</div>
      </details>)}
      <div className="qb-grid">{banks.filter(b=>!subjectOf(b)).map(b=><button key={b.id} onClick={()=>go(b.id)}>
        <BookOpen/><span><b>{b.title}</b><small>{short(b)}{papers.some(p=>p.bankId===b.id&&p.bookId===bookId)?" · 模拟未结束":""}</small></span><ChevronRight/></button>)}</div>
      <h3 className="qb-heading">找题库</h3>
      <PastPaperPicker disabled={busy||locked} banks={banks} preview={pack=>{clear();setBundle(pack);preview(pack[0])}}/>
      <div className="qb-two">
        <div className="qb-panel"><h3>408 · 页面置换与内存管理</h3>
          <p>知时自编 · 5 道题含提示与解析。用它体验完整流程，不计作历年真题。</p>
          <button disabled={busy} onClick={()=>{clear();preview(example)}}><FolderOpen/>预览示例题库</button>
        </div>
        <div className="qb-panel"><h3>从分享链接获取</h3><p>填入公开 HTTPS 的 .zqb 直链。网盘分享页请先下载文件，再点「导入题库」。</p>
          <div className="qb-line"><input type="url" aria-label="题库直链" placeholder="https://…/paper.zqb" value={url} onChange={e=>link(e.target.value)}/>
            <button disabled={busy||!url.trim()} onClick={()=>void read()}><Download/>{busy?"读取中…":"下载并预览"}</button></div>
        </div>
      </div>
    </>}
  </div>;
}
