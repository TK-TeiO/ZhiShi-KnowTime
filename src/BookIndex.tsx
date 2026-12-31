import {useDeferredValue,useMemo,useState} from "react";
import {BookOpen,ChevronRight,NotebookPen,Search} from "lucide-react";
import {sources,type BookRef} from "./bookRef";
import {noteMatches,noteTags,parseNoteQuery} from "./noteSearch";
import {clean,type Book} from "./textbooks";
import type {Entry} from "./model";
import {exerciseTags} from "./bookExcerpt";
import {latestTrial,readyToReview,type PracticeIndex} from "./bookPractice";

type Props=PracticeIndex&{
  notes:Entry[];books:Book[];locked:boolean;query:string;exercises:boolean;
  search:(s:string)=>void;visit:(id:string)=>void;locate:(r:BookRef)=>void;
};
export function BookIndex({notes,books,locked,query,search,exercises,visit,locate,questions,journal,today,bookName,begin}:Props){
  const [filter,set]=useState(""),[limit,show]=useState(30);
  const [status,choose]=useState(""),[year,pick]=useState("");
  const q=useDeferredValue(query);
  const available=useMemo(()=>new Set(books.map(b=>b.id)),[books]);
  const rows=useMemo(()=>exercises?questions:notes.flatMap(note=>{
    if(note.kind!=="知识笔记"||!note.document||!note.id)return [];
    const refs=sources(note.document);
    if(!refs.length)return [];
    const tags=noteTags(note);
    return [{note,refs,tags}];
  }),[notes,exercises,questions]);
  const years=Array.from(new Set(questions.map(r=>journal.get(r.note.id)?.setup?.year).filter(Boolean))).sort().reverse();
  const due=questions.filter(r=>readyToReview(journal.get(r.note.id),today)).length;
  const results=useMemo(()=>{
    const term=clean(q),parsed=parseNoteQuery(q);
    return rows.filter(({note,refs,tags})=>{
      const record=journal.get(note.id),info=record?.setup;
      if(filter&&!tags.includes(filter)||year&&info?.year!==year)return false;
      if(status==="due"&&!readyToReview(record,today)||status==="draft"&&!record?.draft||
        status==="new"&&latestTrial(record)||status==="retry"&&(!record?.due||latestTrial(record)?.rating==="独立完成"))return false;
      return !term||refs.some(r=>clean(r.label||"").includes(term))||clean(note.document!.section).includes(term)||
        !!info&&clean([info.year,info.number,info.topic,info.question].join(" ")).includes(term)||
        !!record?.attempts.some(a=>clean(a.cause).includes(term))||!noteMatches(note,parsed).next().done;
    });
  },[q,rows,filter,year,status,journal,today]);
  return <>
    <label className="tb-query"><Search/><input type="search" aria-label="筛选资料笔记" value={query} maxLength={100}
      placeholder="搜索标题、笔记、原书名、分区或 #标签" onChange={e=>{search(e.target.value);show(30)}}/></label>
    {exercises&&<div className="tb-tabs">{["",...exerciseTags].map(t=><button key={t} aria-pressed={filter===t}
      onClick={()=>{set(t);show(30)}}>{t||"全部题目"}</button>)}</div>}
    {exercises&&<div className="ex-filters">
      <select aria-label="练习进度" value={status} onChange={e=>{choose(e.target.value);show(30)}}>
        <option value="">所有进度</option><option value="due">到期复习</option><option value="retry">待巩固</option>
        <option value="draft">有草稿</option><option value="new">当前题面未作答</option>
      </select>
      <select aria-label="题目年份" value={year} onChange={e=>{pick(e.target.value);show(30)}}>
        <option value="">全部年份</option>{years.map(y=><option key={y}>{y}</option>)}
      </select>
      <small>{bookName} · 共 {due} 题到期</small>
    </div>}
    <p>{results.length} 篇 · {exercises?"首次练习先核对题干，之后默认隐藏解析。可按年份、题号、知识点或错因搜索。":"每篇笔记只列一次，点击出处返回对应原页或框选位置。"}</p>
    {!results.length&&<div className="tb-empty"><NotebookPen/><h3>{rows.length?"没有符合条件的笔记":exercises?"把第一道题加入题集":"从资料里留下一段摘录"}</h3>
      <p>{rows.length?"试试其他关键词或标签。":exercises?"在书中框选题目，新建笔记时选择题目类型。也可给已有资料笔记加上题目标签。":"在书中点「框选摘录」或「摘录 / 提问」，保存后就能在这里找到。"}</p></div>}
    <div className="tb-index">{results.slice(0,limit).map(({note,refs,tags},i)=>{
      const record=journal.get(note.id),info=record?.setup,last=latestTrial(record);
      return <article key={note.id}>
      <div><small>{note.document!.section}　{tags.map(t=>"#"+t).join("　")}</small>
        <h3>{note.document!.title||"未命名笔记"}</h3>
        {exercises&&info&&<small>{[info.year,info.number,info.topic,last?.rating,
          record?.due&&(readyToReview(record,today)?"已到期":"下次 "+record.due)].filter(Boolean).join(" · ")}</small>}
        <div>{refs.map((r,i)=>{
          const missing=!available.has(r.id);
          return <button key={i} disabled={locked||missing} onClick={()=>locate(r)}><BookOpen/>
            {r.label||"第 "+r.page+" 页"}{r.area?" · 选区 "+(i+1):""}{missing?" · 请重新导入":""}</button>;
        })}</div>
      </div>
      <div className="ex-index-actions">
        {exercises&&<button className="tb-cta" disabled={locked} onClick={()=>begin(note.id,results.slice(i+1).map(r=>r.note.id))}>
          {record?.draft?"继续作答":last?"重新练习":"开始练习"}</button>}
        <button onClick={()=>visit(note.id)}>打开笔记<ChevronRight/></button>
      </div>
    </article>})}</div>
    {limit<results.length&&<button onClick={()=>show(limit+30)}>再看 30 篇</button>}
  </>;
}
