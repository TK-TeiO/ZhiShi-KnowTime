import {ask} from "./PromptHost";
import {createContext,useEffect,useLayoutEffect,useRef,useState,type RefObject} from "react";
import {flushSync} from "react-dom";
import {noteHistory,sameDraft} from "./noteHistory";
import {imeKey} from "./noteKeys";
import {call,uid,type Entry} from "./model";
import {checkpoints} from "./noteRecovery";

export type LeaveNote=RefObject<null|((intent?:"browse")=>Promise<boolean>)>;
export type WriteNote=(entry:Entry,retry:boolean)=>Promise<boolean>;
export type HistoryActions={epoch:number;canUndo:boolean;canRedo:boolean;step:(forward:boolean)=>void};
export const EditHistory=createContext<HistoryActions|null>(null);
type Options<T>={
  shell:RefObject<HTMLDivElement|null>;leave?:LeaveNote;write?:WriteNote;
  draft:T;restore:(s:T)=>void;prepare:()=>Entry;checkpoint:()=>Entry;discard:()=>Promise<boolean>;
  invalid:string;typing:boolean;loading:boolean;
};

export function flushText(){
  const el=document.activeElement;
  if(el?.matches(".zs-live"))flushSync(()=>el.dispatchEvent(new Event("zs-flush")));
}

export function useNoteSession<T extends object>(options:Options<T>){
  const {draft,write,leave,shell,typing,loading,invalid}=options;
  const enabled=!!write;
  const [history]=useState(()=>noteHistory(draft));
  const [backup]=useState(()=>checkpoints(req=>call("note_recovery",{req}),uid()));
  const [safety,setSafety]=useState("");
  const timer=useRef<number|undefined>(undefined);
  const [saved,setSaved]=useState(draft);
  const [saving,busy]=useState(false);
  const [failed,fail]=useState(false);
  const [hint,say]=useState("");
  const [epoch,bump]=useState(0);
  const [revision,update]=useState(0);
  const flight=useRef<Promise<boolean>|null>(null);
  const mounted=useRef(false);
  const composing=useRef(false);
  const last=useRef({draft,saved,failed,options});
  const dirty=!sameDraft(draft,saved);
  const changed=dirty||typing||saving||loading||failed;
  useLayoutEffect(()=>{
    last.current={draft,saved,failed,options};
    // A long conversion can outlive the typing coalescing window. Publish only
    // the final value to history, even when a render occurs between candidates.
    if(!enabled||composing.current)return;
    const el=document.activeElement;
    const typingField=el?.matches('input:not([type=checkbox]):not([type=file]),textarea')&&shell.current?.contains(el);
    if(history.record(draft,typingField?el:null))update(n=>n+1);
  });
  useLayoutEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;clearTimeout(timer.current);timer.current=undefined};
  },[]);
  async function stage(state:typeof last.current){
    const ok=await backup.stage(state.draft,state.options.checkpoint);
    if(mounted.current&&last.current.draft===state.draft)
      setSafety(ok?"本机草稿已留存":"草稿留存失败");
    return ok;
  }
  function clearBackup(){
    clearTimeout(timer.current);timer.current=undefined;
    setSafety("");
    void backup.clear().then(ok=>{if(!ok&&mounted.current)setSafety("旧草稿未清理")});
  }
  // Throttle instead of waiting for the user to stop typing. Never read an
  // in-progress composition or use the draft path to write filing preferences.
  useEffect(()=>{
    if(!enabled)return;
    if(!dirty&&!saving&&!failed){clearBackup();return}
    if(!dirty||timer.current!==undefined)return;
    timer.current=window.setTimeout(()=>{
      timer.current=undefined;
      const state=last.current;
      if(!composing.current&&!sameDraft(state.draft,state.saved))void stage(state);
    },220);
  },[enabled,dirty,draft,failed,revision,saving]);
  function step(forward:boolean){
    if(composing.current||last.current.options.loading)return;
    flushText();
    const next=history.step(forward);
    if(!next)return;
    last.current.options.restore(next);
    bump(n=>n+1);
  }
  async function persist(reason:"idle"|"key"|"leave"|"browse"):Promise<boolean>{
    if(!mounted.current||composing.current)return false;
    flushText();
    while(flight.current){
      if(!await flight.current||!mounted.current)return false;
      if(reason==="idle")return true;
    }
    const state=last.current;
    const o=state.options;
    if(o.loading||o.typing||!o.write)return false;
    if(state.failed&&reason!=="key"){
      if(reason==="idle"||!await ask({title:"这篇笔记还没保存",message:"上次写入失败。重试成功后再离开，取消可继续编辑。",action:"重试保存"}))return false;
      return persist("key");
    }
    if(!state.failed&&sameDraft(state.draft,state.saved)){
      if(reason==="key")say("已保存");
      return true;
    }
    if(o.invalid){
      if(reason==="leave"){
        if(!await stage(state))return o.discard();
        return ask({title:"保留未完成的笔记？",message:"内容尚未补全。可从「知识笔记 → 恢复 → 草稿」继续编辑。草稿只保存在本机。",
          action:"保留草稿并离开"});
      }
      return false;
    }
    history.boundary();
    busy(true);say("");
    const writeNow=o.write;
    const task=(async()=>{
      let ok=false;
      try{
        const entry=o.prepare();
        void stage(state);
        ok=await writeNow(entry,reason==="key");
        if(ok&&last.current.draft===state.draft)clearBackup();
      }catch{ok=false}
      if(mounted.current){
        if(ok){
          last.current.saved=state.draft;
          setSaved(state.draft);
          say("已保存");
        }
        last.current.failed=!ok;
        fail(!ok);busy(false);
      }
      return ok;
    })();
    flight.current=task;
    const ok=await task;
    flight.current=null;
    if(!ok||!mounted.current)return false;
    if(reason!=="idle"&&(!sameDraft(last.current.draft,state.draft)||last.current.options.typing))
      return persist(reason);
    return true;
  }
  useEffect(()=>{
    if(!enabled||!dirty||invalid||typing||loading||saving||failed)return;
    const t=window.setTimeout(()=>void persist("idle"),650);
    return ()=>window.clearTimeout(t);
  },[draft,enabled,dirty,invalid,typing,loading,saving,failed,revision]);
  useLayoutEffect(()=>{
    if(!enabled)return;
    const host=shell.current!;
    const exit=(intent?:"browse")=>persist(intent??"leave");
    if(leave)leave.current=exit;
    const begin=()=>{history.boundary();composing.current=true};
    const end=()=>{composing.current=false;update(n=>n+1)};
    const finish=()=>history.boundary();
    const blur=()=>{if(!composing.current&&!document.querySelector("dialog[open]"))void persist("idle")};
    function key(e:KeyboardEvent){
      if(!(e.ctrlKey||e.metaKey)||e.altKey||imeKey(e)||composing.current||document.querySelector("dialog[open]"))return;
      const k=e.key.toLowerCase();
      const target=e.target as HTMLElement;
      if(k!=="s"&&k!=="z"&&k!=="y")return;
      if(k!=="s"&&target!==document.body&&!host.contains(target))return;
      if(k!=="s"&&target.matches?.('input[type=search],.ks-filter input,.kf-row input:not([type=checkbox]),.np-tools input'))return;
      e.preventDefault();e.stopPropagation();
      if(k==="s")void persist("key");
      else step(k==="y"||e.shiftKey);
    }
    window.addEventListener("keydown",key,true);
    window.addEventListener("blur",blur);
    host.addEventListener("compositionstart",begin,true);
    host.addEventListener("compositionend",end,true);
    host.addEventListener("focusout",finish,true);
    return ()=>{
      if(leave?.current===exit)leave.current=null;
      window.removeEventListener("keydown",key,true);
      window.removeEventListener("blur",blur);
      host.removeEventListener("compositionstart",begin,true);
      host.removeEventListener("compositionend",end,true);
      host.removeEventListener("focusout",finish,true);
    };
  },[enabled,leave]);
  const actions={epoch,canUndo:history.canUndo||typing,canRedo:history.canRedo&&!typing,step};
  const status=failed?"保存失败 · Ctrl+S 重试":saving?"保存中…":typing?"编辑中":loading?"处理图片中":dirty?(invalid?"待补全":"待保存"):hint||"自动保存";
  return {changed,actions,status,failed,safety,exit:()=>persist("leave")};
}
