import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NoteRoutes, destination, noteService, pinnedProvider, rememberFiling, savedFiling, type FilingChoice, type NoteProvider } from "./NoteServicePicker";
import { classify, FilingDialog } from "./CollectionFiling";
import { customReady, type ServiceConfig } from "./serviceConfig";
import { ChevronDown, ArrowRight, BookmarkPlus, Check, ClipboardPaste, Copy, FileArchive, Inbox, LockKeyhole, NotebookPen, RefreshCw, X } from "lucide-react";
import { call, native, type Entry, type Data } from "./model";
import { readZS, zsPrompt, compileNote, type Intake } from "./noteIntake";
import { combine, historyFrom } from "./historyImport";
import { readHistoryFiles } from "./historyFiles";
import { readableNote } from "./noteTree";
import { listen } from "@tauri-apps/api/event";
import type { Website } from "./officialLayout";
import { afterSiteDialog } from "./AnswerModes";
import { codeCount, webAnswer, type Snapshot } from "./webAnswer";
import { collectionSample } from "./collectionAI";
import { quickIntake } from "./quickIntake";
import "./intake.css";
import {MaterialAccess} from "./MaterialAccess";

type Grant = {drafts:boolean; titles:boolean; study:boolean};
type Draft = {title:string;targetId?:string;format:string;action?:string};
type Queue = {access:Grant; executable:string; pending:{id:string;draft:Draft}[]};
const readDraft = (draftId:string)=>call<Draft>("note_inbox",{draftId});
type Props = {
  arrange:(input:import("./practicePlan").PlanRequest)=>Promise<void>;
  data:Data; token:string; source:"ChatGPT 官网"|"Gemini 官网"; web:boolean; website:Website;
  undo:(entry:Entry)=>Promise<void>; addPieces:(pieces:Intake["pieces"])=>void;
  save:(input:Intake[],target:string,quiet?:boolean)=>Promise<{id:string;count:number;entry:Entry}>;
  view:(id:string)=>void; plan:(text:string,id?:string)=>void;
};
type Tab="MCP 收件箱"|"资料授权"|"历史文件"|"高级"|"粘贴内容";
const tabs:Tab[]=["MCP 收件箱","资料授权","历史文件","高级"];
const grants: [keyof Grant,string][]=[
  ["drafts","接收笔记、追加和计划草稿"],
  ["titles","允许搜索普通笔记的标题和编号，不含摘录笔记"],
  ["study","允许读取学习统计和专注明细，沿用隐私设置中的权限"],
];
export const manageInbox=(update?:Grant,dismiss?:string)=>call<Queue>("note_inbox",{update,dismiss});
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);


type Receipt = { entry:Entry; text:string } | { entry?:undefined; text:string; paste?:boolean };
type Summary = {count:number; latest:string|null};
type Seed = {draft?:Intake; paste?:boolean};
type Offer = {owner:Props;local:boolean;snapshot:Snapshot;count:number};

async function copiedAnswer() {
  if (navigator.clipboard?.read) {
    try {
      const [item] = await navigator.clipboard.read();
      if (item) {
        const asText = async (type:string) => {
          if (!item.types.includes(type)) return "";
          const b=await item.getType(type);
          if (b.size > 8_000_000) return "";
          return b.text();
        };
        const [text,html]=await Promise.all([asText("text/plain"),asText("text/html")]);
        return {text,html};
      }
    } catch { /* Try the text-only API when rich clipboard access is unavailable. */ }
  }
  return {text:await navigator.clipboard.readText(),html:""};
}

export function IntakeButton(props:Props) {
  const [open,set]=useState<Seed>();
  const [receipt,tell]=useState<Receipt>();
  const [summary,seen]=useState<Summary>();
  const [saving,spin]=useState(false);
  const [progress,describe]=useState("");
  const [partial,review]=useState<{input:Intake;owner:Props;local:boolean}>();
  const [offer,showOffer]=useState<Offer>();
  const active=useRef(false), working=useRef(false);
  const routes=useContext(NoteRoutes);
  const latest=useRef({open,props,routes});
  latest.current={open,props,routes};
  const surface=document.querySelector(".chat-main");
  const showWeb=props.web;
  useEffect(()=>{
    active.current=true;
    return ()=>{active.current=false;};
  },[]);
  useEffect(()=>{
    if (!receipt) return;
    const id=window.setTimeout(()=>tell(undefined),12000);
    return ()=>clearTimeout(id);
  },[receipt]);
  // Only count and newest ID leave the database on a background check.
  useEffect(()=>{
    if (!native) return;
    let stopped=false, checking=false;
    const poll=async()=>{
      if (document.hidden || checking) return;
      checking=true;
      try {
        const next=await call<Summary>("note_inbox",{summary:true});
        if(!stopped) seen(old=>old?.latest===next.latest && old?.count===next.count ? old:next);
      } catch { /* Opening the inbox surfaces an actionable error. */ }
      finally {checking=false;}
    };
    void poll();
    const timer=setInterval(poll,8000);
    window.addEventListener("focus",poll);
    document.addEventListener("visibilitychange",poll);
    return ()=>{stopped=true;clearInterval(timer);window.removeEventListener("focus",poll);document.removeEventListener("visibilitychange",poll);};
  },[!!open]);

  const [filing,selectFiling]=useState<{input?:Intake; choice?:FilingChoice; owner:Props}>();
  const [job,showJob]=useState<AbortController>();
  async function file(input:Intake,owner:Props,choice?:FilingChoice,service?:ServiceConfig) {
    let prefix="已收藏至 ";
    let draft=input;
    if(choice==="ai" && service){
      // Check identical saved clips before spending a model request. Recheck on commit.
      compileNote(input,owner.data.notes,undefined,"preview","");
      const controller=new AbortController();
      if(active.current)showJob(controller);
      try {
        draft=await classify(input,service,owner.token,controller);
        prefix="AI 已归档至 ";
      } catch {
        draft={...input,category:"待整理",tags:[]};
        prefix=controller.signal.aborted?"已停止或超时，原文已保存至 ":"AI 未能分类，原文已保存至 ";
      } finally {if(active.current)showJob(undefined);}
    }
    const {entry}=await owner.save([draft],"",true);
    const capture=input.capture;
    const summary=capture ? [capture.demos && capture.demos+" 个演示",capture.images && capture.images+" 张图片",
      capture.practices && "自测可选，不判分",capture.notices?.some(n=>n.includes("文件卡片"))&&"附件仅文字",
      capture.missing.length && capture.missing.length+" 项未保存"].filter(Boolean).join(" · ") : "";
    if(active.current) tell({entry,text:prefix+entry.document?.section+" · "+entry.document?.title+(summary?" · "+summary:"")});
  }
  async function choose(choice:FilingChoice, selected:NoteProvider, service:ServiceConfig){
    if(!filing || working.current)return;
    const {input,owner}=filing;
    working.current=true;spin(true);selectFiling(undefined);
    try {
      let remembered=true;
      try{await rememberFiling(choice,selected,service);}catch{remembered=false;}
      if(input) await file(input,owner,choice,service);
      else tell({text:!remembered?"归档设置保存失败，请检查本机存储。":choice==="ai"?
        "下次收藏将由 "+destination(service)+" 归档":"下次收藏将仅在本机分类"});
    }catch(e){if(active.current)tell({text:errorText(e)});}
    finally{working.current=false;if(active.current)spin(false);}
  }
  async function selectMode(owner:Props,input?:Intake){
    const service=noteService(latest.current.routes,pinnedProvider());
    const choice=await savedFiling(service);
    if(input?.capture && !choice)return file(input,owner,"local",service);
    if(choice && input && (choice==="local" || service.provider!=="api" || customReady(service,owner.token)))
      return file(input,owner,choice,service);
    if(active.current)selectFiling({owner,input,choice});
  }
  async function capture(confirmed?:{owner:Props;input:Intake;local:boolean}|Offer,local=confirmed?.local??false,withCode=false){
    if(working.current)return;
    const owner=confirmed?.owner??latest.current.props;
    working.current=true;spin(true);tell(undefined);review(undefined);showOffer(undefined);
    try{
      let input=confirmed&&"input" in confirmed?confirmed.input:undefined;
      if(!input){
        let snapshot=confirmed&&"snapshot" in confirmed?confirmed.snapshot:undefined;
        if(!snapshot){
          describe("正在读取窗口中间的回答…");
          if(local)await afterSiteDialog();
          if(!active.current||!latest.current.props.web||latest.current.props.website!==owner.website)return;
          const raw=await call<string>("official",{site:owner.website,action:"capture-answer"});
          if(!active.current||!latest.current.props.web||latest.current.props.website!==owner.website)return;
          snapshot=JSON.parse(raw) as Snapshot;
          const count=codeCount(snapshot);
          if(count){showOffer({owner,local,snapshot,count});return}
        }
        describe("正在检查图片和演示能否离线打开…");
        input=await webAnswer(snapshot,owner.website,undefined,withCode);
        if(!active.current||!latest.current.props.web||latest.current.props.website!==owner.website)return;
        if(input.capture?.missing.length){review({owner,input,local});return}
      }
      describe("");
      if(local)await file(input,owner,"local");
      else await selectMode(owner,input);
    }catch(e){
      if(active.current)tell({text:errorText(e),paste:true});
    }finally{working.current=false;if(active.current){spin(false);describe("")}}
  }
  async function collect(action:"save"|"basket"|"copy", selected="",html="") {
    if(working.current || latest.current.open || !latest.current.props.web ||
      document.querySelector("dialog[open], .shade")) return;
    working.current=true;spin(true);tell(undefined);
    try {
      if(action==="copy"){
        try {({text:selected,html}=await copiedAnswer());}
        catch { if(active.current)set({paste:true}); return; }
      }
      if(!active.current || !latest.current.props.web || latest.current.open) return;
      const now=latest.current.props;
      const input=quickIntake(selected,html,now.source);
      if(input.plan || input.append){set({draft:input});return;}
      if(action==="basket"){now.addPieces(input.pieces);return;}
      if(input.collected)await selectMode(now,input);
      else await file(input,now);
    } catch(e) { if(active.current)tell({text:errorText(e),paste:action==="copy"}); }
    finally {working.current=false;if(active.current)spin(false);}
  }
  useEffect(()=>{
    if(!showWeb) return;
    let disposed=false;
    const off=native ? listen<[Website,"save"|"basket",string]>("official-selection",({payload:[site,action,text]})=>{
      if(!disposed && site===props.website && (action==="save" || action==="basket") && typeof text==="string")
        void collect(action,text);
    }).catch(()=>undefined) : undefined;
    const key=(e:KeyboardEvent)=>{
      if (!e.ctrlKey || !e.shiftKey || e.key.toLowerCase()!=="v" || e.repeat ||
        document.querySelector("dialog[open], .shade") ||
        (e.target as Element)?.closest?.('input,textarea,[contenteditable=true]')) return;
      e.preventDefault(); void collect("copy");
    };
    window.addEventListener("keydown",key);
    return ()=>{disposed=true;void off?.then(stop=>stop?.());window.removeEventListener("keydown",key);};
  },[props.website,showWeb]);
  async function undo(entry:Entry){
    if(working.current)return;
    working.current=true;spin(true);
    try {await props.undo(entry);tell({text:"已撤销本次收藏"});}
    catch(e){tell({text:errorText(e)});}
    finally{working.current=false;spin(false);}
  }
  return <>
    <div className="zs-collect">
      {showWeb && <button disabled={saving} title="收藏窗口中间的回答、对应提问和演示。按住 Shift 点击仅在本机分类。含附件时会临时保存网页，处理后清除。" aria-label="收藏回答"
        onClick={e=>void capture(undefined,e.shiftKey)}><BookmarkPlus/><span>{job?"归档中":saving?"收藏中":"收藏回答"}</span></button>}
      {showWeb && <button className="zs-options" title="收藏归档方式" aria-label="收藏归档方式" disabled={saving}
        onClick={()=>void selectMode(props).catch(()=>tell({text:"无法读取归档设置"}))}><ChevronDown/></button>}
      {showWeb && <button type="button" disabled={saving} aria-label="收藏已复制的回答" title="收藏复制内容 · Ctrl+Shift+V" onClick={()=>void collect("copy")}><ClipboardPaste/></button>}
      <button title="MCP 收件箱、历史文件和高级导入" aria-label="打开 MCP 收件箱" disabled={saving} onClick={()=>{tell(undefined);set({});}}>
        <Inbox/>MCP{!!summary?.count && <b>{summary.count}</b>}
      </button>
    </div>
    {progress && surface && !partial && createPortal(<div className="qa-hint zs-feedback" role="status">{progress}</div>,surface)}
    {offer && createPortal(<CodeOffer count={offer.count} close={()=>showOffer(undefined)}
      save={withCode=>void capture(offer,offer.local,withCode)}/>,document.querySelector(".shell")||document.body)}
    {partial && createPortal(<PartialAnswer input={partial.input} close={()=>review(undefined)}
      accept={()=>void capture(partial)}/>,document.querySelector(".shell")||document.body)}
    {filing && createPortal(<FilingDialog
      localOnce={!filing.input?()=>{selectFiling(undefined);void capture(undefined,true);}:undefined}
      choice={filing.choice} preview={filing.input ? collectionSample(filing.input).slice(0,160) : undefined} choose={choose}
      close={()=>selectFiling(undefined)}/>,document.querySelector(".shell") || document.body)}
    {job && surface && createPortal(<div className="qa-hint zs-feedback" role="status">
      <span>AI 正在整理本次收藏…</span><button onClick={()=>job.abort()}>停止并保存原文</button>
    </div>,surface)}
    {receipt && surface && createPortal(<div className="qa-hint zs-feedback" role="status">
      {receipt.entry && <Check/>}<span title={receipt.text}>{receipt.text}</span>
      {receipt.entry ? <>
        <button disabled={saving} onClick={()=>{props.view(receipt.entry.id);tell(undefined);}}>查看笔记</button>
        <button disabled={saving} onClick={()=>undo(receipt.entry)}>撤销</button>
      </> : receipt.paste && <button onClick={()=>{tell(undefined);set({paste:true});}}>手动粘贴</button>}
      <button aria-label="关闭收藏提示" onClick={()=>tell(undefined)}><X/></button>
    </div>,surface)}
    {open && createPortal(<IntakeDialog {...props} seed={open} summary={summary}
      close={()=>set(undefined)}/>,document.querySelector('.shell') || document.body)}
  </>;
}

function CodeOffer({count,save,close}:{count:number;save:(withCode:boolean)=>void;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[]);
  return <dialog ref={ref} className="zs-inbox zs-filing" onCancel={close} aria-label="收藏 HTML 演示">
    <header><BookmarkPlus/><strong>发现可交互的 HTML 代码</strong><button aria-label="取消收藏" onClick={close}><X/></button></header>
    <div className="zs-inbox-body">
      <p>回答里有 {count} 份完整网页代码。可以在本机隔离试运行，直接放到笔记的原位置。</p>
      <small>无需下载。演示不能联网，试运行失败时可保留原代码。</small>
    </div>
    <footer><button onClick={()=>save(false)}>仅保留原文</button>
      <button className="primary" onClick={()=>save(true)}>连同演示收藏</button></footer>
  </dialog>
}

function PartialAnswer({input,close,accept}:{input:Intake;close:()=>void;accept:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[]);
  const {demos,images,missing}=input.capture!;
  return <dialog ref={dialog} className="zs-inbox zs-filing" onCancel={close} aria-label="部分内容无法离线保存">
    <header><BookmarkPlus/><strong>部分内容无法离线保存</strong><button aria-label="关闭" onClick={close}><X/></button></header>
    <div className="zs-inbox-body">
      <strong>{input.title}</strong>
      <p>可保留正文、{demos} 个演示和 {images} 张图片。</p>
      {input.capture?.notices?.map(note=><p key={note}>{note}。</p>)}
      <p>有 {missing.length} 项尚未加载、依赖网络或格式暂不支持。可以先在官网展开再试，或在笔记原位置留下提示。</p>
      {input.capture?.reasons?.map(reason=><p key={reason}>{reason}。</p>)}
      <div className="zs-sample">{missing.slice(0,5).join("、")}{missing.length>5?"…":""}</div>
    </div>
    <footer><button onClick={close}>返回官网</button><button className="primary" onClick={accept}>仅保存可用内容</button></footer>
  </dialog>
}

function IntakeDialog({data,source,save,view,plan,arrange,seed,summary,close}:Props & {seed:Seed;summary?:Summary;close:()=>void}) {
  const box=useRef<HTMLDialogElement>(null), input=useRef<HTMLTextAreaElement>(null);
  const [tab,show]=useState<Tab>(seed.paste?"粘贴内容":seed.draft?"高级":"MCP 收件箱");
  const [discard,setDiscard]=useState("");
  const [raw,write]=useState(""), [message,say]=useState(""), [problem,warn]=useState("");
  const [target,choose]=useState(""), [busy,wait]=useState(false);
  const [queue,update]=useState<Queue>(), [pending,selectDraft]=useState("");
  const [items,list]=useState<Intake[]>([]), [filter,search]=useState(""), [page,jump]=useState(0);
  const [selection,select]=useState<number[]>([]), [merge,join]=useState(false);
  const [skipped,skip]=useState(0), [draft,preview]=useState<Intake|undefined>(seed.draft);
  const [copied,copyOK]=useState(""), [manual,fallback]=useState("");
  const books=useMemo(()=>data.notes.filter(n=>n.kind==="知识笔记").map(readableNote),[data.notes]);
  const matches=useMemo(()=>items.map((item,i)=>({item,i})).filter(({item})=>item.title.toLowerCase().includes(filter.trim().toLowerCase())),[items,filter]);
  const picked=selection.map(i=>items[i]).filter(Boolean);
  const ready=draft?[draft]:tab==="历史文件"?picked:[];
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
  function reset() {setDiscard("");preview(undefined);choose("");selectDraft("");warn("");say("");fallback("");copyOK("");}
  const sync=(flags?:Grant,id?:string)=>recover(async()=>update(await manageInbox(flags,id)));
  function go(t:Tab){ reset();show(t);write(""); }
  function setup(addCodex:boolean,inspect=false){
    void recover(async()=>say(await call<string>("note_mcp_setup",{addCodex,inspect})));
  }
  useEffect(()=>{
    if(tab==="MCP 收件箱" && !draft && native && !busy)void sync();
  },[tab,summary,!!draft]);
  const copy=async(text:string, key:string)=>{
    fallback("");
    try{await navigator.clipboard.writeText(text);copyOK(key);}
    catch{fallback(text);copyOK("");}
  };
  function parse(text:string){
    write(text);reset();
    try {preview(tab==="粘贴内容"?quickIntake(text,"",source):readZS(text,source));} catch(e) {warn(errorText(e));}
  }
  const fromClipboard=async()=>{
    try {parse(await navigator.clipboard.readText());}
    catch {warn("未能读取剪贴板，请在下方按 Ctrl + V。");input.current?.focus();}
  };
  useEffect(()=>{
    const node=box.current!;
    node.showModal();
    input.current?.focus();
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
        catch {say("笔记已保存，草稿未能移除。请在 MCP 收件箱中手动移除。");resetAfterSave();return;}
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
    <header><NotebookPen/><strong>记入知时</strong><small><LockKeyhole/>草稿留在本机</small>
      <button aria-label="关闭导入" disabled={busy} onClick={close}><X/></button>
    </header>
    <nav>{tabs.map(t=><button key={t} aria-pressed={t===tab} disabled={busy} onClick={()=>go(t)}>{t}</button>)}</nav>
    <div className="zs-inbox-body">
    {!draft && tab==="资料授权" && (native?<MaterialAccess data={data} arrange={arrange}/>:<p>仅桌面版可使用本机 MCP。</p>)}
    {!draft && tab==="粘贴内容" && <>
      <p>无法自动读取剪贴板。在下方粘贴要收藏的文字，即可预览。</p>
      <textarea ref={input} aria-label="粘贴回答" value={raw} onChange={e=>write(e.target.value)}
        onPaste={e=>{const t=e.clipboardData.getData("text/plain");if(t){e.preventDefault();parse(t);}}}/>
    </>}
    {!draft && tab==="高级" && <>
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
    {!draft && tab==="MCP 收件箱" && <>
      <div className="zs-row zs-count"><Inbox/><strong>待确认{queue?.pending.length?" · "+queue.pending.length:""}</strong>
        <button onClick={()=>sync()} disabled={!native||busy}><RefreshCw/>刷新</button></div>
      {!native && <p>本地助手仅在知时桌面版中提供。</p>}
      {queue && <>
        {!queue.pending.length && <div className="zs-empty">
          <strong>{queue.access.drafts?"等待助手发来草稿":"让本机助手直接把对话整理成笔记"}</strong>
          <p>{queue.access.drafts?"在「内置问答」发送「/create_note 标题和正文」或以「请调用知时的 create_note」开头。只整理本条消息，可附图。外部助手需单独接入。":
            "开启接收后，助手可以提交草稿。你确认后才会写入笔记或计划书。"}</p>
        </div>}
        {queue.pending.map(({id,draft:row})=>{
          const isPlan=row.format==="zhishi-plan", append=row.action==="append";
          return <div className="zs-row zs-pending" key={id}>
            <button className="zs-open-draft" title={row.title} disabled={busy} onClick={()=>recover(async()=>{
              const full=await readDraft(id);
              const d=readZS(JSON.stringify(full),"知时 MCP");
              reset();selectDraft(id);preview(d);
              if(d.append && books.some(n=>n.id===full.targetId))choose(full.targetId!);
            })}>
              <small>{isPlan?"计划":append?"追加":"笔记"}</small><strong>{row.title}</strong>
              <span>预览</span>
            </button>
            {discard===id ? <>
              <button disabled={busy} onClick={()=>setDiscard("")}>取消</button>
              <button disabled={busy} onClick={()=>{setDiscard("");void sync(undefined,id);}}>确认丢弃</button>
            </>:<>
              {!isPlan && !append && <button className="primary" disabled={busy} onClick={()=>recover(async()=>{
                const item=readZS(JSON.stringify(await readDraft(id)),"知时 MCP");
                if(item.plan || item.append)throw Error("请先预览并确认目标。");
                await save([item],"",true);
                try {update(await manageInbox(undefined,id));say("已保存到知识笔记 · "+item.title);}
                catch {warn("笔记已保存，草稿未能移除。请刷新后丢弃此草稿。");}
              })}>保存笔记</button>}
              <button disabled={busy} onClick={()=>setDiscard(id)}>丢弃</button>
            </>}
          </div>;
        })}
        <section className="zs-grants">
          <strong>本机助手权限</strong>
          <p>权限适用于接入此接口的所有本机助手。关闭接收后，仍可处理已有草稿。</p>
          {grants.map(([key,name])=><label key={key}><input type="checkbox" checked={queue.access[key]} disabled={busy}
            onChange={e=>sync({...queue.access,[key]:e.target.checked})}/>{name}</label>)}
        </section>
        <section className="zs-setup">
          <strong>连接本机 Codex</strong>
          {!queue.access.drafts && <p>当前未开启接收草稿。即使已注册，提交也会被拒绝。</p>}
          <p>ChatGPT 和 Gemini 官网页面不能直接调用本机工具，请用「收藏」。在本机 Codex 中使用时，先检查接入。添加会将程序路径写入 Codex 的全局 MCP 配置。</p>
          <div className="zs-row">
            <button className="primary" disabled={busy} onClick={()=>setup(true)}>添加到 Codex</button>
            <button disabled={busy} onClick={()=>setup(false,true)}>检查 Codex 接入</button>
            <button disabled={busy} onClick={()=>setup(false)}>本机自检</button>
            <button disabled={busy} onClick={()=>copy(JSON.stringify({mcpServers:{zhishi:{command:queue.executable,args:["--notes-mcp"]}}},null,2),"mcp")}>
              <Copy/>{copied==="mcp"?"配置已复制":"复制通用配置"}</button>
          </div>
          <details><summary>手动配置</summary>
            <p>在支持本地 stdio 的客户端中添加名为 zhishi 的服务器。以下路径仅供自己使用，请勿公开。</p>
            <pre>{"程序  "+queue.executable+"\n参数  --notes-mcp"}</pre>
          </details>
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
        {target?<p>开启加密同步后，追加的摘录随整篇笔记同步。整篇不参与知识库问答。</p>:<>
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
    </div>
    {message && <div role="status" className="zs-result">{message}</div>}
    {problem && <div role="alert">{problem}</div>}
    <footer>
      <small>{busy?"正在处理…":tab==="资料授权"?"关闭窗口不会提前撤销授权":draft?.plan?"下一步可调整任务层级":tab==="历史文件"&&!draft?"已选 "+picked.length+" 条":"入库后可加密同步"}</small>
      <button disabled={busy} onClick={close}>{tab==="资料授权"?"关闭":"取消"}</button>
      {draft?<button className="primary" disabled={busy||!draft.title.trim()||askAppend&&!target||count>2048} onClick={send}>
        {draft.plan?"预览任务":target?"确认追加":"保存到知识笔记"}<ArrowRight/></button>:
       (tab==="高级"||tab==="粘贴内容")?<button className="primary" disabled={!raw.trim()} onClick={()=>parse(raw)}>预览<ArrowRight/></button>:
       tab==="历史文件"?<button className="primary" disabled={busy||!picked.length} onClick={()=>{
         if (merge && count>2048) {warn("合并超过 2048 条内容，请减少选择。");return;}
         if (merge || picked.length===1) {warn("");preview(combine(picked));} else send();
       }}>{merge || picked.length<=1?"预览":"导入 "+picked.length+" 篇"}<ArrowRight/></button>:null}
    </footer>
  </dialog>;
}
