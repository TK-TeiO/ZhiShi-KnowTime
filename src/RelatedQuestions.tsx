import {useDeferredValue,useMemo,useState} from "react";
import {Search} from "lucide-react";
import {retrieve} from "./knowledgeBase";
import {clean} from "./textbooks";
import type {PracticeIndex} from "./bookPractice";
import type {BookRef} from "./bookRef";

type Props=PracticeIndex&{
  page:BookRef;chapter:string;term:string;link:(noteId:string,ref:BookRef)=>Promise<boolean>;
};
export function RelatedQuestions({page,chapter,term,questions,begin,link,journal}:Props){
  const [query,search]=useState(term||chapter),[error,warn]=useState(""),[count,show]=useState(12);
  const needle=useDeferredValue(query.trim());
  const list=useMemo(()=>{
    const hits=new Map<string,string>();
    if(needle){
      for(const p of retrieve(questions.map(x=>x.note),needle,{},"hybrid")){
        if(!hits.has(p.ref.noteId))hits.set(p.ref.noteId,p.match==="related"?"相关内容":"笔记匹配");
      }
    }
    return questions.flatMap(({note,refs,tags})=>{
      const linked=refs.some(r=>r.id===page.id&&r.page===page.page);
      const meta=journal.get(note.id)?.setup;
      const exact=needle&&clean([note.document!.title,note.document!.section,...tags,meta?.topic,meta?.year,meta?.number,meta?.question].join(" ")).includes(clean(needle));
      const reason=linked?"本页已关联":exact?"题目匹配":hits.get(note.id);
      if(needle&&!reason)return [];
      return [{note,linked,reason,rank:linked?0:exact?1:reason==="笔记匹配"?2:3}];
    }).sort((a,b)=>a.rank-b.rank);
  },[questions,page.id,page.page,journal,needle]);
  return <>
    <label className="tb-query"><Search/><input type="search" aria-label="查找关联题" placeholder="输入知识点，清空看全部题目" value={query} maxLength={100}
      onChange={e=>{search(e.target.value);show(12)}}/></label>
    <p>优先显示本页关联题。其他结果由本机搜索推荐，只有你确认才会关联。</p>
    {!questions.length?<p>先框选一道题，在摘录中选择题目类型并保存笔记。</p>:
      !list.length&&<button onClick={()=>search("")}>没有匹配，查看所有题目</button>}
    {error&&<p role="alert">{error}</p>}
    {list.slice(0,count).map(({note,linked,reason},i)=><div className="ex-related" key={note.id}>
      <small>{reason||note.document!.section}</small>
      <button onClick={()=>begin(note.id,list.slice(i+1).map(x=>x.note.id))}><b>{note.document!.title}</b></button>
      <div className="tb-row"><button onClick={()=>begin(note.id,list.slice(i+1).map(x=>x.note.id))}>去练习</button>
        {!linked&&<button onClick={async()=>{try{if(await link(note.id,page))warn("")}catch(e){warn(String(e))}}}>关联本页</button>}</div>
    </div>)}
    {list.length>count&&<button onClick={()=>show(count+12)}>显示更多</button>}
  </>;
}
