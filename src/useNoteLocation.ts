
import {useLayoutEffect,useRef,useState,type RefObject} from "react";
import type {Layout} from "./noteLayout";
import {paragraphPositions,textPositions} from "./notePositions";

type Spot={node:HTMLElement; range?:Range};
// Build ranges over the rendered text. Never split a live editor's DOM nodes
// or write highlight markup back into a note.
function matches(root:HTMLElement,term:string){
  const spots:Spot[]=[];
  const targets=root.querySelectorAll<HTMLElement>(".kn-title,.zl-question-body>h2,.ks-self-test,[data-note-page] :is([data-note-offset],pre,td,th)");
  for(const node of targets){
    if(node.parentElement?.closest("[data-note-offset]"))continue;
    const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    const runs:{node:Node;start:number;end:number}[]=[];
    let value="";
    for(let child=walker.nextNode();child;child=walker.nextNode()){
      if(child.parentElement?.closest("button,.katex-mathml,script,style"))continue;
      const start=value.length;
      value+=child.nodeValue??"";
      if(start<value.length)runs.push({node:child,start,end:value.length});
    }
    let i=0;
    for(const pos of textPositions(value,term,1000-spots.length)){
      while(runs[i].end<=pos.start)i++;
      const range=new Range();
      range.setStart(runs[i].node,pos.start-runs[i].start);
      while(runs[i].end<pos.end)i++;
      range.setEnd(runs[i].node,pos.end-runs[i].start);
      spots.push({node,range});
      if(spots.length===1000)return spots;
    }
  }
  return spots;
}
function reveal({node,range}:Spot){
  const leaf=range?.startContainer.parentElement??node;
  leaf.scrollIntoView({block:"center",inline:"nearest"});
  if(!range)return;
  for(let el:HTMLElement|null=leaf;el;el=el.parentElement){
    const rect=range.getBoundingClientRect(),box=el.getBoundingClientRect();
    if(el.scrollHeight>el.clientHeight&&/auto|scroll/.test(getComputedStyle(el).overflowY)&&
      (rect.top<box.top+54||rect.bottom>box.bottom))
      el.scrollTop+=rect.top-box.top-el.clientHeight/2;
    if(el.classList.contains("ks-paper"))break;
  }
}
type LocationOptions={
  body:RefObject<HTMLDivElement|null>;page:number;anchor?:string;term:string;
  text:string;layout?:Layout;question:string;hidden:boolean;returning:boolean;
};
export function useNoteLocation(o:LocationOptions){
  const hits=useRef<Spot[]>([]);
  const [status,set]=useState({at:0,total:0,missing:false});
  const previous=useRef<number|undefined>(undefined);
  const returning=useRef(o.returning);
  const visible=useRef<HTMLElement|null>(null);
  function focus(at:number,scroll=true){
    visible.current?.removeAttribute("data-located");
    const spot=hits.current[at];
    visible.current=spot?.node??null;
    CSS.highlights?.delete("zs-located");
    if(spot){
      spot.node.dataset.located="true";
      if(spot.range&&CSS.highlights)CSS.highlights.set("zs-located",new Highlight(spot.range));
      if(scroll)reveal(spot);
    }
    set({at,total:hits.current.length,missing:!!o.anchor&&!spot});
  }
  useLayoutEffect(()=>{
    const root=o.body.current;
    if(!root||o.hidden||!o.anchor&&!o.term){
      hits.current=[];
      if(status.total||status.missing)set({at:0,total:0,missing:false});
      return;
    }
    const first=previous.current!==o.page;
    previous.current=o.page;
    if(o.anchor){
      const p=paragraphPositions(o.text,o.layout).find(row=>row.key===o.anchor);
      const page=root.querySelector('[data-note-page="'+o.page+'"]');
      const scope=p?.cell?page?.querySelector('[data-prose-cell="'+p.cell+'"]')??page:page;
      const node=o.anchor.startsWith("photo:")
        ?page?.querySelector<HTMLElement>('[data-note-photo="'+CSS.escape(o.anchor.slice(6))+'"]')
        :p&&scope?.querySelector<HTMLElement>('[data-note-offset="'+p.offset+'"]');
      hits.current=node?[{node}]:[];
    }else hits.current=matches(root,o.term);
    const scroll=first&&!returning.current;
    returning.current=false;
    const at=first?0:Math.max(0,Math.min(status.at,hits.current.length-1));
    focus(at,false);
    const frame=scroll?requestAnimationFrame(()=>{if(hits.current[at])reveal(hits.current[at])}):0;
    return ()=>{
      cancelAnimationFrame(frame);
      visible.current?.removeAttribute("data-located");
      CSS.highlights?.delete("zs-located");
    };
  },[o.hidden,o.page,o.term,o.anchor,o.text,o.layout,o.question]);
  return {...status,focus};
}
