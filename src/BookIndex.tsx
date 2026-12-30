import {useDeferredValue,useMemo,useState} from "react";
import {BookOpen,ChevronRight,NotebookPen,Search} from "lucide-react";
import {sources,type BookRef} from "./bookRef";
import {noteMatches,noteTags,parseNoteQuery} from "./noteSearch";
import {clean,type Book} from "./textbooks";
import type {Entry} from "./model";
import {exerciseTags} from "./bookExcerpt";

type Props={
  notes:Entry[];books:Book[];locked:boolean;query:string;exercises:boolean;
  search:(s:string)=>void;visit:(id:string)=>void;locate:(r:BookRef)=>void;
};
export function BookIndex({notes,books,locked,query,search,exercises,visit,locate}:Props){
  const [filter,set]=useState(""),[limit,show]=useState(30);
  const q=useDeferredValue(query);
  const available=useMemo(()=>new Set(books.map(b=>b.id)),[books]);
  const rows=useMemo(()=>notes.flatMap(note=>{
    if(note.kind!=="知识笔记"||!note.document||!note.id)return [];
    const refs=sources(note.document);
    if(!refs.length)return [];
    const tags=noteTags(note);
    if(exercises&&!tags.some(t=>exerciseTags.includes(t)))return [];
    return [{note,refs,tags}];
  }),[notes,exercises]);
  const results=useMemo(()=>{
    const term=clean(q),parsed=parseNoteQuery(q);
    return rows.filter(({note,refs,tags})=>(!filter||tags.includes(filter))&&
      (!term||refs.some(r=>clean(r.label||"").includes(term))||clean(note.document!.section).includes(term)||
       !noteMatches(note,parsed).next().done));
  },[q,rows,filter]);
  return <>
    <label className="tb-query"><Search/><input type="search" aria-label="筛选资料笔记" value={query} maxLength={100}
      placeholder="搜索标题、笔记、原书名、分区或 #标签" onChange={e=>{search(e.target.value);show(30)}}/></label>
    {exercises&&<div className="tb-tabs">{["",...exerciseTags].map(t=><button key={t} aria-pressed={filter===t}
      onClick={()=>{set(t);show(30)}}>{t||"全部题目"}</button>)}</div>}
    <p>{results.length} 篇 · {exercises?"先点出处回原卷做题，想看解法时再打开笔记。题目来自带「真题」「练习题」或「错题」标签的资料笔记。":"每篇笔记只列一次，点击出处返回对应原页或框选位置。"}</p>
    {!results.length&&<div className="tb-empty"><NotebookPen/><h3>{rows.length?"没有符合条件的笔记":exercises?"把第一道题加入题集":"从资料里留下一段摘录"}</h3>
      <p>{rows.length?"试试其他关键词或标签。":exercises?"在书中框选题目，新建笔记时选择题目类型。也可给已有资料笔记加上题目标签。":"在书中点「框选摘录」或「摘录 / 提问」，保存后就能在这里找到。"}</p></div>}
    <div className="tb-index">{results.slice(0,limit).map(({note,refs,tags})=><article key={note.id}>
      <div><small>{note.document!.section}　{tags.map(t=>"#"+t).join("　")}</small>
        <h3>{note.document!.title||"未命名笔记"}</h3>
        <div>{refs.map((r,i)=>{
          const missing=!available.has(r.id);
          return <button key={i} disabled={locked||missing} onClick={()=>locate(r)}><BookOpen/>
            {r.label||"第 "+r.page+" 页"}{r.area?" · 选区 "+(i+1):""}{missing?" · 请重新导入":""}</button>;
        })}</div>
      </div>
      <button onClick={()=>visit(note.id)}>打开笔记<ChevronRight/></button>
    </article>)}</div>
    {limit<results.length&&<button onClick={()=>show(limit+30)}>再看 30 篇</button>}
  </>;
}
