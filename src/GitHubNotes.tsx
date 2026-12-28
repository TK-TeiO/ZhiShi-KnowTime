import { useEffect, useRef, useState, type RefObject } from "react";
import { Github, X, Cloud, CloudAlert, RefreshCw, Check, LockKeyhole, Copy } from "lucide-react";
import { call, native, type Data } from "./model";
import { repoName, type Remote } from "./noteSync";
import { changeBook, petWrites, readPetState, usePetMemory } from "./petStore";
import type { usePrivateTraits } from "./PrivateTraits";
import { traitWrites } from "./PrivateTraits";
import type { Binding, Collision, Decision } from "./librarySync";
import { importCode, newCode, unseal } from "./syncVault";
import { readLibrary } from "./librarySync";
import { transfer } from "./libraryTransfer";
import { noteChangeStatus } from "./noteRecovery";
import "./githubNotes.css";

const reason=(e:unknown)=>e instanceof Error?e.message:String(e);
const keyStore=(action:"load"|"save"|"forget",id:string,code?:string)=>
  call<string>("sync_key",{action,id,code});
const read=(target:Binding["target"],hash:string,legacy=false)=>
  call<string>("github_read",{target,hash,library:!legacy});
type TraitsHook=ReturnType<typeof usePrivateTraits>;
type Result={ok:boolean; text:string; up:number; down:number};
const failed=(text:string):Result=>({ok:false,text,up:0,down:0});

export function useGitHubNotes(
  d:Data, ref:RefObject<Data>, patch:(p:Partial<Data>)=>void,
  ready:()=>Promise<number>, editing:()=>boolean, traits:TraitsHook,
){
  const vault=d.librarySync;
  const old=d.github;
  const pet=usePetMemory();
  const [busy,setBusy]=useState(false), [error,fail]=useState(""), [progress,report]=useState("");
  const [refresh,update]=useState(0);
  const [clashes,showClashes]=useState<Collision[]>([]);
  const [panel,showPanel]=useState(false);
  const running=useRef(false);
  const clean=useRef<{data:Data;pet:typeof pet.book;traits:typeof traits.syncData} | undefined>(undefined);
  const editor=useRef(editing);editor.current=editing;
  const currentTraits=useRef(traits);currentTraits.current=traits;
  const [lastCheck,checked]=useState(0);
  const [online,setOnline]=useState(navigator.onLine);
  useEffect(()=>{
    const update=()=>setOnline(navigator.onLine);
    window.addEventListener("offline",update);
    window.addEventListener("online",update);
    return ()=>{window.removeEventListener("offline",update);window.removeEventListener("online",update)};
  },[]);
  const noteStatus=noteChangeStatus(vault,online);
  const sync=vault?{...vault,enabled:!!vault.allContent&&vault.enabled}:old?{...old,enabled:false}:undefined;
  useEffect(()=>{
    if(clean.current&&(clean.current.data!==d||clean.current.pet!==pet.book||clean.current.traits!==traits.syncData))clean.current=undefined;
  },[d,pet.book,traits.syncData]);
  const status=busy?progress||"正在同步…":error||(!vault?old?"旧版已暂停，待升级":"未连接":
    !vault.allContent?"待确认全部笔记":!vault.enabled?"已暂停":clashes.length?"请核对冲突":progress||vault.result||"等待同步");
  function configure(next?:Binding) {
    if(running.current)return;
    fail("");report("");showClashes([]);checked(0);
    patch({librarySync:next,github:next&&!next.generation&&d.github?{...d.github,enabled:false}:undefined});
  }
  async function run(choices:Record<string,Decision>={},external=false,opened?:{sha:string;raw:string}):Promise<Result>{
    const state=ref.current.librarySync;
    if(!state)return failed("请先在 GitHub 面板开启加密同步。");
    if(!state.allContent)return failed("在 GitHub 面板确认同步全部笔记后才能继续。");
    if(!state.enabled||external&&!state.agent)return failed("此设备尚未允许这次同步。");
    if(running.current)return failed("正在同步，请等本次完成。");
    running.current=true;setBusy(true);fail("");report("正在检查版本…");
    try {
      await ready();
      const data=ref.current;
      const petState=readPetState();
      const traitsState=currentTraits.current.readSync();
      function guard(){
        if(ref.current!==data||data.librarySync!==state||readPetState().book!==petState.book||
          currentTraits.current.readSync()!==traitsState)
          throw Error("本机有新变化，保留修改并稍后重新核对。");
        if(editor.current())throw Error("等编辑保存或问答结束后再同步。");
        if(!currentTraits.current.available||traitWrites.blocked||petWrites.blocked||readPetState().status!=="已保存")
          throw Error("学习或桌宠记忆还未安全保存，暂缓同步。");
      }
      guard();
      const code=await keyStore("load",state.keyId);
      const key=await importCode(code);
      const unchanged=clean.current?.data===data&&clean.current.pet===petState.book&&clean.current.traits===traitsState;
      const target=state.target;
      const result=await transfer({data,pet:petState.book,traits:traitsState},state,key,{
        scan:()=>call<Remote>("github_scan",{repo:target.repo,interactive:false,expected:target}),
        read:(hash,legacy)=>!legacy&&hash===opened?.sha?Promise.resolve(opened.raw):read(target,hash,legacy),
        write:(raw,previous)=>call<string>("github_put_library",{target,previous:previous??null,raw}),
      },guard,choices,report,code,unchanged);
      if(!result.merged){
        showClashes(result.conflicts);
        throw Error("有 "+result.conflicts.length+" 处变更需要核对，暂未覆盖任何一方。");
      }
      guard();
      const {uploaded:up,downloaded:down,merged,base,sha,generation,legacyCopies}=result;
      const text=result.restored?"已从仓库恢复 "+merged.data.notes.length+" 篇笔记和手记、"+merged.data.logs.length+" 段专注等资料":
        "已同步 · 上传 "+up+" 条，接收 "+down+" 条"+
        (legacyCopies?"，保留 "+legacyCopies+" 个旧笔记冲突副本":"")+
        (result.copies?"，保留 "+result.copies+" 个笔记冲突副本":"");
      const last=Date.now();
      if(up||down||sha!==state.sha||!state.last||state.notesPending){
        if(different(traitsState,merged.traits))currentTraits.current.applySync(merged.traits);
        if(different(petState.book,merged.pet))changeBook(()=>merged.pet);
        patch({...merged.data,github:undefined,librarySync:{...state,sha,generation,base,last,result:text,notesPending:undefined}});
        if(down||result.copies)update(v=>v+1);
        await ready();
        if(traitWrites.blocked||petWrites.blocked)throw Error("私有记录保存失败。请重新打开知时后核对，两端变更可能未完整保存。");
      }
      if(!down&&readPetState().book===petState.book&&currentTraits.current.readSync()===traitsState&&
        (ref.current===data||ref.current.librarySync?.last===last&&Object.keys(data).every(k=>k==="librarySync"||k==="github"||data[k as keyof Data]===ref.current[k as keyof Data])))
        clean.current={data:ref.current,pet:petState.book,traits:traitsState};
      showClashes([]);checked(last);report(text);
      return {ok:true,text,up,down};
    }catch(e){
      const text=reason(e);fail(text);report("");return failed(text);
    }finally{running.current=false;setBusy(false);}
  }
  const latest=useRef(run);latest.current=run;
  const enabled=native&&vault?.enabled&&vault.allContent;
  useEffect(()=>{
    if(!enabled)return;
    const runNow=()=>{void latest.current();};
    if(clean.current)return;
    const timer=window.setTimeout(runNow,3500);
    return ()=>clearTimeout(timer);
  },[enabled,vault?.keyId,d.items,d.notes,d.logs,d.schedule,d.weekTemplates,d.chat,d.filingRules,d.study,d.theme,
    d.petId,d.autoPet,d.petMotion,d.petSize,d.mode,d.countdownMinutes,d.focusMinutes,d.restMinutes,
    d.scheduleStep,d.book,d.task,d.lastChatModel,d.provider,d.model,d.newChatMode,d.petService,pet.book,traits.syncData]);
  useEffect(()=>{
    if(!enabled)return;
    const runNow=()=>{void latest.current();};
    window.addEventListener("online",runNow);
    const timer=window.setInterval(runNow,90000);
    return ()=>{clearInterval(timer);window.removeEventListener("online",runNow);};
  },[enabled]);
  useEffect(()=>{
    if(!enabled||!vault?.agent)return;
    let alive=true,pending=false;
    const timer=window.setInterval(async()=>{
      if(!alive||pending)return;
      pending=true;
      try{
        const id=await call<number|null>("sync_poll");
        if(!alive||!id)return;
        const {ok,up,down}=await latest.current({},true);
        await call("sync_reply",{id,ok,up,down});
      }catch{if(alive)fail("外部 AI 的同步请求未能完成。");}
      finally{pending=false;}
    },1800);
    return ()=>{alive=false;window.clearInterval(timer);};
  },[enabled,vault?.agent,vault?.keyId]);
  async function command(action:"run"|"status"){
    if(!vault){
      showPanel(true);
      return "请在 GitHub 面板开启多设备加密同步。";
    }
    if(action==="status")return status+(vault.last?" · 最近核对 "+new Date(lastCheck||vault.last).toLocaleString():"");
    const result=await run();
    if(!result.ok)showPanel(true);
    return result.text;
  }
  return {sync,vault,status,noteStatus,command,panel,showPanel,clashes,error,busy,run,configure,lastCheck,old,
    refresh};
}
function different(a:unknown,b:unknown){return JSON.stringify(a)!==JSON.stringify(b);}
type Controls=ReturnType<typeof useGitHubNotes>;

export function GitHubNotes({controls:c,count}:{controls:Controls;count:number}){
  return <button className="gh-entry" title={count+" 篇可同步笔记 · "+c.status} onClick={()=>c.showPanel(true)}>
    <Github/> GitHub
    <span data-warn={!!c.error||!!c.noteStatus}>{c.busy?"同步中":c.clashes.length?"核对冲突":c.noteStatus|| (c.error?"请检查":c.sync?.enabled?"已加密":c.status)}</span>
  </button>;
}
export function LibraryPanel({controls:c}:{controls:Controls}){
  return <>
    <button className={"sync-cloud"+(c.error||(c.vault?!c.vault.allContent:c.old)?" warn":"")} title={"多设备同步 · "+c.status}
      aria-label="多设备同步" onClick={()=>c.showPanel(true)}>
      {c.busy?<RefreshCw/>:c.error||(c.vault?!c.vault.allContent:c.old)?<CloudAlert/>:<Cloud/>}
    </button>
    {c.panel&&<SyncDialog c={c}/>}
  </>;
}
function SyncDialog({c}:{c:Controls}){
  const {vault:v,old}=c;
  const dialog=useRef<HTMLDialogElement>(null);
  const [repo,setRepo]=useState(old?.target.repo??"");
  const [preview,setPreview]=useState<Remote>();
  const [saved,confirm]=useState(false),[code,enter]=useState("");
  const [checking,check]=useState(false),[error,warn]=useState("");
  const [disconnect,ask]=useState(false),[unlock,request]=useState(false);
  const [choices,choose]=useState<Record<string,Decision>>({});
  const busy=checking||c.busy;
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    let active=true;
    if(!v&&!old&&native)void call<string>("github_hint").then(h=>{
      if(active&&typeof h==="string")setRepo(value=>value||h);
    }).catch(()=>{});
    return ()=>{active=false;el.close();};
  },[]);
  function close(){if(!checking)c.showPanel(false);}
  async function attempt(fn:()=>Promise<void>){
    check(true);warn("");
    try{await fn();}catch(e){warn(reason(e));}finally{check(false);}
  }
  const inspect=()=>attempt(async()=>{
    const next=await call<Remote>("github_scan",{repo:repoName(repo),interactive:true,expected:null});
    if(!next?.target?.repo)throw Error("未能核对私有仓库。");
    setPreview(next);enter(next.library?"":newCode());confirm(false);
  });
  const connect=()=>attempt(async()=>{
    const target=v?.target??preview!.target;
    const latest=await call<Remote>("github_scan",{repo:target.repo,interactive:false,expected:target});
    if(!v&&!!latest.library!==!!preview?.library)throw Error("仓库状态已变，请返回并重新检查。");
    if(v?.sha&&!latest.library)throw Error("仓库缺少原有的加密资料。");
    const key=await importCode(code);
    const opened=latest.library?{sha:latest.library,raw:await read(target,latest.library)}:undefined;
    if(opened)readLibrary(await unseal(opened.raw,target.repoId,key),v?.generation??0);
    const keyId=v?.keyId??crypto.randomUUID();
    await keyStore("save",keyId,code.trim());
    c.configure(v?{...v,allContent:true,enabled:true}:{target,keyId,enabled:true,allContent:true,sha:opened?.sha,generation:0,base:{}});
    enter("");confirm(false);setPreview(undefined);request(false);
    await c.run({},false,opened);
  });
  const detach=()=>attempt(async()=>{
    if(v)await keyStore("forget",v.keyId);
    c.configure();enter("");setRepo("");setPreview(undefined);ask(false);request(false);
  });
  const open=(install:boolean)=>call("github_open",{install}).catch(e=>warn(reason(e)));
  const target=v?.target??preview?.target;
  const question=c.clashes.find(x=>choices[x.key]?.local!==x.local||choices[x.key]?.other!==x.other);
  return <dialog className="gh-dialog sync-dialog" ref={dialog} aria-label="GitHub 多设备同步"
    onCancel={e=>{e.preventDefault();close();}}>
    <header><Github/><h2>GitHub 多设备同步</h2>
      <button disabled={checking} onClick={close} aria-label="关闭同步面板"><X/></button>
    </header>
    {!native?<p>请在知时桌面版中连接个人私有仓库。</p>:!target?<>

      <div className="gh-target"><b><LockKeyhole/>在另一台设备接着学</b>
        <p>同步计划、任务、周历、已结束的专注、所有已保存的笔记和手记、内置问答、学习与桌宠记忆和常用偏好。</p>
      </div>
      {!!old&&<div className="gh-warn">
        <b>旧版明文同步已暂停</b>
        <p>请先在其他电脑完成旧版同步并暂停，再检查仓库、升级加密。原始笔记文件和提交历史会保留。</p>
        <button disabled={busy} onClick={()=>ask(true)}>断开旧连接</button>
        {disconnect&&<button disabled={busy} onClick={()=>void detach()}>确认断开，保留资料</button>}
      </div>}
      <label>个人私有仓库
        <input aria-label="私有仓库地址" autoComplete="off" placeholder="用户名/仓库名 或 GitHub 仓库地址"
          value={repo} onChange={e=>setRepo(e.target.value)} disabled={busy}/>
      </label>
      <p>首台电脑可以使用空仓库。换机时连接原私有仓库，首次输入恢复码。以后用这台电脑自动同步，无需重复输入。</p>
      <div className="gh-links"><button onClick={()=>void open(false)}>新建私有仓库 ↗</button>
        <button onClick={()=>void open(true)}>安装 Git for Windows ↗</button></div>
      <footer><button className="primary" onClick={inspect} disabled={busy||!repo.trim()}>
        {checking?"等待授权…":"登录并检查仓库"}</button></footer>
    </>:<>
      <div className="gh-target"><b><LockKeyhole/>{target.repo}</b>
        <span>私有仓库 · {target.branch} · 本机加密</span></div>
      {!v||unlock?<>
        {preview&&!preview.library?<>
          <b>请单独保管这份恢复码</b>
          <p>这是打开资料的钥匙。请另外保存在密码管理器里，勿发给 AI 或放进仓库。所有已连接设备和恢复码都丢失后无法找回。</p>
          <div className="sync-code"><code>{code}</code>
            <button aria-label="复制恢复码" onClick={()=>void attempt(async()=>{
              await navigator.clipboard.writeText(code);warn("已复制，请保存在安全的位置。");
            })}><Copy/></button></div>
          <label className="sync-check"><input type="checkbox" checked={saved}
            onChange={e=>confirm(e.target.checked)}/>我已另外保存恢复码</label>
        </>:<><label>输入首台设备的恢复码
          <input type="password" autoComplete="off" spellCheck={false} value={code}
            placeholder="43 位同步恢复码" onChange={e=>enter(e.target.value)}/></label>
          <p>可在原设备的同步面板点「复制恢复码」。新设备会从仓库恢复资料，本机已有的内容会与仓库双向合并，冲突时请你选择。</p></>}
        {!!preview&&!!Object.keys(preview.files).length&&<p className="gh-warn">
          {preview.library?"已有加密资料包，旧版笔记目录不再合并。":"首次创建会合并旧版知识笔记。"}旧明文和提交历史会保留，请停用其他设备的旧同步。</p>}
        <p>开启后自动同步所有已存笔记，包括旧版「仅本机」摘录、官网对话和图片。删除也会同步，Git 历史可能保留旧版。登录、服务密钥和采集权限不上传。恢复码由本机 Windows 账户保护。</p>
        <footer><button disabled={busy} onClick={()=>{setPreview(undefined);request(false);enter("");warn("");}}>返回</button>
          <button className="primary" onClick={connect} disabled={busy||!code.trim()||(!v&&!preview?.library&&!saved)}>
            {checking?"正在核对…":v?"重新解锁":preview?.library?"恢复并开启同步":"开启加密同步"}</button></footer>
      </>:<>
        <b role="status" className={c.error||!v.allContent?"gh-warn":""}>{c.error||!v.allContent?<CloudAlert/>:c.busy?<RefreshCw/>:<Check/>}{c.status}</b>
        {c.noteStatus&&<p>{c.noteStatus}。本机草稿、历史版本和回收站不会上传。</p>}
        {!v.allContent?<div className="gh-warn">
          <b>升级到全部笔记同步</b>
          <p>旧版「仅本机」笔记也会加密上传，包括摘录、图片、已存官网对话和批注。删除也会同步。请先将其他电脑升级到 0.27 或更新版本。确认前不会同步。</p>
          <button className="primary" disabled={busy} onClick={()=>{
            c.configure({...v,allContent:true,enabled:true});void c.run();
          }}>确认并同步全部资料</button>
        </div>:<>
        <p>{(c.lastCheck||v.last)?"上次核对 "+new Date(c.lastCheck||v.last!).toLocaleString()+"。":""}
          在内置问答说「同步一下 GitHub」或「查看同步状态」。开启后自动加密同步，当前计时在结束后同步。</p>
        {!!c.clashes.length&&<section className="sync-conflict">
          {question?<>
            <b>{question.label} · 两边都改过</b>
            <p>{question.key.startsWith("note/")?"可保留冲突副本，或选择一端覆盖另一端。":"选一份保留，另一份会被替换。"}核对完所有冲突后才会提交。</p>
            {question.key.startsWith("note/")&&<button disabled={busy}
              onClick={()=>choose({...choices,[question.key]:{local:question.local,other:question.other,keep:"both"}})}>
              <strong>两份都保留</strong>
              <span>{question.local==="-"||question.other==="-"?"原编号保留删除状态，修改稿另存为冲突副本并同步。":"原编号保留仓库稿，另存本机冲突副本并同步。"}</span>
            </button>}
            {(["local","other"] as const).map(keep=><button key={keep} disabled={busy}
              onClick={()=>choose({...choices,[question.key]:{local:question.local,other:question.other,keep}})}>
              <strong>{keep==="local"?"保留本机":"保留仓库"}</strong>
              <span>{keep==="local"?question.here:question.there}</span>
            </button>)}
          </>:<footer><button onClick={()=>choose({})}>重新核对</button>
            <button disabled={busy} className="primary" onClick={()=>void c.run(choices)}>按选择合并</button></footer>}
        </section>}
        <label className="sync-check"><input type="checkbox" checked={!!v.agent} disabled={busy}
          onChange={e=>c.configure({...v,agent:e.target.checked})}/>允许本机外部 AI 请求同步</label>
        {v.agent&&<p>本机支持 MCP 的助手可使用知时程序和参数 <code>--sync-mcp</code>。仅返回完成状态和条数。需保持知时打开。</p>}
        </>}
        {disconnect?<><p>断开后将移除此设备的恢复码和同步关联，保留两端资料。下次连接需重新输入恢复码。</p>
          <footer><button onClick={()=>ask(false)}>取消</button><button disabled={busy} onClick={detach}>确认断开</button></footer></>:<>
          <div className="gh-links"><button disabled={busy} onClick={()=>ask(true)}>断开连接</button>
            {v.allContent&&<button disabled={busy} onClick={()=>request(true)}>重新输入恢复码</button>}
            <button disabled={busy} onClick={()=>void attempt(async()=>{
              await navigator.clipboard.writeText(await keyStore("load",v.keyId));warn("恢复码已复制，请勿发给 AI 或存到仓库。");
            })}>复制恢复码</button></div>
          {v.allContent&&<footer><button disabled={busy} onClick={()=>c.configure({...v,enabled:!v.enabled})}>{v.enabled?"暂停同步":"恢复同步"}</button>
            <button disabled={busy||!v.enabled} className="primary" onClick={()=>void c.run()}>立即同步</button></footer>}</>}
      </>}
    </>}
    {error&&<p role="alert" className="gh-warn">{error}</p>}
  </dialog>;
}
