import {useEffect,useRef,useState} from "react";
import {BookOpen} from "lucide-react";
import {ask} from "./PromptHost";
import {loadBook,render,type Book,type ReaderDoc} from "./textbooks";
import type {BookRef} from "./bookRef";
import type {BankDraft} from "./questionBank";
import type {Edge} from "./bankImport";
import {canJoin,resolveEdge} from "./bankEdges";

// Preview the local page without leaving the editor or changing reading progress.
export function PagePreview({source,books}:{source:BookRef;books:Book[]}){
  const modal=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const [open,setOpen]=useState(false),[status,setStatus]=useState("");
  const book=books.find(b=>b.id===source.id);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController(),{signal}=controller;
    let doc:ReaderDoc|undefined,task:ReturnType<typeof render>|undefined;
    const fail=()=>{if(!signal.aborted)setStatus("暂时无法打开原页。请检查书架副本和页码，或重新导入原文件。")};
    async function draw(){
      if(!book||book.pages<source.page)return fail();
      setStatus("正在读取原页…");
      doc=await loadBook(book,fail,signal);
      if(signal.aborted)return doc.loadingTask.destroy();
      const page=await doc.getPage(source.page);
      if(signal.aborted)return;
      task=render(page,canvas.current!,1600);
      await task.promise;
      if(!signal.aborted)setStatus("");
    }
    void draw().catch(fail);
    return ()=>{controller.abort();task?.cancel();void doc?.loadingTask.destroy()};
  },[open,book,source.page]);
  const label=source.label||"第 "+source.page+" 页";
  return <>
    <button onClick={()=>{setOpen(true);modal.current?.showModal()}}><BookOpen/>{label}</button>
    <dialog className="qb-page" ref={modal} aria-label={label} onClose={()=>setOpen(false)}>
      <header><b>{label}</b><button onClick={()=>modal.current?.close()}>关闭原页</button></header>
      {status&&<p role="status">{status}</p>}
      {open&&<canvas hidden={!!status} ref={canvas}/>}
    </dialog>
  </>;
}

type Props={
  draft:BankDraft;books:Book[];edges:Edge[];scope:string|null;warn:(message:string)=>void;
  apply:(delta:Pick<BankDraft,"bank"|"pending">,index:number,message:string)=>void;
};
const messages={skip:"已略过，入库前可重新核对。",open:"已恢复到待核对列表。",own:"已独立成题，请补充题号并核对答案。",
  question:"已接到上题，保留两段原文。",answer:"已接到上题答案。",undo:"已撤回接续，页首文字可重新处理。"};
export function EdgePanel({draft,books,edges,scope,warn,apply}:Props){
  const {pending,bank}=draft;
  const list=edges.filter(e=>scope===null||(pending[e.batch].volume?.trim()||"")===scope);
  if(!list.length)return null;
  const unresolved=(e:Edge)=>!e.joined&&pending[e.batch].edge!=="skip";
  const count=list.filter(unresolved).length;
  async function act(e:Edge,action:keyof typeof messages){
    try{
      const {next,index}=resolveEdge(draft,e.batch,action);
      if(action==="question"||action==="answer"){
        const q=next.bank.questions[index],before=bank.questions[index];
        if(!await ask({title:"把这段接到上题？",subject:(q.volume||"未分卷")+" · "+(q.number?"第 "+q.number+" 题":"未编号"),
          message:(before.answer&&q.answer!==before.answer?"原答案已有内容，新文字会追加在后面。":"")+"请核对合并后的题干和答案。入库、修改续文、拆题或再合并前可撤回。",
          detail:<pre className="qb-proof">{q.question}{"\n\n参考答案\n"}{q.answer||"待补充"}</pre>,action:"确认接续"}))return;
      }
      apply(next,index,messages[action]);
    }catch(err){warn(err instanceof Error?err.message:"请先检查原文。")}
  }
  function page(n:number){
    const ref=pending[n]?.ref;
    return ref?<PagePreview source={ref} books={books}/>:<small>第 {n+1} 批</small>;
  }
  return <section className="qb-edges" aria-label="跨页接续">
    <b>跨页接续 · {count?count+" 处页首文字待核对":"已处理"}</b>
    {list.map(e=>{
      const b=pending[e.batch],prev=bank.questions.find(q=>q.id===(e.joined??e.previous));
      const join=canJoin(e.item,prev),title=(b.volume||"未分卷")+" · "+(b.ref?"第 "+b.ref.page+" 页":"第 "+(e.batch+1)+" 批");
      if(!unresolved(e))return <div key={e.batch} className="qb-line">
        <small>{title} · {e.joined?"已接到 "+(prev?.number||"未编号题")+(b.edge==="answer"?" 的答案":""):"已略过"}　{e.item.question.slice(0,24)}</small>
        <button onClick={()=>void act(e,e.joined?"undo":"open")}>{e.joined?"撤回接续":"重新核对页首"}</button>
      </div>;
      return <details key={e.batch} open={count===1}>
        <summary>{title}　{(e.item.question||e.item.answer).slice(0,38)}</summary>
        <div className="qb-edge-pair">
          <div>{join&&prev?<><div className="qb-line"><b>上题 {prev.number}</b>{page(e.batch-1)}</div>
            <pre>{prev.question}{prev.answer&&"\n答案："+prev.answer}</pre></>:
            <p>未找到同卷、相邻且唯一的上题。请先拆上一批、核对漏题和卷名，或将这段独立成题。</p>}</div>
          <div><div className="qb-line"><b>页首原文</b>{page(e.batch)}</div><pre>{e.item.question}{e.item.answer&&"\n答案："+e.item.answer}</pre></div>
        </div>
        <div className="qb-line">
          {join&&<button className="tb-cta" onClick={()=>void act(e,"question")}>接到上题</button>}
          {join&&e.item.question&&<button onClick={()=>void act(e,"answer")}>整段接到答案</button>}
          <button onClick={()=>void act(e,"own")}>独立成题</button>
          <button onClick={()=>void act(e,"skip")}>略过这段</button>
          <small>另起一行标明的答案随题干分开接续。页眉可略过。</small>
        </div>
      </details>;
    })}
  </section>;
}
