import {useEffect,useMemo,useRef,useState} from "react";
import {FileUp,X} from "lucide-react";
import {askNote} from "./CollectionFiling";
import {NoteServicePicker,useNoteService} from "./NoteServicePicker";
import {acceptedHistory,historyBatches,historyPrompt,historyResults,historyRows,type HistoryResult,type HistoryRow} from "./historyAI";
import type {Intake} from "./noteIntake";
import {sequenceFrom} from "./diagramSpec";
import "./intake.css";

type Props={
  files:File[];token:string;close:()=>void;
  save:(items:Intake[],target:string)=>Promise<{id:string}>;view:(id:string)=>void;
};

function previewText(text:string){
  if(!text.startsWith("~~~zhishi-steps\n"))return text;
  const spec=sequenceFrom(text.split("\n")[1]);
  return spec?.steps.map(s=>[s.label,s.detail,...(s.cells??[])].join(" · ")).join("\n")??text;
}

export function HistoryImportDialog({files,token,close,save,view}:Props){
  const box=useRef<HTMLDialogElement>(null),running=useRef<AbortController|null>(null);
  const route=useNoteService();
  const issue=route.issue || (route.service.provider==="codex"?"请选择在「AI 服务中心」配置的 API。":"");
  const [chosen,choose]=useState(files),[loading,load]=useState(true);
  const [rows,list]=useState<HistoryRow[]>([]),[notice,info]=useState("");
  const [excluded,exclude]=useState(new Set<number>()),[unchecked,uncheck]=useState(new Set<number>());
  const [results,setResults]=useState<HistoryResult[]>([]);
  const [progress,report]=useState(""),[problem,warn]=useState(""),[saving,wait]=useState(false);
  const busy=loading||!!progress||saving;
  const selected=useMemo(()=>rows.filter(r=>!excluded.has(r.id)),[rows,excluded]);
  const batches=useMemo(()=>historyBatches(selected),[selected]);
  const remaining=batches.filter(batch=>batch[0].id>(results.at(-1)?.row.id??0));
  const notes=results.filter(r=>r.note);
  const keep=notes.flatMap(r=>r.note&&!unchecked.has(r.row.id)?[r.note]:[]);
  const skipped=results.filter(r=>!r.note);
  useEffect(()=>{
    const el=box.current!;
    el.showModal();
    return ()=>{running.current?.abort();el.close()};
  },[]);
  useEffect(()=>{
    let live=true;
    load(true);list([]);info("");warn("");exclude(new Set());uncheck(new Set());setResults([]);
    historyRows(chosen).then(({rows,skipped,protectedCount})=>{
      if(!live)return;
      list(rows);
      info([protectedCount&&("已排除 "+protectedCount+" 条疑似含密钥的记录"),skipped&&("未识别 "+skipped+" 条")].filter(Boolean).join("，"));
      if(!rows.length)warn("没有可整理的文字。请选择 ChatGPT、Gemini 导出记录或 UTF-8 文本。");
    }).catch(e=>{if(live)warn(e instanceof TypeError?"文件编码无法识别，请选择 UTF-8 文本。":String(e))})
    .finally(()=>{if(live)load(false)});
    return ()=>{live=false};
  },[chosen]);
  async function organize(){
    if(busy||running.current||issue||!remaining.length)return;
    warn("");
    try{
      for(const batch of remaining){
        const task=new AbortController();
        running.current=task;
        report("AI 整理中 "+(batches.indexOf(batch)+1)+" / "+batches.length);
        const reply=await askNote(historyPrompt(batch),route.service,token,task);
        if(task.signal.aborted)throw Error();
        const next=historyResults(batch,reply);
        setResults(old=>[...old,...next]);
      }
    }catch{
      warn((running.current?.signal.aborted?"整理已停止或超时。":"请求失败或模型返回格式不完整，请检查服务后重试。")+"已完成的结果会保留，继续时只发送未完成的内容。");
    }finally{running.current=null;report("")}
  }
  async function commit(){
    if(busy||!keep.length)return;
    wait(true);warn("");
    try{const {id}=await save(keep,"");view(id)}
    catch(e){warn(e instanceof Error?e.message:"保存失败，请重试。")}
    finally{wait(false)}
  }
  function toggle(ids:Set<number>,id:number){
    const next=new Set(ids);
    if(!next.delete(id))next.add(id);
    return next;
  }
  function cancel(){
    if(progress)running.current?.abort();
    else if(!saving)close();
  }
  return <dialog ref={box} className="zs-inbox history-import" aria-label="导入数据" onCancel={e=>{e.preventDefault();cancel()}}>
    <header><FileUp/><strong>导入数据</strong><button aria-label="关闭导入" disabled={saving||!!progress} onClick={cancel}><X/></button></header>
    <div className="zs-inbox-body">
      {!results.length&&<>
        <label className="zs-file"><FileUp/><span><strong>{chosen.length===1?chosen[0].name:chosen.length+" 个文件"}</strong>
          <small>点此重新选择 · ChatGPT / Gemini 导出包、JSON、活动 HTML、TXT 或 Markdown</small></span>
          <input type="file" multiple disabled={busy} accept={acceptedHistory} onChange={e=>{
            const files=Array.from(e.target.files??[]);e.target.value="";if(files.length)choose(files);
          }}/></label>
        {loading&&<p>正在本机读取…</p>}
        {notice&&<p>{notice}</p>}
        {!!rows.length&&<>
          <div className="zs-row"><strong>已选 {selected.length} / {rows.length} 段</strong>
            <button disabled={busy} onClick={()=>exclude(new Set())}>全选</button>
            <button disabled={busy} onClick={()=>exclude(new Set(rows.map(r=>r.id)))}>清空选择</button></div>
          <div className="history-rows">{rows.map(row=><div key={row.id}>
            <input disabled={busy} type="checkbox" aria-label={row.title} checked={!excluded.has(row.id)} onChange={()=>exclude(toggle(excluded,row.id))}/>
            <details><summary>{row.title}</summary><pre>{row.text}</pre></details>
          </div>)}</div>
        </>}
      </>}
      {!!remaining.length&&<>
        <NoteServicePicker route={route} label="整理服务" disabled={busy}/>
        {!route.issue&&issue&&<p>{issue}</p>}
        <p>点「{results.length?"继续整理":"AI 整理"}」将{results.length?"剩余":"勾选的"}正文发送给所选服务，预计 {remaining.length} 次请求，可能消耗额度。长文自动分段，不发送原文件、图片或已有笔记。请先排除私人内容。</p>
      </>}
      {!!results.length&&<>
        <strong>建议保留 {notes.length} 篇 · 跳过 {skipped.length} 段</strong>
        <p>展开核对整理稿与原文，取消勾选可排除笔记。确认后可随学习库加密同步。</p>
        <div className="history-rows">{notes.map(({row,note})=>note&&<div key={row.id}>
          <input type="checkbox" disabled={busy} aria-label={note.title} checked={!unchecked.has(row.id)} onChange={()=>uncheck(toggle(unchecked,row.id))}/>
          <details open={notes.length===1}><summary>{note.title}</summary>
            <small>{note.category||"按内容归档"}　{note.tags.map(t=>"#"+t).join(" ")}</small>
            {note.pieces.map((p,i)=><pre key={i}>{[p.question,previewText(p.answer)].filter(Boolean).join("\n")}</pre>)}
            <details><summary>原文 · {row.title}</summary><pre>{row.text}</pre></details>
          </details>
        </div>)}</div>
        {!!skipped.length&&<details><summary>查看跳过的内容（{skipped.length}）</summary>
          {skipped.map(({row,reason})=><details key={row.id}><summary>{row.title} · {reason}</summary><pre>{row.text}</pre></details>)}
        </details>}
      </>}
    </div>
    {problem&&<div role="alert">{problem}</div>}
    <footer>
      <small role="status">{progress||(saving?"正在保存…":results.length?"已选 "+keep.length+" 篇":"确认前不入库")}</small>
      <button disabled={saving} onClick={cancel}>{progress?"停止":"取消"}</button>
      {!progress&&!!remaining.length&&<button className="primary" disabled={busy||!!issue} onClick={organize}>{results.length?"继续整理":"AI 整理"}</button>}
      {!!notes.length&&!progress&&<button className="primary" disabled={busy||!keep.length} onClick={commit}>确认入库</button>}
    </footer>
  </dialog>;
}
