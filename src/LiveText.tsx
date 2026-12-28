import {createContext, useContext, useLayoutEffect, useRef, type ReactNode} from "react";
import type {Root, Element, Text} from "hast";
import type {Layout} from "./noteLayout";
import {cleanPaste} from "./replaceRun";
import {imeKey} from "./noteKeys";

export type DirectEdit={pending:(b:boolean)=>void; put:(page:number,text:string,layout?:Layout)=>void;
  question:(page:number,value:string)=>void};
export const NoteEditing=createContext<DirectEdit|null>(null);
export const TextChange=createContext<((s:string)=>void)|undefined>(undefined);
type Run={from:number;to:number;value:string};
export const SegmentChange=createContext<((run:Run,s:string)=>void)|undefined>(undefined);

// Only the editable text leaves are exposed. Widgets, links' targets, HTML,
// equations and fenced programs never become part of an editable DOM.
export function writableRuns(){
  return (tree:Root)=>{
    function visit(parent:Root|Element){
      if(parent.type==="element"&&["pre","code","sup","script","style"].includes(parent.tagName))return;
      parent.children.forEach((child,i)=>{
        if(child.type==="element"){visit(child);return}
        if(child.type!=="text"||!child.value.trim())return;
        const from=child.position?.start.offset,to=child.position?.end.offset;
        if(from===undefined||to===undefined||from>=to)return;
        // A bare URL is its own target, unlike a separate Markdown label.
        if(parent.type==="element" && parent.tagName==="a" &&
          (from===parent.position?.start.offset || to+1===parent.position?.end.offset))return;
        parent.children[i]={type:"element",tagName:"span",properties:{editFrom:from,editTo:to},children:[child]};
      });
    }
    visit(tree);
  };
}

export function EditableSpan({node,children}:{node?:Element;children?:ReactNode}){
  const change=useContext(SegmentChange);
  const from=node?.properties.editFrom,to=node?.properties.editTo;
  if(!change||typeof from!=="number"||typeof to!=="number")return <span>{children}</span>;
  const value=(node!.children[0] as Text).value;
  return <LiveText value={value} run={{from,to,value}} apply={next=>change({from,to,value},next)}/>;
}
export function LiveText({value,apply,run,label="直接编辑文字"}:{value:string;apply:(v:string)=>void;run?:Run;label?:string}){
  const edit=useContext(NoteEditing);
  const el=useRef<HTMLSpanElement>(null);
  const dirty=useRef(false);
  const timer=useRef<number|undefined>(undefined);
  const composing=useRef(false);
  function flush(){
    const node=el.current;
    if(!node||!dirty.current||composing.current)return;
    clearTimeout(timer.current);
    dirty.current=false;edit?.pending(false);
    const next=node.innerText.replace(/\r/g,"").replace(/\n$/,"");
    if(next!==value)apply(next);
  }
  function schedule(){
    clearTimeout(timer.current);
    if(!composing.current)timer.current=window.setTimeout(()=>el.current?.dispatchEvent(new Event("zs-flush")),400);
  }
  useLayoutEffect(()=>{
    const node=el.current;
    if(!node)return;
    if(!dirty.current&&node.textContent!==value&&node.innerText!==value){
      const selected=node===document.activeElement?window.getSelection():null;
      const offset=selected?.focusOffset??0;
      node.textContent=value;
      if(selected&&node.firstChild)selected.collapse(node.firstChild,Math.min(offset,value.length));
    }
  },[value,!!edit]);
  useLayoutEffect(()=>{
    const node=el.current;
    if(!node)return;
    node.addEventListener("zs-flush",flush);
    return ()=>node.removeEventListener("zs-flush",flush);
  });
  useLayoutEffect(()=>()=>clearTimeout(timer.current),[]);
  if(!edit)return <>{value}</>;
  return <span ref={el} className="zs-live" role="textbox" aria-label={label} data-placeholder={label==="直接编辑标题"?"未命名笔记":undefined} contentEditable="plaintext-only"
    data-from={run?.from} data-to={run?.to} suppressContentEditableWarning spellCheck={false}
    onInput={()=>{dirty.current=true;edit.pending(true);schedule()}}
    onCompositionStart={()=>{composing.current=true;clearTimeout(timer.current)}}
    onCompositionEnd={()=>{composing.current=false;schedule()}}
    onPaste={e=>{
      e.stopPropagation();
      const plain=e.clipboardData.getData("text/plain");
      if(!plain)return;
      e.preventDefault();
      const text=cleanPaste(plain);
      if(text)document.execCommand("insertText",false,text);
    }} onDrop={e=>{e.preventDefault();e.stopPropagation()}}
    onKeyDown={e=>{
      if(imeKey(e.nativeEvent)||composing.current)return;
      if(e.key==="Escape"){
        e.stopPropagation();e.preventDefault();dirty.current=false;edit.pending(false);
        e.currentTarget.textContent=value;e.currentTarget.blur();
      }
      if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();e.currentTarget.blur()}
    }}
    onBlur={flush}/>;
}
export function QuestionText({index,value}:{index:number;value:string}){
  const edit=useContext(NoteEditing);
  return <LiveText value={value} label="直接编辑题目" apply={v=>edit?.question(index,v)}/>;
}
