import {useLayoutEffect,useRef,useState} from "react";
import {visibleRows} from "./noteWindow";

// Use the native scrollbar and keep a few screens on each side of the viewport.
// Only large lists have fixed row heights. The editor and selection stay mounted.
export function useNoteWindow(count:number,rowHeight:number){
  const list=useRef<HTMLDivElement>(null);
  const [view,setView]=useState({first:0,capacity:10});
  const range=visibleRows(count,view.first,view.capacity);
  useLayoutEffect(()=>{
    const host=list.current!;
    if(!range.windowed)return;
    const measure=()=>{
      const first=Math.floor(host.scrollTop/rowHeight);
      const capacity=Math.ceil(host.clientHeight/rowHeight)+1;
      setView(prev=>prev.first===first&&prev.capacity===capacity?prev:{first,capacity});
    };
    const observer=new ResizeObserver(measure);
    observer.observe(host);
    host.addEventListener("scroll",measure);
    measure();
    return ()=>{observer.disconnect();host.removeEventListener("scroll",measure)};
  },[rowHeight,range.windowed]);
  function reveal(index:number){
    const host=list.current;
    if(!host||index<0||index>=count)return;
    if(!range.windowed){
      const item=host.firstElementChild?.children[index];
      if(!item)return;
      // Adjust only this list, leaving the parent workspace and the reader in place.
      const row=item.getBoundingClientRect(),box=host.getBoundingClientRect();
      if(row.top<box.top)host.scrollTop+=row.top-box.top;
      else if(row.bottom>box.bottom)host.scrollTop+=row.bottom-box.bottom;
      return;
    }
    const top=index*rowHeight;
    if(top<host.scrollTop)host.scrollTop=top;
    else if(top+rowHeight>host.scrollTop+host.clientHeight)
      host.scrollTop=top+rowHeight-host.clientHeight;
    setView({first:Math.floor(host.scrollTop/rowHeight),capacity:Math.ceil(host.clientHeight/rowHeight)+1});
  }
  return {list,reveal,...range,style:range.windowed?{
    paddingTop:range.start*rowHeight,paddingBottom:(count-range.end)*rowHeight,
    "--row-height":rowHeight+"px",
  }:undefined};
}
