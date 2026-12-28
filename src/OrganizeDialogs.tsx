
import {useLayoutEffect, useMemo, useRef, useState} from "react";
import {ArrowRight, Check, Clock3, FolderInput, Library, ListChecks, Search, Star, Tags, X} from "lucide-react";
import type {Entry} from "./model";
import {tagKey, normalizeTags} from "./answerKnowledge";
import {mergeLabels,planBatch,quickResults,type NoteChange,type Shelf,type ShelfAction,type ShelfView} from "./noteOrganize";
import {readableNote,sectionPath} from "./noteTree";
import "./noteOrganize.css";
import {imeKey} from "./noteKeys";
import {useNoteWindow} from "./useNoteWindow";

const title=(n:Entry)=>readableNote(n).document.title;
const folder=(n:Entry)=>sectionPath(n.document?.section)||"未分类";
function useModal(){
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return ()=>dialog.close();
  },[]);
  return ref;
}
export function Favorite({note,on,toggle}:{note:Entry;on:boolean;toggle:()=>void}){
  const label=on?"取消收藏":"收藏笔记";
  return <button className="no-star" aria-label={label+" · "+title(note)} aria-pressed={on}
    title={label} onClick={toggle}><Star fill={on?"currentColor":"none"}/></button>;
}

type QuickProps={
  entries:Entry[];shelf:Shelf;change:(action:ShelfAction,id:string)=>void;
  close:()=>void;open:(n:Entry,term:string)=>Promise<void>;
};
const tabs=[["all","全部",Library],["star","收藏",Star],["recent","最近打开",Clock3]] as const;
export function QuickSwitch({entries,shelf,open,close,change}:QuickProps){
  const ref=useModal();
  const [view,setView]=useState<ShelfView>("all");
  const [term,search]=useState("");
  const [at,pick]=useState(0);
  const [busy,wait]=useState(false);
  const rows=useMemo(()=>quickResults(entries,shelf,view,term),[entries,shelf,view,term]);
  const {list,start,end,style,reveal}=useNoteWindow(rows.length,72);
  const index=Math.min(at,rows.length-1);
  useLayoutEffect(()=>{
    reveal(index);
  },[index,view,term,rows.length]);
  async function go(n:Entry){
    if(busy)return;
    wait(true);
    try{await open(n,term.trim())}finally{wait(false)}
  }
  return <dialog ref={ref} className="organize-dialog no-quick" aria-label="快速切换笔记"
    onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><label><Search/><input type="search" placeholder="在全部分区中搜索标题、正文或 #标签" aria-label="快速查找笔记"
      value={term} onChange={e=>{search(e.target.value);pick(0)}}
      onKeyDown={e=>{
        if(imeKey(e.nativeEvent)||busy)return;
        if(e.key==="Escape"){e.preventDefault();close();return}
        if(!rows.length)return;
        if(e.key==="Enter"){e.preventDefault();void go(rows[index])}
        if(e.key==="ArrowDown"||e.key==="ArrowUp"){
          e.preventDefault();pick((index+(e.key==="ArrowDown"?1:-1)+rows.length)%rows.length);
        }
      }}/></label>
      <button aria-label="关闭快速切换" disabled={busy} onClick={close}><X/></button>
    </header>
    <nav>{tabs.map(([id,name,Icon])=><button key={id} aria-pressed={id===view}
      onClick={()=>{setView(id);pick(0);ref.current?.querySelector("input")?.focus()}}>
      <Icon/>{name}</button>)}
      {view==="recent"&&!!shelf.recent.length&&<button className="no-clear" onClick={()=>change("clear","")}>清空最近</button>}
    </nav>
    <div className="no-results" ref={list}>
      <div style={style} data-windowed={!!style}>
      {rows.slice(start,end).map((n,i)=><div className="no-choice" key={n.id} aria-current={start+i===index}>
        <button className="no-item" onClick={()=>void go(n)} disabled={busy}><b>{title(n)}</b>
          <small>{folder(n)} · {n.day}</small></button>
        <Favorite note={n} on={shelf.stars.includes(n.id)} toggle={()=>change("star",n.id)}/>
      </div>)}
      </div>
      {!rows.length&&<p>{term.trim()?"没有找到匹配的笔记":view==="star"?"点笔记旁的星标，收藏常用笔记。":view==="recent"?"最近打开的 30 篇笔记会显示在这里。":"还没有笔记"}</p>}
    </div>
    <footer><small>{rows.length} 篇 · 仅当前学习库</small><small>↑ ↓ 选择　Enter 打开　Esc 关闭</small></footer>
  </dialog>;
}

type BatchProps={
  matches:Entry[];paths:string[];close:()=>void;
  apply:(preview:NoteChange[])=>Promise<boolean>;
};
export function BatchDialog({matches,paths,close,apply}:BatchProps){
  const ref=useModal();
  const [ids,select]=useState(new Set<string>());
  const [term,search]=useState("");
  const [mode,choose]=useState<"move"|"merge">("move");
  const [path,move]=useState("");
  const [unfiled,empty]=useState(false);
  const [label,rename]=useState("");
  const [tags,mark]=useState<string[]>([]);
  const [preview,show]=useState<NoteChange[]>();
  const [busy,wait]=useState(false);
  const [error,warn]=useState("");
  const rows=useMemo(()=>quickResults(matches,{stars:[],recent:[]},"all",term),[matches,term]);
  const all=rows.length>0&&rows.every(n=>ids.has(n.id));
  const labels=useMemo(()=>normalizeTags(matches.filter(n=>ids.has(n.id)).flatMap(mergeLabels)),[matches,ids]);
  const sources=tags.filter(t=>labels.includes(t));
  const plan=planBatch(matches,ids,mode==="move"?{type:mode,path:unfiled?"":path}:{type:mode,sources,label});
  const missing=mode==="move"&&!unfiled&&!path.trim();
  function check(notes:Entry[],on:boolean){
    const next=new Set(ids);
    for(const n of notes)if(on)next.add(n.id);else next.delete(n.id);
    select(next);
    const available=new Set(matches.filter(n=>next.has(n.id)).flatMap(mergeLabels));
    mark(tags.filter(t=>available.has(t)));
  }
  async function commit(){
    if(!preview||busy)return;
    wait(true);
    try{
      if(await apply(preview))return;
      warn("未写入，请核对笔记与保存状态，重新打开整理窗口。");
    }catch{warn("保存未完成，请检查本机保存状态。")}
    finally{wait(false)}
  }
  const action=mode==="move"?"移动":"合并";
  const dest=mode==="move"?(unfiled?"未分类":sectionPath(path)):"#"+normalizeTags([label])[0];
  return <dialog ref={ref} className="organize-dialog no-batch" aria-label="批量整理笔记"
    onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><ListChecks/><h2>批量整理</h2><small>{preview?"核对变更":"当前列表 · "+matches.length+" 篇"}</small>
      <button aria-label="关闭批量整理" onClick={close} disabled={busy}><X/></button></header>
    {preview?<div className="no-review">
      <h3>{mode==="move"?"移动到 "+dest:sources.map(t=>"#"+t).join("、")+" 合并为 "+dest}</h3>
      <p>以下 {preview.length} 篇将一起保存。旧稿可从历史版本逐篇找回。已开启同步时，更改会在下次同步时上传。</p>
      <div className="no-results">{preview.map(({before,after})=><div className="no-diff" key={before.id}>
        <b>{title(before)}</b>
        <small>{mode==="move"?folder(before):mergeLabels(before).join(" · ")} <ArrowRight/> {mode==="move"?folder(after):mergeLabels(after).join(" · ")}</small>
      </div>)}</div>
    </div>:<div className="no-main">
      <div className="no-source">
        <label className="no-query"><Search/><input type="search" aria-label="筛选待整理笔记" placeholder="在当前列表中筛选"
          value={term} onChange={e=>search(e.target.value)}/></label>
        <label><input type="checkbox" checked={all} disabled={!rows.length} onChange={e=>check(rows,e.target.checked)}/>
          全选当前结果（{rows.length}）</label>
        <div className="no-results">
          {rows.map(n=><label key={n.id}>
            <input type="checkbox" checked={ids.has(n.id)} onChange={e=>check([n],e.target.checked)}/>
            <span><b>{title(n)}</b><small>{folder(n)} · {n.day}</small></span>
          </label>)}
          {!rows.length&&<p>没有匹配的笔记</p>}
        </div>
      </div>
      <div className="no-options">
        <nav><button aria-pressed={mode==="move"} onClick={()=>choose("move")}><FolderInput/>移动分区</button>
          <button aria-pressed={mode==="merge"} onClick={()=>choose("merge")}><Tags/>合并标签</button></nav>
        {mode==="move"?<>
          <b>目标分区</b>
          <input list="no-paths" aria-label="目标分区" value={path} disabled={unfiled} onChange={e=>move(e.target.value)} placeholder="已有分区或新路径，如 数学/几何"/>
          <datalist id="no-paths">{paths.filter(Boolean).map(p=><option key={p} value={p}/>)}</datalist>
          <label><input type="checkbox" checked={unfiled} onChange={e=>empty(e.target.checked)}/>移到未分类</label>
          <p>用 / 分隔层级。移动后原有引用和收藏仍可用。</p>
        </>:<>
          <b>选择原标签</b>
          <div className="no-labels">{labels.map(t=><button key={t} aria-pressed={sources.includes(t)}
            onClick={()=>mark(sources.includes(t)?sources.filter(x=>x!==t):[...sources,t])}>
            {sources.includes(t)&&<Check/>}#{t}</button>)}
          {!labels.length&&<small>{ids.size?"所选笔记暂无标签":"先勾选要整理的笔记"}</small>}</div>
          <input aria-label="合并为标签" list="no-labels" placeholder="合并为一个标签" value={label} maxLength={40} onChange={e=>rename(e.target.value)}/>
          <datalist id="no-labels">{labels.map(t=><option key={tagKey(t)} value={t}/>)}</datalist>
          <p>同时处理整篇与问答页标签，自动去重。其他笔记、正文和归档规则保持原样。</p>
        </>}
        {!!ids.size&&!missing&&plan.error&&<small>{plan.error}</small>}
      </div>
    </div>}
    {error&&<p role="alert">{error}</p>}
    <footer>
      {preview?<button disabled={busy} onClick={()=>{show(undefined);warn("")}}>返回修改</button>:
        <small>已选 {ids.size} 篇{ids.size>rows.filter(n=>ids.has(n.id)).length?"（含筛选外）":""}</small>}
      {preview?<button className="primary" disabled={busy} onClick={()=>void commit()}>确认{action} {preview.length} 篇</button>:
        <button className="primary" disabled={missing||!!plan.error} onClick={()=>show(plan.changes)}>预览变更{!missing&&plan.changes.length?" · "+plan.changes.length:""}</button>}
    </footer>
  </dialog>;
}
