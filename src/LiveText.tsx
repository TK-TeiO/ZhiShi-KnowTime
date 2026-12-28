import {createContext, useContext, useLayoutEffect, useRef, type ReactNode} from "react";
import type {Root, Element, Text} from "hast";
import type {Layout} from "./noteLayout";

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
  return <LiveText value={value} apply={next=>change({from,to,value},next)}/>;
}
export function LiveText({value,apply,label="直接编辑文字"}:{value:string;apply:(v:string)=>void;label?:string}){
  const edit=useContext(NoteEditing);
  const el=useRef<HTMLSpanElement>(null);
  const dirty=useRef(false);
  useLayoutEffect(()=>{if(el.current&&!dirty.current)el.current.textContent=value},[value,edit!==null]);
  if(!edit)return <>{value}</>;
  return <span ref={el} className="zs-live" role="textbox" aria-label={label} contentEditable="plaintext-only"
    suppressContentEditableWarning spellCheck={false}
    onInput={()=>{dirty.current=true;edit.pending(true)}}
    onPaste={e=>e.stopPropagation()} onDrop={e=>{e.preventDefault();e.stopPropagation()}}
    onKeyDown={e=>{
      if(e.nativeEvent.isComposing)return;
      if(e.key==="Escape"){
        e.stopPropagation();e.preventDefault();dirty.current=false;edit.pending(false);
        e.currentTarget.textContent=value;e.currentTarget.blur();
      }
      if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();e.currentTarget.blur()}
    }}
    onBlur={e=>{
      if(!dirty.current)return;
      dirty.current=false;edit.pending(false);
      const next=e.currentTarget.innerText.replace(/\r/g,"").replace(/\n$/,"");
      if(next!==value)apply(next);
      else e.currentTarget.textContent=value;
    }}/>;
}
export function QuestionText({index,value}:{index:number;value:string}){
  const edit=useContext(NoteEditing);
  return <LiveText value={value} label="直接编辑题目" apply={v=>edit?.question(index,v)}/>;
}
