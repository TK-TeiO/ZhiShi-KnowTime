import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Bold, ChevronDown, ChevronUp, Highlighter, Link2, List, ListOrdered, Search, Unlink, X } from "lucide-react";
import { changeProse, newNoteSelection, webAddress, type Action, type PickText } from "./noteProse";
import { flushText } from "./useNoteSession";
import type { Layout } from "./noteLayout";
import type { DirectEdit } from "./LiveText";
import type { StudyPage } from "./studyPages";
import "./noteTextTools.css";
import {imeKey} from "./noteKeys";

type Props = {
  checkSelection?:(quote:string)=>void;
  shell:RefObject<HTMLDivElement|null>;
  text:string; layout?:Layout; pages:StudyPage[]; put:DirectEdit["put"];
};
type Piece = PickText & {page:number; node?:HTMLElement};
type SelectionInfo = {pieces:Piece[]; rect:DOMRect; range?:Range};
const leaf=".zs-live[data-from]";
const tools=".np-tools,.np-open";
const pageRoot="[data-prose-page]";
function piece(node:HTMLElement,start:number,end:number):Piece {
  return {node, start, end, value:node.textContent??"",
    page:Number(node.closest<HTMLElement>(pageRoot)!.dataset.prosePage),
    cell:node.closest<HTMLElement>("[data-prose-cell]")?.dataset.proseCell,
    from:Number(node.dataset.from), to:Number(node.dataset.to)};
}

function selectedRange(host:HTMLElement,range:Range):SelectionInfo|undefined {
  if(range.collapsed || !host.contains(range.commonAncestorContainer))return;
  const pieces:Piece[]=[];
  const parent=range.commonAncestorContainer;
  const single=(parent instanceof Element?parent:parent.parentElement)?.closest<HTMLElement>(leaf);
  const nodes=single?[single]:host.querySelectorAll<HTMLElement>(leaf);
  function offset(node:HTMLElement,point:Node,n:number,otherwise:number){
    if(!node.contains(point))return otherwise;
    const before=document.createRange();
    before.selectNodeContents(node);before.setEnd(point,n);
    return before.toString().length;
  }
  for(const node of nodes){
    if(!node.closest(pageRoot)||!range.intersectsNode(node))continue;
    const start=offset(node,range.startContainer,range.startOffset,0);
    const end=offset(node,range.endContainer,range.endOffset,node.textContent?.length??0);
    if(start<end && node.textContent?.slice(start,end).trim())pieces.push(piece(node,start,end));
  }
  if(pieces.length)return {pieces,range,rect:range.getBoundingClientRect()};
}

function selectedText(host:HTMLElement) {
  const input=document.activeElement;
  if(input instanceof HTMLTextAreaElement && host.contains(input) && input.matches(".kn-blank")){
    if(input.selectionStart===input.selectionEnd)return;
    const pieces=newNoteSelection(input.value,input.selectionStart,input.selectionEnd).map(p=>({...p,page:-1}));
    if(pieces.length)return {pieces,rect:input.getBoundingClientRect()} as SelectionInfo;
    return;
  }
  const s=window.getSelection();
  if(s && s.rangeCount && !s.isCollapsed)return selectedRange(host,s.getRangeAt(0).cloneRange());
}

function currentRange(p:Piece) {
  const text=p.node?.firstChild;
  if(!text || text.nodeType!==Node.TEXT_NODE || p.end>text.textContent!.length)return;
  const range=document.createRange();
  range.setStart(text,p.start);range.setEnd(text,p.end);
  return range;
}

function search(host:HTMLElement,query:string) {
  const hits:Piece[]=[];
  if(!query)return hits;
  for(const node of host.querySelectorAll<HTMLElement>(pageRoot+" "+leaf)){
    if(!node.getClientRects().length)continue;
    const text=node.textContent??"";
    const run=piece(node,0,0);
    for(let start=text.indexOf(query);start>=0;start=text.indexOf(query,start+query.length))
      hits.push({...run,start,end:start+query.length});
  }
  return hits;
}

function highlight(key:string,ranges:Range[]){
  if(!CSS.highlights)return;
  if(!ranges.length)CSS.highlights.delete(key);
  else {
    const set=new Highlight();
    for(const range of ranges)set.add(range);
    CSS.highlights.set(key,set);
  }
}

// Chromium stops dragging at a plaintext editing host. Track the two caret
// points separately so the selection can continue through other paragraphs.
function caret(e:PointerEvent,host:HTMLElement){
  const range=document.caretRangeFromPoint(e.clientX,e.clientY);
  const node=range?.startContainer.parentElement?.closest<HTMLElement>(leaf);
  if(range && node && host.contains(node))return {node,range};
}
function between(a:Range,b:Range){
  const [start,end]=a.compareBoundaryPoints(Range.START_TO_START,b)<=0?[a,b]:[b,a];
  const range=start.cloneRange();
  range.setEnd(end.startContainer,end.startOffset);
  return range;
}

export function NoteTextTools({shell,text,layout,pages,put,checkSelection}:Props){
  const [selection,select]=useState<SelectionInfo>();
  const [url,link]=useState<string>();
  const [error,warn]=useState("");
  const [mode,find]=useState<"find"|"replace">();
  const [query,searchFor]=useState("");
  const [replacement,replaceWith]=useState("");
  const [index,go]=useState(0);
  const [hits,results]=useState<Piece[]>([]);
  const bar=useRef<HTMLDivElement>(null),field=useRef<HTMLInputElement>(null);
  const drag=useRef<ReturnType<typeof caret>>(undefined);
  const picks=selection?.pieces??[];
  const first=picks[0];
  const address=first?.node?.closest<HTMLElement>(".np-link")?.dataset.address;
  const all=(tag:string)=>picks.length>0 && picks.every(p=>p.node?.closest(tag));
  const strong=all("strong"),mark=all("mark");
  const listable=!picks.some(p=>p.node?.closest("table"));
  const selected=selection?.range?.toString()??picks.map(p=>p.value.slice(p.start,p.end)).join("\n");
  const at=Math.max(0,Math.min(index,hits.length-1));

  function closeBar(){
    select(undefined);link(undefined);warn("");
    highlight("np-selection",[]);
  }
  function openSearch(replace:boolean){
    if(selected && selected.length<=200 && !selected.includes("\n")){searchFor(selected);go(0)}
    closeBar();find(replace?"replace":"find");
    requestAnimationFrame(()=>field.current?.select());
  }
  function apply(parts:Piece[],action:Action){
    const grouped=new Map<number,Piece[]>();
    for(const p of parts){
      if(!grouped.has(p.page))grouped.set(p.page,[]);
      grouped.get(p.page)!.push(p);
    }
    try{
      const edits=Array.from(grouped,([page,parts])=>{
        const source=page===-1?text:pages[page].answer;
        const original=page===-1?layout:pages[page].layout;
        const next=changeProse(source,original,parts,action);
        return {page,source,next};
      });
      window.getSelection()?.removeAllRanges();
      if(document.activeElement?.matches(".kn-blank"))(document.activeElement as HTMLElement).blur();
      for(const {page,source,next} of edits)if(next.text!==source)put(page,next.text,next.layout);
      closeBar();
    }catch(e){warn(e instanceof Error?e.message:"请重新选择文字。")}
  }
  function format(action:Action){apply(picks,action)}
  function editLink(){link(address??"");warn("")}
  function move(delta:number){if(hits.length)go((at+delta+hits.length)%hits.length)}

  useEffect(()=>{
    const host=shell.current!;
    function hide(){
      closeBar();drag.current=undefined;
    }
    function down(e:PointerEvent){
      if((e.target as Element).closest(tools))return;
      hide();
      if(e.button!==0 || e.altKey || !(e.target as Element).closest(leaf))return;
      if(host.contains(e.target as Node)){
        flushText();
        drag.current=caret(e,host);
      }
    }
    function refresh(){
      if(url!==undefined||drag.current||document.activeElement?.closest(tools))return;
      if(!window.getSelection()?.isCollapsed)flushText();
      const current=selectedText(host);
      if(current)find(undefined);
      select(current);
    }
    function up(e:PointerEvent){
      const start=drag.current;
      drag.current=undefined;
      if(!start)return;
      const end=caret(e,host);
      if(!end || start.node===end.node || !start.node.isConnected){refresh();return}
      const range=between(start.range,end.range);
      const info=selectedRange(host,range);
      if(!info)return;
      window.getSelection()?.removeAllRanges();
      highlight("np-selection",[range]);
      find(undefined);select(info);
    }
    function key(e:KeyboardEvent){
      if(imeKey(e)||e.altKey||document.querySelector("dialog[open]"))return;
      const target=e.target as HTMLElement;
      if(target!==document.body&&!host.contains(target)&&!target.closest(".kn-row"))return;
      if(e.key==="Escape" && (selection || mode)){
        e.preventDefault();e.stopPropagation();hide();find(undefined);
        window.getSelection()?.removeAllRanges();
        return;
      }
      if(!(e.ctrlKey||e.metaKey))return;
      const k=e.key.toLowerCase();
      if(k==="f"||k==="h"&&!e.shiftKey){
        e.preventDefault();e.stopPropagation();openSearch(k==="h");
      }else if(selection && url===undefined && (k==="k"||k==="b"||k==="h"&&e.shiftKey)){
        e.preventDefault();e.stopPropagation();
        if(k==="k"){if(picks.length===1)editLink()}
        else format(k==="b"?(strong?"unstrong":"strong"):(mark?"unmark":"mark"));
      }
    }
    function copy(e:ClipboardEvent){
      if(!selection || !window.getSelection()?.isCollapsed || document.activeElement?.closest(tools))return;
      e.preventDefault();e.clipboardData?.setData("text/plain",selected);
    }
    function scroll(){
      if(!drag.current&&url===undefined&&selection)hide();
    }
    function changed(){
      if(selection?.range && window.getSelection()?.isCollapsed && CSS.highlights?.has("np-selection"))return;
      refresh();
    }
    document.addEventListener("pointerdown",down,true);
    document.addEventListener("pointerup",up);
    document.addEventListener("pointercancel",hide);
    document.addEventListener("selectionchange",changed);
    document.addEventListener("copy",copy);
    window.addEventListener("keydown",key,true);
    window.addEventListener("resize",hide);
    host.addEventListener("scroll",scroll,true);
    return ()=>{
      document.removeEventListener("pointerdown",down,true);
      document.removeEventListener("pointerup",up);
      document.removeEventListener("pointercancel",hide);
      document.removeEventListener("selectionchange",changed);
      document.removeEventListener("copy",copy);
      window.removeEventListener("keydown",key,true);
      window.removeEventListener("resize",hide);
      host.removeEventListener("scroll",scroll,true);
    };
  });
  useLayoutEffect(()=>{
    if(!selection || !bar.current)return;
    const {rect}=selection;
    const b=bar.current;
    const bounds=shell.current!.getBoundingClientRect();
    const left=Math.max(8,Math.min(bounds.right-b.offsetWidth-8,Math.max(bounds.left+8,rect.left+(rect.width-b.offsetWidth)/2)));
    const above=rect.top-b.offsetHeight-9;
    b.style.left=left+"px";
    b.style.top=Math.max(8,above>=8?above:Math.min(innerHeight-b.offsetHeight-8,rect.bottom+9))+"px";
  },[selection,url!==undefined,error]);
  // LiveText reconciles editable nodes in the following sibling's layout
  // effects. Read them after that pass, including same-length replacements.
  useEffect(()=>{
    if(!mode){results([]);return}
    function refresh(){
      const next=search(shell.current!,query);
      results(next);
      go(n=>Math.max(0,Math.min(n,next.length-1)));
    }
    refresh();
    const deck=shell.current?.querySelector(".ex-deck");
    if(!deck)return;
    const observer=new MutationObserver(refresh);
    observer.observe(deck,{childList:true});
    return ()=>observer.disconnect();
  },[text,pages,layout,mode,query]);
  useLayoutEffect(()=>{closeBar()},[text,pages,layout,query]);
  useLayoutEffect(()=>{
    if(!mode || !hits.length)return;
    const active=hits[at];
    const range=currentRange(active);
    if(range)highlight("np-current",[range]);
    highlight("np-hit",hits.slice(0,500).filter(p=>p!==active).flatMap(p=>currentRange(p)??[]));
    active.node?.scrollIntoView({block:"nearest",inline:"nearest"});
    return ()=>{highlight("np-current",[]);highlight("np-hit",[])};
  },[mode,hits,at]);
  useLayoutEffect(()=>()=>highlight("np-selection",[]),[]);

  return <>
    <button type="button" className="np-open" title="查找 Ctrl+F · 替换 Ctrl+H" aria-label="查找和替换"
      aria-pressed={!!mode} onClick={()=>mode?find(undefined):openSearch(false)}><Search/></button>
    {mode && <div className="np-tools np-find" role="search" aria-label="在当前正文中查找"
      onKeyDown={e=>{
        if(imeKey(e.nativeEvent) || e.key!=="Enter")return;
        if(!(e.target instanceof HTMLInputElement))return;
        e.preventDefault();
        if(e.target===field.current)move(e.shiftKey?-1:1);
        else if(hits.length)apply([hits[at]],{replace:replacement});
      }}>
      <button title="展开或收起替换" aria-label="显示替换" aria-expanded={mode==="replace"}
        onClick={()=>find(mode==="replace"?"find":"replace")}><ChevronDown/></button>
      <input ref={field} type="search" aria-label="查找正文" placeholder="查找当前正文" value={query}
        onChange={e=>{searchFor(e.target.value);go(0)}}/>
      <small aria-live="polite">{!query?"":hits.length?(at+1)+" / "+hits.length:"无匹配"}</small>
      <button aria-label="上一处" title="上一处 Shift+Enter" disabled={!hits.length} onClick={()=>move(-1)}><ChevronUp/></button>
      <button aria-label="下一处" title="下一处 Enter" disabled={!hits.length} onClick={()=>move(1)}><ChevronDown/></button>
      {mode==="replace" && <>
        <input aria-label="替换为" placeholder="替换为" value={replacement} onChange={e=>replaceWith(e.target.value)}/>
        <button disabled={!hits.length} onClick={()=>apply([hits[at]],{replace:replacement})}>替换</button>
        <button disabled={!hits.length} onClick={()=>apply(hits,{replace:replacement})}>全部替换</button>
      </>}
      <button aria-label="关闭查找" title="关闭 Esc" onClick={()=>find(undefined)}><X/></button>
      {error && <small role="alert">{error}</small>}
    </div>}
    {selection && <div ref={bar} className="np-tools np-float" role="toolbar" aria-label="文字排版"
      onMouseDown={e=>{if((e.target as Element).closest("button"))e.preventDefault()}}>
      {url===undefined?<>
        <button title="加粗 Ctrl+B" aria-label="加粗" aria-pressed={strong} onClick={()=>format(strong?"unstrong":"strong")}><Bold/></button>
        <button title="高亮 Ctrl+Shift+H" aria-label="高亮" aria-pressed={mark} onClick={()=>format(mark?"unmark":"mark")}><Highlighter/></button>
        <span className="np-rule"/>
        <button aria-label="小号" title="小号" aria-pressed={all("small")} onClick={()=>format("small")}>小</button>
        <button aria-label="标准字号" title="标准字号" onClick={()=>format("normal")}>中</button>
        <button aria-label="大号" title="大号" aria-pressed={all("big")} onClick={()=>format("big")}>大</button>
        <span className="np-rule"/>
        <button title={picks.length===1?"编辑链接 Ctrl+K":"请选中一段连续文字"} aria-label="编辑链接" disabled={picks.length!==1} aria-pressed={!!address} onClick={editLink}><Link2/></button>
        <button title="项目列表" aria-label="项目列表" disabled={!listable} aria-pressed={all("ul")} onClick={()=>format("bullets")}><List/></button>
        <button title="编号列表" aria-label="编号列表" disabled={!listable} aria-pressed={all("ol")} onClick={()=>format("numbers")}><ListOrdered/></button>
        {checkSelection && selected.trim() && <button type="button" onClick={()=>{
          closeBar();
          window.getSelection()?.removeAllRanges();
          checkSelection(selected.trim());
        }}>查其他笔记</button>}
      </>:<form onSubmit={e=>{
        e.preventDefault();
        const target=webAddress(url);
        if(target)format({url:target});else warn("请输入完整的 http 或 https 网页地址。");
      }}>
        <input autoFocus aria-label="网页地址" placeholder="https://" value={url} onChange={e=>{link(e.target.value);warn("")}}/>
        <button type="submit">应用</button>
        {address && <button type="button" title="取消链接" aria-label="取消链接" onClick={()=>format("unlink")}><Unlink/></button>}
        <button type="button" aria-label="关闭链接" onClick={closeBar}><X/></button>
      </form>}
      {error && <small role="alert">{error}</small>}
    </div>}
  </>;
}
