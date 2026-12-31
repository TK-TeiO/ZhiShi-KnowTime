import {useMemo,useState} from "react";
import {ArrowLeft,BookOpen,Check,ChevronRight,Download,FileInput,FolderOpen,LibraryBig,Plus,Search,Shuffle} from "lucide-react";
import {call} from "./model";
import {ask} from "./PromptHost";
import {checkSecrets} from "./quickIntake";
import {latestTrial,readyToReview,type PracticeIndex,type PracticeProps} from "./bookPractice";
import {BankPaper} from "./BankPaper";
import {makePaper,topicGroups,type Paper,type Report,type ExamPatch} from "./bankExam";
import {type Book} from "./textbooks";
import {bankFile,blankBank,changes,install,limit,parseBank,problemKey,savedBank,type Bank,type BankDraft,type BankChanges} from "./questionBank";
import {example} from "./bankImport";
import {BankEditor} from "./BankEditor";
import "./banks.css";

export type BankProps={
  banks?:Bank[];bankDraft?:BankDraft;token:string;updateBank:(change:BankChanges&ExamPatch)=>void;
  papers?:Paper[];reports?:Report[];
};
type Props=BankProps&PracticeIndex&PracticeProps&{books:Book[];locked:boolean};
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
const countAnswers=(b:Bank)=>b.questions.filter(q=>q.answer.trim()).length;
function short(b:Bank){
  return [b.author||"未署名",b.year,b.questions.length+" 题",countAnswers(b)+" 份答案","第 "+b.edition+" 版"].filter(Boolean).join(" · ");
}
function download(bank:Bank){
  const raw=bankFile(bank);
  checkSecrets(raw);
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
export function BankLibrary({banks=[],bankDraft,updateBank,token,books,journal,begin,bookName,today,locked,bookId,records,
  papers=[],reports=[],questions}:Props){
  const [id,open]=useState(""),[editing,edit]=useState(false);
  const [incoming,preview]=useState<Bank>(),[url,link]=useState("");
  const [busy,lock]=useState(false),[problem,warn]=useState(""),[notice,say]=useState("");
  const [query,find]=useState(""),[filter,pick]=useState("全部"),[max,more]=useState(30),[count,amount]=useState(5);
  const bank=banks.find(b=>b.id===id);
  const [topic,setTopic]=useState(""),[exam,enter]=useState(false),[config,configure]=useState(false);
  const [minutes,time]=useState(30),[random,shuffle]=useState(false);
  const paper=papers.find(p=>p.bankId===id&&p.bookId===bookId);
  const history=reports.filter(r=>r.bankId===id&&r.bookId===bookId);
  const inUse=(bid:string)=>papers.some(p=>p.bankId===bid);
  const old=incoming&&banks.find(b=>b.id===incoming.id);
  const diff=old&&incoming&&changes(old,incoming);
  const rows=useMemo(()=>bank?.questions.map((q,i)=>{
    const key=problemKey(bank,q);
    const record=journal.get(key),latest=latestTrial(record);
    return {q,i,key,latest,draft:!!record?.draft,due:readyToReview(record,today)};
  })??[],[bank,journal,today]);
  const groups=useMemo(()=>topicGroups(rows),[rows]);
  const visible=rows.filter(({q,draft,due,latest})=>
    (!topic||(q.topic.trim()||"未标考点")===topic)&&
    [q.number,q.topic,q.question].join(" ").toLowerCase().includes(query.trim().toLowerCase())&&
    (filter==="全部"||filter==="未做"&&!latest||filter==="待巩固"&&latest&&latest.rating!=="独立完成"||
     filter==="到期"&&due||filter==="有草稿"&&draft||filter==="无答案"&&!q.answer.trim()));
  const ids=visible.map(r=>r.key);
  const sample=Math.min(ids.length,Math.max(0,Math.floor(count)));
  function clear(){warn("");say("")}
  function go(value=""){
    setTopic("");enter(false);configure(false);
    open(value);edit(false);preview(undefined);clear();pick("全部");find("");more(30);
  }
  function create(b?:Bank){
    clear();
    if(bankDraft){warn("有一份整理草稿。请先继续整理或放弃它，再创建另一份。");return}
    updateBank({bankDraft:{bank:b?{...b,edition:b.edition+1}:blankBank(),pending:[],answers:"",origin:b?.id}});
    edit(true);
  }
  async function commit(){
    if(!bankDraft)return;
    if(inUse(bankDraft.bank.id))throw Error("还有未结束的模拟。请先在对应计划中交卷并完成自评，或放弃模拟。");
    const next=savedBank(bankDraft.bank);
    const remaining=bankDraft.pending.some(b=>!b.done)||bankDraft.input?.trim();
    if(remaining)throw Error("还有未处理的原文，请先拆题或移除待处理内容。");
    const previous=banks.find(b=>b.id===next.id);
    if(bankDraft.answers.trim()&&!await ask({title:"已核对单独的答案表？",subject:"已填答案 "+countAnswers(next)+" / "+next.questions.length+" 题",
      message:"只保存已填到题目中的答案。尚未匹配的内容和原文草稿将清除。",action:"已核对，继续入库"}))return;
    if(previous){
      const diff=changes(previous,next);
      if(!await ask({title:"更新这份题库？",subject:next.title,
        message:"新增 "+diff.added+" 道，修改 "+diff.edited+" 道，移除 "+diff.removed+" 道。题干、答案或图片变化后重新计算进度，旧作答保留。",action:"应用更新"}))return;
    }
    updateBank({questionBanks:install(banks,next),bankDraft:undefined});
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
      preview(bank);link("");
    }catch(e){warn(e instanceof TypeError?"文件无法读取，请选择 .zqb 题库。":errorText(e))}
    finally{lock(false)}
  }
  async function share(b:Bank){
    clear();
    if(!await ask({title:"导出可分享的题库？",subject:b.title,
      message:"包含全部 "+b.questions.length+" 道题的题干、题图、提示、答案、考点和署名。请确认内容允许分享，文字和图片里没有隐私。不含原始试卷、作答、手写或账号配置。",
      action:"导出题库"}))return;
    try{download(b);say("已请求保存 .zqb 文件，请查看下载位置。")}catch(e){warn(errorText(e))}
  }
  function accept(next:Bank){
    if(inUse(next.id))return warn("该题库有未完成的模拟，请先结束模拟或另存副本。");
    if(bankDraft?.bank.id===next.id)return warn("该题库正在编辑，请先完成或放弃整理。");
    try{
      const previous=banks.find(b=>b.id===next.id);
      if(previous){
        const known=new Map(previous.questions.map(q=>[problemKey(previous,q),q.source]));
        next={...next,questions:next.questions.map(q=>({...q,source:known.get(problemKey(next,q))}))};
      }
      updateBank({questionBanks:install(banks,next)});go(next.id);
      say("题库已安装到本机，可以离线练习。");
    }catch(e){warn(errorText(e))}
  }
  async function remove(b:Bank){
    if(await ask({title:"移除这份题库？",subject:b.title,message:"题库内容将从本机移除，请先导出自建题库。保留已有作答和周历时段，重装同一份题库可恢复未改题目的关联。",action:"确认移除",danger:true})){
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
  if(bank&&exam&&paper)return <div className="qb"><BankPaper paper={paper} bank={bank} records={records} papers={papers} reports={reports}
    update={updateBank} bookName={bookName} close={()=>enter(false)}/></div>;
  return <div className="qb">
    {notice&&<p role="status">{notice}</p>}{problem&&<p role="alert">{problem}</p>}
    {editing&&bankDraft?<BankEditor draft={bankDraft} books={books} questions={questions} journal={journal} token={token} commit={commit}
      update={bankDraft=>updateBank({bankDraft})} discard={()=>void discard()} back={()=>go()}/>:
    incoming?<div className="qb-panel">
      <div className="qb-line"><button onClick={()=>go()}><ArrowLeft/>返回题库</button><strong>安装前预览</strong></div>
      <h2>{incoming.title}</h2><p>{short(incoming)} · {incoming.questions.filter(q=>q.picture).length} 张题图</p>
      {old&&diff&&<p role="alert">本机有同编号题库「{old.title}」第 {old.edition} 版。新增 {diff.added} 题，修改 {diff.edited} 题，移除 {diff.removed} 题。替换后旧作答保留，题干、题图或答案不同的题需重新练习。</p>}
      <div className="qb-line">
        <button className="tb-cta" disabled={!!old&&bankFile(old)===bankFile(incoming)} onClick={()=>accept(incoming)}>
          {old?bankFile(old)===bankFile(incoming)?"相同版本已安装":"确认替换":"安装到我的题库"}</button>
        {old&&<button onClick={()=>accept({...incoming,id:crypto.randomUUID(),title:(incoming.title.slice(0,94)+"（副本）")})}>另存副本</button>}
        <button onClick={()=>void share(incoming)}>保存题库文件</button>
      </div>
      <p>整理者和版本由文件提供，请核对来源。仅保存题目内容，安装不调用 AI。</p>
      <div className="qb-side">{incoming.questions.map((q,i)=><details key={q.id}>
        <summary>{q.number||i+1}　{q.topic}　{q.question.slice(0,65)||"图片题"}</summary>
        <pre>{q.question}</pre>{q.picture&&<img loading="lazy" src={q.picture} alt="题库预览"/>}
        <pre>{q.hint&&"提示　"+q.hint+"\n"}参考答案　{q.answer||"缺答案"}{q.ai?" · AI 整理":""}</pre>
      </details>)}</div>
    </div>:bank?<>
      <div className="qb-line">
        <button onClick={()=>go()}><ArrowLeft/>全部题库</button>
        <span className="qb-grow"/>
        <button onClick={()=>bankDraft?.origin===bank.id?edit(true):create(bank)}>{bankDraft?.origin===bank.id?"继续整理":"编辑题库"}</button>
        <button onClick={()=>void share(bank)}><Download/>导出分享</button>
        <button disabled={bankDraft?.bank.id===bank.id||inUse(bank.id)} onClick={()=>void remove(bank)}>移除题库</button>
      </div>
      <h2>{bank.title}</h2><p>{short(bank)}</p>
      <div className="qb-banner">
        <div><strong>{bookName} · 已练 {rows.filter(r=>r.latest).length} / {rows.length} 题</strong>
          <p>按本计划最近一次自评统计，{rows.filter(r=>r.latest?.rating==="独立完成").length} 题独立完成。</p></div>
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
        <p>最多 200 题，支持文字作答、标记检查和中途退出。交卷后才显示答案，按实际表现自评。退出期间继续计时。</p>
      </div>}
      {inUse(id)&&!paper&&<p>其他计划书有未完成的模拟，请先结束再更新或移除本题库。</p>}
      {!!history.length&&<details><summary>模拟记录 · {history.length} 场　最近一次独立完成 {history[0].independent} / {history[0].total} 题</summary>
        {history.map(r=><p key={r.id}>{r.day}　用时 {Math.floor(r.seconds/60)} 分 {r.seconds%60} 秒 · 共 {r.total} 题 · 独立 {r.independent} · 借助提示 {r.helped} · 重练 {r.retry} · 未答 {r.blank}</p>)}
      </details>}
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
        <span>{q.number||i+1}</span><b>{q.topic||"综合"}</b><span>{q.question||"图片题"}</span>
        <small>{draft?"继续作答":due?"到期重练":latest?.rating||"未做"}</small><ChevronRight/></button>)}
      {max<ids.length&&<button onClick={()=>more(max+30)}>再看 30 题</button>}
      {!ids.length&&<p>当前筛选下没有题目。</p>}
    </>:<>
      <div className="qb-line qb-heading">
        <h3>我的题库　<small>{banks.length} 份</small></h3><span className="qb-grow"/>
        <label className="qb-file"><FileInput/>导入题库<input type="file" disabled={busy||locked} aria-label="导入题库文件" accept=".zqb,.json" onChange={e=>{
          const f=e.target.files?.[0];e.target.value="";if(f)void read(f);
        }}/></label>
        <button className="tb-cta" disabled={busy||locked} onClick={()=>bankDraft?edit(true):create()}><Plus/>{bankDraft?"继续整理":"创建题库"}</button>
      </div>
      {bankDraft&&<div className="qb-banner"><div><strong>整理草稿 · {bankDraft.bank.title||"未命名"}</strong><p>已整理 {bankDraft.bank.questions.length} 道，待处理 {bankDraft.pending.filter(b=>!b.done).length} 批。原文与修改保存在本机。</p></div>
        <button onClick={()=>void discard()}>放弃草稿</button></div>}
      {!banks.length&&!bankDraft&&<div className="qb-banner"><LibraryBig/><div className="qb-grow">
        <strong>从一份试卷开始</strong>
        <p>粘贴试题、选书架页或手动录入。可用本地规则拆题，也可请 AI 整理。已有的教材摘题仍在「我的题集」。</p></div></div>}
      <div className="qb-grid">{banks.map(b=><button key={b.id} onClick={()=>go(b.id)}>
        <BookOpen/><span><b>{b.title}</b><small>{short(b)}{papers.some(p=>p.bankId===b.id&&p.bookId===bookId)?" · 模拟未结束":""}</small></span><ChevronRight/></button>)}</div>
      <h3 className="qb-heading">找题库</h3>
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
