import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, ClipboardPaste, Copy, FileArchive, Inbox, LockKeyhole, NotebookPen, RefreshCw, X } from "lucide-react";
import { call, native, type Entry, type Data } from "./model";
import { readZS, zsPrompt, compileNote, type Intake } from "./noteIntake";
import { combine, historyFrom } from "./historyImport";
import { readHistoryFiles } from "./historyFiles";
import { readableNote } from "./noteTree";
import type { Excerpt } from "./excerpts";
import "./intake.css";

type Grant = {drafts:boolean; titles:boolean; study:boolean};
type Queue = {access:Grant; executable:string; pending:{id:string;draft:{title:string;targetId?:string}}[]};
type Props = {
  data:Data; source:Excerpt["source"];
  save:(input:Intake[],target:string)=>Promise<{id:string;count:number}>;
  view:(id:string)=>void; plan:(text:string,id?:string)=>void;
};
type Tab="粘贴笔记"|"历史文件"|"本地助手";
const tabs:Tab[]=["粘贴笔记","历史文件","本地助手"];
const grants: [keyof Grant,string][]=[
  ["drafts","接收笔记、追加和计划草稿"],
  ["titles","允许搜索普通笔记的标题和编号，不含本机摘录"],
  ["study","允许读取学习统计和专注明细，沿用隐私设置中的权限"],
];
export const manageInbox=(update?:Grant,dismiss?:string)=>call<Queue>("note_inbox",{update,dismiss});
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);

export function IntakeButton(props:Props) {
  const [open,set]=useState(false);
  const [paste,requestPaste]=useState(false);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if (!e.ctrlKey || !e.shiftKey || e.key.toLowerCase()!=="v" || e.repeat ||
        document.querySelector("dialog[open], .shade") ||
        (e.target as Element)?.closest?.('input,textarea,[contenteditable=true]')) return;
      e.preventDefault();
      requestPaste(true);
      set(true);
    };
    window.addEventListener("keydown",key);
    return ()=>window.removeEventListener("keydown",key);
  },[]);
  return <>
    <div className="zs-collect"><button title="整理指令、历史文件和本地助手" onClick={()=>set(true)}>
      <NotebookPen/><span>记入知时</span>
    </button>
    <button title="粘贴并预览 · 焦点在知时工具栏时也可按 Ctrl + Shift + V" aria-label="粘贴并预览" onClick={()=>{requestPaste(true);set(true);}}><ClipboardPaste/></button></div>
    {open && createPortal(<IntakeDialog {...props} paste={paste} close={()=>{set(false);requestPaste(false);}}/>,document.querySelector('.shell') || document.body)}
  </>;
}

function IntakeDialog({data,source,save,view,plan,paste,close}:Props & {paste:boolean;close:()=>void}) {
  const box=useRef<HTMLDialogElement>(null), input=useRef<HTMLTextAreaElement>(null);
  const [tab,show]=useState<Tab>("粘贴笔记");
  const [raw,write]=useState(""), [message,say]=useState(""), [problem,warn]=useState("");
  const [target,choose]=useState(""), [busy,wait]=useState(false);
  const [queue,update]=useState<Queue>(), [pending,selectDraft]=useState("");
  const [items,list]=useState<Intake[]>([]), [filter,search]=useState(""), [page,jump]=useState(0);
  const [selection,select]=useState<number[]>([]), [merge,join]=useState(false);
  const [skipped,skip]=useState(0), [draft,preview]=useState<Intake>();
  const [copied,copyOK]=useState(""), [manual,fallback]=useState("");
  const books=useMemo(()=>data.notes.filter(n=>n.kind==="知识笔记").map(readableNote),[data.notes]);
  const matches=useMemo(()=>items.map((item,i)=>({item,i})).filter(({item})=>item.title.toLowerCase().includes(filter.trim().toLowerCase())),[items,filter]);
  const picked=selection.map(i=>items[i]).filter(Boolean);
  const ready=draft?[draft]:picked;
  const single=ready.length===1?ready[0]:undefined;
  const example=useMemo(()=>{
    if (!single || single.plan || target || single.append) return;
    try {return compileNote(single,data.notes,data.filingRules,"","","").document;} catch {return;}
  },[single,data.notes,data.filingRules,target]);
  const recover=async(fn:()=>Promise<void>)=>{
    if (busy) return;
    wait(true);warn("");say("");
    try {await fn();} catch(e) {warn(errorText(e));} finally {wait(false);}
  };
  function reset() {preview(undefined);choose("");selectDraft("");warn("");say("");fallback("");copyOK("");}
  const sync=(flags?:Grant,id?:string)=>recover(async()=>update(await manageInbox(flags,id)));
  function go(t:Tab){
    reset();show(t);
    if(t==="本地助手" && native) void sync();
  }
  const copy=async(text:string, key:string)=>{
    fallback("");
    try{await navigator.clipboard.writeText(text);copyOK(key);}
    catch{fallback(text);copyOK("");}
  };
  function parse(text:string){
    write(text);reset();
    try {preview(readZS(text,source));} catch(e) {warn(errorText(e));}
  }
  const fromClipboard=async()=>{
    try {parse(await navigator.clipboard.readText());}
    catch {warn("未能读取剪贴板，请在下方按 Ctrl + V。");input.current?.focus();}
  };
  useEffect(()=>{
    const node=box.current!;
    node.showModal();
    input.current?.focus();
    if (paste) void fromClipboard();
    return ()=>node.close();
  },[]);
  function readFiles(files:File[]){
    if (!files.length) return;
    reset();list([]);select([]);jump(0);search("");skip(0);join(false);
    void recover(async()=>{
      const rows:Intake[]=[];
      let excluded=0;
      for await (const text of readHistoryFiles(files)) {
        const result=historyFrom(text);
        rows.push(...result.items);excluded+=result.skipped;
        if (rows.length>10000) throw Error("对话过多，请按文件分批选择。");
      }
      if (!rows.length) throw Error("没有可导入的对话，请核对导出文件及当前分支。");
      list(rows);skip(excluded);
    });
  }
  function send(){
    if (single?.plan) { plan(single.plan,pending || undefined);close();return; }
    void recover(async()=>{
      const result=await save(ready,target);
      if (pending) {
        try {await manageInbox(undefined,pending);}
        catch {say("笔记已保存，草稿未能移除。请在本地助手中手动移除。");resetAfterSave();return;}
      }
      close();view(result.id);
    });
  }
  function resetAfterSave(){update(undefined);preview(undefined);selectDraft("");}
  const filePage=matches.slice(page*12,(page+1)*12);
  const askAppend=!!single?.append;
  function toggle(i:number){
    if(!selection.includes(i) && selection.length>=100) {warn("一次最多选择 100 条记录。");return;}
    select(selection.includes(i)?selection.filter(j=>j!==i):[...selection,i].sort((x,y)=>x-y));
    warn("");
  }
  const count=ready.reduce((n,r)=>n+r.pieces.length,0);
  return <dialog ref={box} className="zs-inbox" aria-label="记入知时" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header><NotebookPen/><strong>记入知时</strong><small><LockKeyhole/>仅本机</small>
      <button aria-label="关闭导入" disabled={busy} onClick={close}><X/></button>
    </header>
    <nav>{tabs.map(t=><button key={t} aria-pressed={t===tab} disabled={busy} onClick={()=>go(t)}>{t}</button>)}</nav>
    <div className="zs-inbox-body">
    {!draft && tab==="粘贴笔记" && <>
      <section className="zs-guide">
        <div><strong>让 AI 整理这段对话</strong>
          <p>先把整理指令发给官网 AI，再输入 <code>/zs</code> 或「记入知时」。复制它返回的 JSON，粘贴到这里。</p>
        </div>
        <button onClick={()=>copy(zsPrompt,"prompt")}>{copied==="prompt"?<Check/>:<Copy/>}{copied==="prompt"?"指令已复制":"复制整理指令"}</button>
      </section>
      <details><summary>查看指令和用法</summary>
        <p>/zs 原文　/zs 最近3轮　/zs 错题　/zs 追加　/zs 计划</p>
        <p>这是给模型的约定。官网能看到你发给它的指令，知时不会监听网页或读取聊天记录。</p>
        <pre>{zsPrompt}</pre>
      </details>
      <div className="zs-row"><strong>粘贴结果</strong><small>{source}</small>
        <button onClick={fromClipboard}><ClipboardPaste/>读取剪贴板</button></div>
      <textarea ref={input} aria-label="知时 JSON" value={raw} placeholder="在这里按 Ctrl + V 粘贴完整代码块，即可预览" onChange={e=>{write(e.target.value);warn("");}}
        onPaste={e=>{const value=e.clipboardData.getData("text/plain");if(value){e.preventDefault();parse(value);}}}/>
    </>}
    {!draft && tab==="历史文件" && <>
      <label className="zs-file"><FileArchive/><span><strong>{items.length?"重新选择文件":"选择官网导出文件"}</strong>
        <small>ChatGPT 的 conversations*.json 或 Gemini 的 MyActivity.json / .html，也可选择 ZIP</small></span>
        <input type="file" multiple disabled={busy} accept=".json,.zip,.html" onChange={e=>{readFiles(Array.from(e.target.files || []));e.target.value="";}}/>
      </label>
      <p>只读取所选文件里的文字。ChatGPT 保留当前分支，Gemini 按活动逐条列出。附件和网页动画不会一起导入。</p>
      {!!items.length && <>
        <div className="zs-row"><input placeholder="搜索标题" aria-label="搜索历史标题" value={filter} onChange={e=>{jump(0);search(e.target.value);}}/>
          <small>{matches.length} 条 · 跳过 {skipped} 条</small>
          <button onClick={()=>select([...new Set([...selection,...filePage.map(r=>r.i)])].slice(0,100).sort((a,b)=>a-b))}>选中本页</button>
          <button onClick={()=>select([])}>清空选择</button>
        </div>
        <div className="zs-history">{filePage.map(({item,i})=>
          <label key={i}><input type="checkbox" checked={selection.includes(i)} onChange={()=>toggle(i)}/>
            <span>{item.title}</span><small>{item.pieces[0].excerpt.source} · {item.pieces.length===1 && item.pieces[0].excerpt.role==="题目"?"仅提问":item.pieces.length+" 条"}</small></label>)}</div>
        <div className="zs-row">
          <label><input type="checkbox" checked={merge} onChange={e=>join(e.target.checked)}/> 合为一篇</label>
          <button disabled={!page} onClick={()=>jump(page-1)}>上一页</button>
          <small>{page+1} / {Math.ceil(matches.length/12)||1}</small>
          <button disabled={page*12+12>=matches.length} onClick={()=>jump(page+1)}>下一页</button>
        </div>
      </>}
    </>}
    {!draft && tab==="本地助手" && <>
      <div className="zs-row"><Inbox/><strong>待确认草稿</strong>
        <button onClick={()=>sync()} disabled={!native||busy}><RefreshCw/>刷新</button></div>
      {!native && <p>本地助手仅在知时桌面版中提供。</p>}
      {queue && <>
        {!queue.pending.length && <p>暂无草稿。连接支持本地 MCP 的客户端后，可让助手发来笔记或计划。</p>}
        {queue.pending.map(row=><div className="zs-row zs-pending" key={row.id}>
          <strong>{row.draft.title}</strong>
          <button disabled={busy} onClick={()=>{
            try {
              const d=readZS(JSON.stringify(row.draft),"知时 MCP");
              reset();selectDraft(row.id);preview(d);
              if (d.append && books.some(n=>n.id===row.draft.targetId)) choose(row.draft.targetId!);
            } catch(e){warn(errorText(e));}
          }}>查看草稿</button>
          <button disabled={busy} onClick={()=>sync(undefined,row.id)}>丢弃</button>
        </div>)}
        <section className="zs-grants"><strong>本地 MCP 授权</strong>
          <p>权限适用于本机接入此接口的助手。关闭接收后，已有草稿仍可处理。</p>
          {grants.map(([key,name])=><label key={key}><input type="checkbox" checked={queue.access[key]} disabled={busy}
            onChange={e=>sync({...queue.access,[key]:e.target.checked})}/>{name}</label>)}
          <button onClick={()=>copy(JSON.stringify({mcpServers:{zhishi:{command:queue.executable,args:["--notes-mcp"]}}},null,2),"mcp")}>
            <Copy/>{copied==="mcp"?"配置已复制":"复制 MCP 配置"}</button>
          <p>配置包含本机程序路径，请勿公开。此接口不监听网络端口，不能直接粘贴到官网聊天框使用。</p>
        </section>
      </>}
    </>}
    {draft && <>
      <div className="zs-row"><strong>{draft.plan?"计划预览":draft.pieces.length+" 条内容"}</strong>
        <button onClick={reset}>返回{tab}</button></div>
      {draft.plan?<pre>{draft.plan}</pre>:<>
        <label>笔记标题<input value={draft.title} maxLength={120} disabled={!!target} onChange={e=>preview({...draft,title:e.target.value})}/></label>
        <label>保存到<select value={target} onChange={e=>choose(e.target.value)}>
          <option value="">{askAppend?"选择要追加的笔记":"新建知识笔记"}</option>
          {books.map(n=><option key={n.id} value={n.id}>追加至 {n.document.section} / {n.document.title}</option>)}
        </select></label>
        {target?<p>追加后整篇笔记将仅存本机，不再参与同步。已同步的远端副本不会自动删除。</p>:<>
          <label>分区<input value={draft.category} placeholder={example?.section || "按标签自动归档"} maxLength={200} onChange={e=>preview({...draft,category:e.target.value})}/></label>
          <div className="zs-tags">{(example?.tags || draft.tags).map(tag=><span key={tag}>#{tag}</span>)}</div>
        </>}
        <div className="zs-sheets">{draft.pieces.map((p,i)=><section key={i}>
          <small>{p.excerpt.source} · {p.excerpt.role}{p.missing?" · 待补图":""}</small>
          {p.question && <h4>{p.question.slice(0,400)}</h4>}<pre>{p.answer.slice(0,1800)}{p.answer.length>1800?"…（仅截短预览）":""}</pre>
        </section>)}</div>
      </>}
    </>}
    {manual && <textarea readOnly aria-label="手动复制" value={manual} onFocus={e=>e.target.select()}/>}
    {message && <p role="status">{message}</p>}
    </div>
    {problem && <div role="alert">{problem}</div>}
    <footer>
      <small>{busy?"正在处理…":draft?.plan?"下一步可调整任务层级":tab==="历史文件"&&!draft?"已选 "+picked.length+" 条":"仅保存确认的内容，不会发给 AI"}</small>
      <button disabled={busy} onClick={close}>取消</button>
      {draft?<button className="primary" disabled={busy||!draft.title.trim()||askAppend&&!target||count>2048} onClick={send}>
        {draft.plan?"预览任务":target?"确认追加":"保存到知识笔记"}<ArrowRight/></button>:
       tab==="粘贴笔记"?<button className="primary" disabled={!raw.trim()} onClick={()=>parse(raw)}>预览<ArrowRight/></button>:
       tab==="历史文件"?<button className="primary" disabled={busy||!picked.length} onClick={()=>{
         if (merge && count>2048) {warn("合并超过 2048 条内容，请减少选择。");return;}
         if (merge || picked.length===1) {warn("");preview(combine(picked));} else send();
       }}>{merge || picked.length<=1?"预览":"导入 "+picked.length+" 篇"}<ArrowRight/></button>:null}
    </footer>
  </dialog>;
}
