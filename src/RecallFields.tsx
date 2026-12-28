
import {useState} from "react";
import {BookOpenCheck} from "lucide-react";
import {SourcePage} from "./KnowledgeBaseView";
import {kinds,type Citation,type Content,type Filter,type Kind} from "./recall";
import {labelOf,sourceInfo} from "./recallAI";
import type {Entry} from "./model";

export function CardFilter({value,change}:{value:Filter;change:(f:Filter)=>void}){
  return <div className="mr-filter" aria-label="练习类型">
    {(["全部","知识点","错题"] as const).map(t=><button key={t} aria-pressed={value===t}
      onClick={()=>change(t)}>{t==="全部"?t:"只练"+t}</button>)}
  </div>;
}

export function CardFields({value,change,manual=false}:{value:Content;change:(c:Content)=>void;manual?:boolean}){
  return <div className="mr-fields">
    {manual&&<label>卡片类型<select value={value.kind}
      onChange={e=>change({...value,kind:e.target.value as Kind})}>
      {kinds.map(k=><option key={k}>{k}</option>)}
    </select></label>}
    <label>问题<textarea rows={2} maxLength={600} placeholder="一次只问一个问题" value={value.question}
      onChange={e=>change({...value,question:e.target.value})}/></label>
    <label>答案<textarea rows={2} maxLength={800} placeholder="写下简短、可核实的答案" value={value.answer}
      onChange={e=>change({...value,answer:e.target.value})}/></label>
    <label>解释<textarea rows={2} maxLength={1000} placeholder="关键步骤或容易出错的地方" value={value.why}
      onChange={e=>change({...value,why:e.target.value})}/></label>
  </div>;
}
export function CardSource({source,notes}:{source:Citation;notes:Entry[]}){
  const [show,open]=useState(false);
  const result=sourceInfo(notes,source);
  return <div className="mr-source">
    {result.state&&<strong>{result.state}，请重新核对。</strong>}
    {result.quote&&<blockquote>{result.quote}</blockquote>}
    {result.passage&&<button onClick={()=>open(true)}><BookOpenCheck/><span>核对原文 · {labelOf(result.passage)}</span></button>}
    {show&&result.passage&&<SourcePage result={result} close={()=>open(false)} back="返回复习"/>}
  </div>;
}
