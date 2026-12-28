import {useLayoutEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,Check,ChevronDown} from "lucide-react";
import {examples,exampleCards} from "./recallExamples";
import {sourceInfo} from "./recallAI";
import "./cardScan.css";

export function RecallExamples({back}:{back?:()=>void}){
  const cards=useMemo(exampleCards,[]);
  const [index,set]=useState(0);
  const [opened,flip]=useState(-1);
  const note=examples[index];
  const rows=cards.filter(c=>c.source.ref.noteId===note.id);
  const count=rows.filter(c=>c.kind==="错题").length;
  const area=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!back)document.title="知时制卡示例 · "+examples.length+" 篇笔记 · "+cards.length+" 张卡片";
  },[back,cards.length]);
  return <>
    <div className="mr-scroll ac-examples" ref={area}>
      <div className="ac-intro"><h2>两篇笔记会做出哪些卡？</h2>
        <p>这是离线测试用的虚构笔记和预设结果。点问题翻看答案，不计入你的复习。</p></div>
      <div className="ac-tabs">{examples.map((n,i)=><button key={n.id} aria-pressed={index===i}
        onClick={()=>{set(i);flip(-1);area.current?.scrollTo(0,0)}}>{i?"摄影笔记 · 没有错题":"分页寻址 · 有错题"}</button>)}</div>
      <div className="ac-comparison">
        <article><small>原笔记</small><h3>{note.document?.title}</h3>
          {note.text.split("\n\n").map((s,i)=>s.startsWith("## ")?<b key={i}>{s.slice(3)}</b>:<p key={i}>{s}</p>)}
        </article>
        <section><small>提取结果</small><h3>{rows.length-count} 张知识点卡 · {count} 张错题卡</h3>
          <p>{count?"原文写明了算错的步骤和订正，所以另外出一道错题。":"这篇只记了拍摄观察，没有做错的记录，只提取知识点。"}</p>
          {rows.map((c,i)=><div className="ac-example-card" key={i}>
            <button aria-expanded={opened===i} onClick={()=>flip(opened===i?-1:i)}>
              <strong data-kind={c.kind}>{c.kind}</strong><span>{c.question}</span><ChevronDown/></button>
            {opened===i&&<div><b>{c.answer}</b><p>{c.why}</p>
              {c.evidence&&<blockquote>{sourceInfo(examples,c.evidence).quote}</blockquote>}</div>}
          </div>)}
        </section>
      </div>
    </div>
    <footer><small><Check/> 可反复查看，不发送材料，不写入学习库。</small>
      {back?<button className="primary" onClick={back}><ArrowLeft/>返回自动制卡</button>:
        <button className="primary" onClick={()=>{set(index?0:1);flip(-1)}}>看另一篇</button>}</footer>
  </>;
}
