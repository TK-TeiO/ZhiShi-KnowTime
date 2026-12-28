import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArchiveRestore, Copy, FilePenLine, History, Search, Trash2, X } from "lucide-react";
import { call, uid, type Entry } from "./model";
import { ask } from "./PromptHost";
import { photoSummary } from "./richBlocks";
import { readableNote } from "./noteTree";
import { noteCopy, type RecoveryItem, type RecoveryKind, type RecoveryRequest } from "./noteRecovery";
import "./noteRecovery.css";

const tabs=[
  ["draft","草稿",FilePenLine],["version","历史版本",History],["trash","回收站",Trash2],
] as const;
const hint={
  draft:"未完成或意外中断的内容。继续编辑会打开副本，确认保存后才加入笔记。原草稿保留到手动清除。",
  version:"保存更改前保留旧稿。桌面端每篇最近 30 版，所有历史版本合计约 256 MiB，超限先移除较早的版本。",
  trash:"还原后原来的引用可再次使用。回收站保存在本机，手动彻底删除后无法在这里找回。"
};
const request=<T,>(req:RecoveryRequest)=>call<T>("note_recovery",{req});
const dateLabel=(stamp:number)=>new Date(stamp).toLocaleString("zh-CN",{hour12:false});
type Props={
  active:string;entries:Entry[];close:()=>void;draft:(entry:Entry)=>void;
  restore:(entry:Entry,expected?:Entry)=>Promise<boolean>;
};

function compareParts(n:Entry){
  const d=readableNote(n).document;
  const b=d.board;
  const pages=d.pages.map((p,i)=>[p.question,p.answer,p.picture?"含题图":"",...(p.tags??[])].filter(Boolean).join("\n"));
  return [
    ["标题",d.title],["分区",d.section||"未分类"],["标签与知识点",[...(d.tags??[]),...(d.points??[])].join(" · ")],
    ["自测问题",n.question],["正文",photoSummary(n.text)],
    ...pages.map((p,i)=>["问答 "+(i+1),photoSummary(p)]),
    ["画布",b?[b.cards.length+" 张卡片 · "+b.lines.length+" 条笔迹或箭头",...b.cards.map(c=>c.image?"[图片]":c.text)].join("\n"):""],
    ["附件与引用",Object.keys(d.assets??{}).length+" 张正文图片 · "+(d.links?.length??0)+" 处引用"]
  ] as [string,string|undefined][];
}
function Comparison({prior,current}:{prior:Entry;current?:Entry}){
  const [only,filter]=useState(false);
  const parts=useMemo(()=>{
    const a=new Map(compareParts(prior)),b=current?new Map(compareParts(current)):new Map();
    const structure:Record<string,boolean>={};
    if(current){
      const p=prior.document,c=current.document;
      const diff=(x:unknown,y:unknown)=>JSON.stringify(x)!==JSON.stringify(y);
      structure["正文"]=prior.text!==current.text||diff(p?.layout,c?.layout);
      structure["画布"]=diff(p?.board,c?.board);
      structure["附件与引用"]=diff(p?.assets,c?.assets)||diff(p?.links,c?.links);
      p?.pages.forEach((q,i)=>{structure["问答 "+(i+1)]=diff(q,c?.pages[i])});
    }
    return [...new Set([...a.keys(),...b.keys()])].map(key=>{
      const prev=a.get(key)||"",now=b.get(key)||"";
      return {key,prev,now,changed:!!current&&(prev!==now||!!structure[key])};
    }).filter(p=>p.prev||p.now||p.changed);
  },[prior,current]);
  const count=parts.filter(p=>p.changed).length;
  return <div className="rc-detail">
    <div className="rc-labels">
      <b>{current?"所选记录":"记录预览"}</b>
      {current&&<><b>当前笔记</b>
        <button aria-pressed={only} onClick={()=>filter(!only)}>{only?"显示全部":"只看不同"} · {count}</button></>}
    </div>
    <div className="rc-content">
      {parts.filter(p=>!only||p.changed).map(({key,prev,now,changed})=>
        <section key={key} data-different={changed} data-compare={!!current}>
          <small>{key}{changed&&(prev===now?" · 排版或附件有变化":" · 有变化")}</small>
          <pre>{prev||"—"}</pre>{current&&<pre>{now||"—"}</pre>}
        </section>)}
      {only&&!count&&<p>对照项未发现差异。</p>}
    </div>
    <small>按内容项对照。图片、画布和演示仅显示摘要或源码，恢复时保留完整记录。</small>
  </div>;
}

export function NoteRecoveryDialog({active,entries,close,draft,restore}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const [list,setList]=useState<RecoveryItem[]>();
  const [tab,select]=useState<RecoveryKind>("version");
  const [key,pick]=useState<number>();
  const [loaded,load]=useState<{id:number;entry:Entry}>();
  const [error,warn]=useState("");
  const [busy,wait]=useState(false);
  const [term,search]=useState("");
  const [mine,focus]=useState(!!active);
  const filtered=(list??[]).filter(r=>r.kind===tab&&(!mine||tab!=="version"||r.note===active)&&
    r.title.toLowerCase().includes(term.trim().toLowerCase()));
  const item=filtered.find(r=>r.id===key)??filtered[0];
  const entry=loaded&&loaded.id===item?.id?loaded.entry:undefined;
  const current=item&&entries.find(n=>n.id===item.note);

  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    let live=true;
    request<RecoveryItem[]>({action:"list"}).then(data=>{
      if(!live)return;
      const rows=data??[];
      setList(rows);
      if(rows.some(r=>r.kind==="draft"))select("draft");
      else if(!rows.some(r=>r.kind==="version"&&r.note===active)&&rows.some(r=>r.kind==="trash"))select("trash");
      else if(!rows.some(r=>r.kind==="version"&&r.note===active))focus(false);
    }).catch(()=>warn("恢复记录读取失败，请检查本机存储。"));
    return ()=>{live=false;el.close()};
  },[]);
  useEffect(()=>{
    let live=true;load(undefined);
    if(item){
      warn("");
      request<Entry>({action:"get",id:item.id}).then(n=>{
        if(n?.id!==item.note||n.kind!=="知识笔记"||typeof n.text!=="string"||
          n.document&&!Array.isArray(n.document.pages))throw Error();
        if(live)load({id:item.id,entry:n});
      }).catch(()=>{if(live)warn("该记录已变化或无法读取，请重新打开恢复面板。")});
    }
    return ()=>{live=false};
  },[item?.id]);
  async function action(mode:"apply"|"copy"|"forget"){
    if(!item||!entry||busy)return;
    const forget=mode==="forget",copy=mode==="copy",trash=tab==="trash";
    const label=forget?(trash?"彻底删除":"清除记录"):copy?"另存副本":trash?"还原笔记":"恢复此版本";
    wait(true);warn("");
    try{
      const message=forget?(trash?"将从本机回收站移除这篇笔记及其本机历史版本。独立草稿、记忆卡和已有备份不受影响。此操作无法撤销。":"仅移除所选本机记录，其他版本和当前笔记不变。无法撤销。"):
        (copy?"会新建一篇独立笔记。":current?"当前稿将保留为历史版本，所选记录将替换当前笔记。":"将用原编号还原笔记。")+
        "已开启同步时，恢复结果会参与下次同步。";
      if(!await ask({title:label+"？",subject:item.title,message,action:label,danger:forget}))return;
      if(forget){
        await request({action:"forget",id:item.id,kind:tab});
        setList(rows=>rows?.filter(r=>r.id!==item.id&&!(trash&&r.note===item.note&&r.kind==="version")));
      }else{
        const next=copy?noteCopy(entry,uid(),"（恢复副本）"):entry;
        if(!await restore(next,copy?undefined:current))warn("未能恢复。请检查当前笔记及本机保存状态，再重新打开面板。");
      }
    }catch{warn("操作未完成，请重新打开面板核对本机记录。")}
    finally{wait(false)}
  }
  return <dialog ref={dialog} className="recovery-dialog" aria-label="笔记恢复"
    onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <header><ArchiveRestore/><h2>笔记恢复</h2><small>仅此学习库</small>
      <button aria-label="关闭笔记恢复" disabled={busy} onClick={close}><X/></button>
    </header>
    <nav>{tabs.map(([type,label,Icon])=><button key={type} aria-pressed={type===tab} disabled={busy}
      onClick={()=>{select(type);search("");pick(undefined);warn("")}}>
      <Icon/>{label}<span>{list?.filter(r=>r.kind===type).length??0}</span>
    </button>)}</nav>
    <p className="rc-hint">{hint[tab]}</p>
    <div className="rc-main">
      <aside>
        <label><Search/><input placeholder="查找标题" aria-label="查找恢复记录" value={term} onChange={e=>search(e.target.value)}/></label>
        {tab==="version"&&active&&<label><input type="checkbox" checked={mine} onChange={e=>focus(e.target.checked)}/>只看当前笔记</label>}
        <div className="rc-list">
          {filtered.map(r=><button key={r.id} disabled={busy} aria-current={item===r} onClick={()=>pick(r.id)}>
            <strong>{r.title}</strong>
            <time>{dateLabel(r.stamp)}</time>
            <small>{Math.ceil(r.size/1024)} KiB · 记录 {r.id}</small>
          </button>)}
          {list&&!filtered.length&&<p>没有符合条件的记录</p>}
        </div>
      </aside>
      {entry?<Comparison key={item.id} prior={entry} current={current}/>:
        <div className="rc-empty"><History/>{error?"读取失败":!list||item?"正在读取…":tab==="version"&&mine?"这篇笔记还没有旧版本":"暂无可预览的记录"}</div>}
    </div>
    {error&&<p role="alert">{error}</p>}
    <footer>
      {entry&&<>
        <button className="rc-remove" disabled={busy} onClick={()=>void action("forget")}><Trash2/>{tab==="trash"?"彻底删除":"清除记录"}</button>
        {tab==="draft"?<button className="primary" disabled={busy} onClick={()=>draft(entry)}>继续编辑副本</button>:<>
          <button disabled={busy} onClick={()=>void action("copy")}><Copy/>另存副本</button>
          {(tab==="trash"?!current:!!current)&&<button className="primary" disabled={busy}
            onClick={()=>void action("apply")}><ArchiveRestore/>{tab==="trash"?"还原笔记":"恢复此版本"}</button>}
        </>}
      </>}
    </footer>
  </dialog>;
}
