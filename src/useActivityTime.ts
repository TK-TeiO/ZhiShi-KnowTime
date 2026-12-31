import {useLayoutEffect,useRef} from "react";
import {activityClock,appendActivity,heartbeat,type ActivityKind,type ActivitySpan} from "./activityTime";
import type {Data} from "./model";

let settle:(()=>void)|undefined;
export function flushActivity(){settle?.()}

// One clock per shelf, even when the exercise dialog covers an open book.
// Only the kind, plan ID and interval cross the storage boundary.
export function useActivityTime(
  kind:ActivityKind|undefined,bookId:string,spans:ActivitySpan[]|undefined,patch:(p:Partial<Data>)=>void
){
  const history=useRef(spans);
  const save=useRef(patch);
  useLayoutEffect(()=>{history.current=spans},[spans]);
  useLayoutEffect(()=>{save.current=patch},[patch]);
  useLayoutEffect(()=>{
    if(!kind||!bookId)return;
    const clock=activityClock();
    const visible=()=>document.visibilityState==="visible"&&document.hasFocus();
    function record(signal:Parameters<typeof clock>[1]){
      const segment=clock(Date.now(),signal);
      if(segment&&kind){
        history.current=appendActivity(history.current,{kind,bookId,...segment});
        save.current({activityTime:history.current});
      }
    }
    const stop=()=>record("suspend");
    const flush=()=>record("flush");
    const resume=()=>record(visible()?"input":"suspend");
    const touch=(event:Event)=>{
      if(event.isTrusted)resume();
    };
    const move=(event:PointerEvent)=>{if(event.buttons)touch(event)};
    const inputs=["keydown","input","pointerdown","wheel","touchstart"];
    settle=flush;
    resume();
    const timer=window.setInterval(()=>record(visible()?"tick":"suspend"),heartbeat);
    window.addEventListener("focus",resume);
    window.addEventListener("blur",stop);
    window.addEventListener("pagehide",stop);
    window.addEventListener("pageshow",resume);
    document.addEventListener("visibilitychange",resume);
    document.addEventListener("freeze",stop);
    for(const name of inputs)window.addEventListener(name,touch,{capture:true,passive:true});
    window.addEventListener("pointermove",move,true);
    return ()=>{
      window.clearInterval(timer);
      window.removeEventListener("focus",resume);
      window.removeEventListener("blur",stop);
      window.removeEventListener("pagehide",stop);
      window.removeEventListener("pageshow",resume);
      document.removeEventListener("visibilitychange",resume);
      document.removeEventListener("freeze",stop);
      for(const name of inputs)window.removeEventListener(name,touch,true);
      window.removeEventListener("pointermove",move,true);
      settle=undefined;
      stop();
    };
  },[kind,bookId]);
}
