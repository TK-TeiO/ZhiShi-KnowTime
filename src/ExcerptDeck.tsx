import { useState, useRef } from "react";
import { BookOpen, ChevronRight, Clipboard, Eye, X } from "lucide-react";
import { FrameReplay } from "./FrameReplay";
import { QuestionText } from "./LiveText";
import { NoteFlow } from "./NoteFlow";
import { parseBody } from "./noteFormat";
import type { StudyDocument, StudyPage } from "./studyPages";

export function ExcerptInfo({page}: {page: StudyPage}) {
  const [copied, set] = useState("");
  const info = page.excerpt;
  if (!info) return null;
  return <div className="ex-credit">
    <span>{info.role} · {info.source}</span>
    {info.role === "演示" && info.source !== "内置问答" && !parseBody(page.answer).clips.length &&
      <span>{page.picture?"离线仅显示截图":"静态摘录"} · 互动操作请回到原页</span>}
    {info.url && <>
      <button title={info.url} onClick={() => navigator.clipboard.writeText(info.url!)
        .then(() => set("已复制")).catch(() => set("请手动复制"))}><Clipboard/>{copied || "复制来源地址"}</button>
      <small>{info.url}</small>
    </>}
    {info.comment && <blockquote>{info.comment}</blockquote>}
  </div>;
}

export function ExcerptDeck({doc, jump, question, children, active}: {
  children: React.ReactNode; active: boolean;
  doc: StudyDocument; jump: (i:number)=>void; question:string;
}) {
  const [original, show] = useState(false);
  const [revealed, reveal] = useState(false);
  const [testing, test] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  if (!active) return <>{children}</>;
  const rows = doc.pages.map((p, i)=>({p,i})).filter(({p})=>p.excerpt);
  if (!rows.length) return <>{children}</>;
  const prompts = rows.filter(({p}) => p.excerpt!.role === "题目" || p.excerpt!.role === "问答" ||
    (p.excerpt!.source === "内置问答" && p.question !== "内置回答"));
  const picture = (p: StudyPage) => p.picture
    ? <img loading="lazy" src={p.picture} alt="摘录图片"/>
    : p.missing ? <small>待补图</small> : null;
  const content = (p: StudyPage, i: number, direct=false) => <div key={i} className="ex-material">
    {(p.excerpt!.source === "内置问答" || p.excerpt!.role === "问答") && <h3>{direct?<QuestionText index={i} value={p.question}/>:p.question}</h3>}
    {!p.excerpt?.imageAfter && picture(p)}
    {(p.answer !== "见原图" && p.answer !== "待补图") && <NoteFlow part={direct?i:undefined} progress={direct?undefined:p.demoProgress} layout={p.layout} text={p.answer} assets={doc.assets}/>}
    {p.excerpt?.imageAfter && picture(p)}
  </div>;
  const groupAt = new Map<number, typeof rows>();
  if (!original) {
    for (let start = 0; start < rows.length;) {
      const first = rows[start].p;
      const series = first.excerpt?.series;
      let end = start + 1;
      if (first.picture && series && first.excerpt?.role === "演示") {
        while (end < rows.length && rows[end].p.picture && rows[end].p.excerpt?.series === series &&
          rows[end].p.excerpt?.role === "演示" && rows[end].i === rows[end - 1].i + 1) end++;
      }
      if (end - start > 1) {
        groupAt.set(start, rows.slice(start, end));
        for (let j = start + 1; j < end; j++) groupAt.set(j, []);
      }
      start = end;
    }
  }
  return <div className="ex-deck">
    <div className="ex-tabs">
      <button aria-pressed={!original} onClick={()=>show(false)}>阅读</button>
      <button aria-pressed={original} onClick={()=>show(true)}>原文</button>
      {(prompts.length>0 || question) &&
        <button onClick={()=>{test(true);reveal(false);dialog.current?.showModal();}}><Eye/>自测</button>}
      <span>{rows.length} 条摘录</span>
    </div>
    {!original && children}
    {rows.map(({p,i},pos)=>{
      const frames = groupAt.get(pos);
      if (frames) return frames.length ? <FrameReplay key={i} frames={frames} jump={jump}/> : null;
      return <section key={i} className="ex-sheet">
      <header>
        <span>{String(pos+1).padStart(2,"0")} · {p.excerpt!.role}</span>
        <button onClick={()=>jump(i)}>查看单页<ChevronRight/></button>
      </header>
      {original ? <>
        {(p.excerpt!.source === "内置问答" || p.excerpt!.role === "问答") && <h3>{p.question}</h3>}
        {!p.excerpt?.imageAfter && picture(p)}
        <pre>{p.answer}</pre>
        {p.excerpt?.imageAfter && picture(p)}
      </> : content(p,i,true)}
      <ExcerptInfo page={p}/>
    </section>;})}
    <dialog ref={dialog} className="ex-quiz" aria-label="摘录自测" onClose={()=>{reveal(false);test(false);}}>
      <header><BookOpen/>自测<button aria-label="关闭自测" onClick={()=>dialog.current?.close()}><X/></button></header>
      {testing && <div>
        {question && <h3>{question}</h3>}
        {prompts.map(({p,i})=>p.excerpt!.role === "题目" && p.excerpt!.source !== "内置问答"
          ? content(p,i) : <section key={i}><h3>{p.question}</h3>{p.picture && <img src={p.picture} alt="原题"/>}</section>)}
        {!revealed ? <button className="primary" onClick={()=>reveal(true)}>查看解答与批注</button> :
          rows.map(({p,i})=><section className="ex-sheet" key={i}>{content(p,i)}<ExcerptInfo page={p}/></section>)}
      </div>}
    </dialog>
  </div>;
}
