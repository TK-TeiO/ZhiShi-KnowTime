import {useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {
  ArrowLeft, BookOpen, Check, ChevronRight, Hash, Inbox, Layers, List,
  MessageSquare, Network, Pin, Plus, Search, Tags, X,
} from "lucide-react";
import type {ChatBook} from "./conversations";
import type {Entry} from "./model";
import {tagKey} from "./answerKnowledge";
import {
  countTags,matchingTags,tagIndex,
  type TagCount,type TagGroup,type TagHit,type TagScope,
} from "./tagIndex";
import {tagSources,searchTagSources,scheduleTagSearch,cleanTerm,tagDestination} from "./tagSearch";
import "./tagExplorer.css";

type Props={
  open?:{tag?:string};
  close:()=>void;
  chat:ChatBook;
  notes:Entry[];
  pins:string[];
  pin:(key:string)=>void;
  visit:(item:TagHit,page?:number,term?:string,matchedPages?:number[])=>void;
};

export function TagButton({show}:{show:()=>void}){
  return <button className="tg-entry" type="button" aria-haspopup="dialog" onClick={()=>show()}>
    <Tags/>标签视图<ChevronRight/>
  </button>;
}

const scopes=[["all","全部"],["chat","问答"],["note","笔记"]] as const;
type Selection={keys:string[];any?:boolean;untagged?:boolean};
const empty:Selection={keys:[]};

export function TagExplorer({open,close,chat,notes,pins,pin,visit}:Props){
  const box=useRef<HTMLDialogElement>(null);
  const [scope,setScope]=useState<TagScope>("all");
  const [filter,setFilter]=useState<Selection>(empty);
  const [graph,map]=useState(false);
  const [trail,remember]=useState<Selection[]>([]);
  const [search,find]=useState("");
  const [text,setText]=useState("");
  const [location,setLocation]=useState("");
  const term=cleanTerm(text);
  const [limit,more]=useState(80);
  const [offset,pageNeighbours]=useState(0);
  const index=useMemo(()=>open?tagIndex(chat,notes):undefined,[open,chat,notes]);
  const sources=useMemo(()=>open?tagSources(chat,notes):undefined,[open,chat,notes]);
  const names=index?.names;
  const request=useMemo(()=>index&&sources&&({index,sources,scope,location,term}),[index,sources,scope,location,term]);
  const [completed,complete]=useState<{request:typeof request;value:ReturnType<typeof searchTagSources>}>();
  const delayed=!!request&&!!term&&request.index.groups.length>120;
  useEffect(()=>{
    if(!request||!delayed){
      complete(undefined);
      return;
    }
    return scheduleTagSearch(request.index.groups,request.sources,request.scope,request.location,request.term,
      value=>complete({request,value}));
  },[request,delayed]);
  const instant=useMemo(()=>request&&!delayed?
    searchTagSources(request.index.groups,request.sources,request.scope,request.location,request.term):undefined,
    [request,delayed]);
  const found=instant??(completed&&completed.request===request?completed.value:undefined);
  const scoped=found?.groups;
  const counts=useMemo(()=>scoped&&names?countTags(scoped,names):[],[scoped,names]);
  const rows=useMemo(()=>scoped?matchingTags(scoped,filter):[],[scoped,filter]);
  const centre=filter.keys[0];
  const related=useMemo(()=>{
    if(!names||!scoped||!centre)return [];
    if(graph)return countTags(scoped,names,centre);
    return countTags(rows,names).filter(t=>!filter.keys.includes(t.key));
  },[names,scoped,centre,rows,graph,filter]);
  const untagged=useMemo(()=>scoped?matchingTags(scoped,{keys:[],untagged:true}).length:0,[scoped]);
  useLayoutEffect(()=>{
    const el=box.current;
    if(!open||!el)return;
    if(open.tag){
      setFilter({keys:[tagKey(open.tag)]});
      setScope("all");setLocation("");setText("");find("");
      more(80);pageNeighbours(0);remember([]);
    }
    el.showModal();
    return ()=>el.close();
  },[open]);
  if(!open||!names||!sources)return null;
  const name=(key:string)=>names.get(key)??(open.tag&&tagKey(open.tag)===key?open.tag:key);
  const locations=sources.choices.filter(c=>scope==="all"||scope===c.kind);
  function clear(){
    choose(empty,false);setScope("all");setText("");setLocation("");find("");
    pageNeighbours(0);remember([]);
  }
  const query=tagKey(search);
  const pinned=new Set(pins);
  const visible=counts.filter(t=>!query||t.key.includes(query))
    .sort((a,b)=>Number(pinned.has(b.key))-Number(pinned.has(a.key)));
  function choose(next:Selection,track=true){
    if(track&&graph)remember(list=>[...list.slice(-19),filter]);
    if(next.keys[0]!==centre)pageNeighbours(0);
    setFilter(next);
  }
  function toggle(key:string){
    const keys=filter.keys.includes(key)?filter.keys.filter(k=>k!==key):[...filter.keys,key];
    if(graph&&keys.length>1&&keys.includes(key)){
      const i=related.findIndex(t=>t.key===key);
      if(i>=0)pageNeighbours(6*Math.floor(i/6));
    }
    choose({keys,any:filter.any});
  }
  function switchGraph(next:boolean){
    if(next===graph)return;
    if(next&&!centre&&counts.length)setFilter({keys:[counts[0].key]});
    map(next);
  }
  const start=offset<related.length?offset:0;
  const neighbours=related.slice(start,start+6);
  return <dialog className="tg" aria-label="标签视图" ref={box} onCancel={close}
    onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <div className="tg-layout">
      <header className="tg-head">
        <h2><Tags/>标签视图</h2>
        <div className="tg-tabs" role="group" aria-label="查看方式">
          <button aria-pressed={!graph} onClick={()=>switchGraph(false)}><List/>标签列表</button>
          <button aria-pressed={graph} onClick={()=>switchGraph(true)}><Network/>关联图谱</button>
        </div>
        <button aria-label="关闭标签视图" onClick={close}><X/></button>
      </header>
      <aside className="tg-sidebar" aria-label="标签目录">
        <label className="tg-search"><Search/>
          <input type="search" placeholder="搜索标签" aria-label="搜索标签" value={search}
            onChange={e=>{find(e.target.value);more(80)}}/>
        </label>
        <div className="tg-special">
          <button aria-pressed={!centre&&!filter.untagged} onClick={()=>choose(empty)}>
            <Layers/>全部材料<small>{scoped?.length??"…"}</small>
          </button>
          <button aria-pressed={!!filter.untagged} onClick={()=>choose({keys:[],untagged:true})}>
            <Inbox/>未标记<small>{untagged}</small>
          </button>
        </div>
        <div className="tg-caption">标签 · {visible.length}<span>材料数</span></div>
        <div className="tg-catalog" key={query}>
          {visible.slice(0,limit).map(t=>{
            const selected=filter.keys.includes(t.key),star=pinned.has(t.key);
            const action=(star?"取消置顶":"置顶")+t.label;
            return <div className="tg-item" key={t.key} data-active={selected}>
              <button aria-label={t.label} title={t.label} aria-pressed={selected} onClick={()=>toggle(t.key)}>
                {selected?<Check/>:<Hash/>}<span>{t.label}</span>
              </button>
              <button className="tg-pin" aria-pressed={star} aria-label={action} title={action}
                onClick={()=>pin(t.key)}><Pin/></button>
              <small>{t.count}</small>
            </div>;
          })}
          {limit<visible.length&&<button className="tg-more" onClick={()=>more(limit+80)}>更多标签</button>}
          {!visible.length&&found&&<p>{query?"没找到这个标签":"还没有标签"}</p>}
        </div>
      </aside>
      <section className="tg-body">
        <div className="tg-filter">
          <div className="tg-tabs" role="group" aria-label="材料类型">
            {scopes.map(([k,title])=><button key={k} aria-pressed={scope===k}
              onClick={()=>{
                if(k!=="all"&&sources.locations.get(location)?.kind!==k)setLocation("");
                setScope(k);pageNeighbours(0);
              }}>{title}</button>)}
          </div>
          <select className="tg-location" aria-label="目录范围" value={location}
            onChange={e=>{setLocation(e.target.value);pageNeighbours(0)}}>
            <option value="">全部目录</option>
            {location&&!locations.some(c=>c.id===location)&&<option value={location}>原目录已移除</option>}
            {locations.map(c=><option value={c.id} key={c.id}>{c.kind==="chat"?"问答":"笔记"} · {c.label}</option>)}
          </select>
          <label className="tg-search tg-text"><Search/>
            <input type="search" placeholder="搜标题、提问或正文" aria-label="搜索材料正文" value={text}
              maxLength={120} onChange={e=>{setText(e.target.value);pageNeighbours(0)}}/>
          </label>
        </div>
        <div className="tg-chips">
          {filter.keys.length>1&&<select aria-label="标签组合方式" value={filter.any?"any":"all"}
            onChange={e=>choose({...filter,any:e.target.value==="any"})}>
            <option value="all">同时包含</option><option value="any">包含任一</option>
          </select>}
          {filter.untagged?<strong>未标记</strong>:!centre?<span>选择一个或多个标签，跨目录查找问答和笔记。</span>:
            filter.keys.map(k=><button key={k} title={name(k)} aria-label={"移除"+name(k)} onClick={()=>toggle(k)}>
              <span>{name(k)}</span><X/></button>)}
          {(centre||filter.untagged||location||text||scope!=="all")&&<button className="tg-clear" onClick={clear}>清空筛选</button>}
        </div>
        {!found?<div className="tg-empty" role="status">正在查找「{term}」…</div>:
        <div className="tg-content" data-graph={graph}>
          {graph&&<section className="tg-graph" aria-label="标签关联">
            <div className="tg-path">
              <button aria-label="返回上一步" disabled={!trail.length} onClick={()=>{
                choose(trail[trail.length-1],false);remember(trail.slice(0,-1));
              }}><ArrowLeft/>返回</button>
              {trail.filter(s=>s.keys[0]&&s.keys[0]!==centre).slice(-2).map((s,i)=><span key={i}>{name(s.keys[0])} ›</span>)}
              <b>{centre?name(centre):"选择标签"}</b>
              {related.length>6&&<button className="tg-clear" onClick={()=>pageNeighbours(start+6>=related.length?0:start+6)}>换一组</button>}
            </div>
            {centre?<Graph centre={name(centre)} count={counts.find(t=>t.key===centre)?.count??0}
              neighbours={neighbours} active={filter.any?[]:filter.keys.slice(1)}
              select={k=>choose({keys:[k]})} pair={k=>choose({keys:[centre,k]})}/>:
              <p className="tg-empty">在左侧选择一个标签，查看和它一起出现过的标签。</p>}
            <p>{!centre?"":neighbours.length?"点标签换中心，点连线上的数字查看两者共有的材料。":"这个标签在当前范围内还没有关联。"}</p>
          </section>}
          <section className="tg-results" aria-label="匹配的材料">
            <div className="tg-summary">
              <strong aria-live="polite">{rows.length} 条材料</strong>
              <small>同源单轮问答和笔记合并计数</small>
            </div>
            {!graph&&related.length>0&&<div className="tg-related">相关标签
              {related.slice(0,5).map(t=><button key={t.key} onClick={()=>toggle(t.key)}>
                <Plus/>{t.label}</button>)}
            </div>}
            <Results key={JSON.stringify([filter,scope,location,term])} rows={rows} names={names} selected={filter.keys}
              hits={found.hits} term={term} toggle={toggle} visit={visit} clear={clear}/>
          </section>
        </div>}
      </section>
    </div>
  </dialog>;
}

// Positions leave a full hit target between each label and the centre.
const ring=[[50,10],[83,29],[83,71],[50,90],[17,71],[17,29]];
const positions=[[0],[0],[5,2],[0,2,4],[5,1,2,4],[0,1,2,4,5],[0,1,2,3,4,5]];
function Graph({centre,count,neighbours,active,select,pair}:{
  centre:string; count:number; neighbours:TagCount[]; active:string[];
  select:(key:string)=>void; pair:(key:string)=>void;
}){
  const points=neighbours.map((t,i)=>{
    const [x,y]=ring[positions[neighbours.length][i]];
    return {...t,x,y,on:active.includes(t.key)};
  });
  return <div className="tg-network">
    <svg width="100%" height="100%" aria-hidden="true">
      {points.map(p=><g key={p.key} data-on={p.on} onClick={()=>pair(p.key)}>
        <line x1="50%" y1="50%" x2={p.x+"%"} y2={p.y+"%"} stroke="transparent" strokeWidth="18"/>
        <line x1="50%" y1="50%" x2={p.x+"%"} y2={p.y+"%"} stroke="currentColor"
          strokeWidth={Math.min(5,1+Math.log2(p.count))}/>
      </g>)}
    </svg>
    <div className="tg-hub" title={centre}><b>{centre}</b><small>{count} 条</small></div>
    {points.map(p=><button className="tg-node" key={p.key} style={{left:p.x+"%",top:p.y+"%"}}
      aria-label={"以"+p.label+"为中心"} title={p.label} data-on={p.on}
      onClick={()=>select(p.key)}><span>{p.label}</span></button>)}
    {points.map(p=>{
      const hint=centre+" 与 "+p.label+" 共有 "+p.count+" 条材料";
      return <button key={p.key} aria-label={hint} title={hint} aria-pressed={p.on} className="tg-edge"
        style={{left:(50+p.x)/2+"%",top:(50+p.y)/2+"%"}} onClick={()=>pair(p.key)}>{p.count}</button>;
    })}
  </div>;
}

function Results({rows,names,selected,toggle,visit,clear,hits,term}:{
  rows:TagGroup[]; names:Map<string,string>; selected:string[];
  hits:ReturnType<typeof searchTagSources>["hits"]; term:string;
  toggle:(key:string)=>void; visit:Props["visit"]; clear:()=>void;
}){
  const [limit,show]=useState(40);
  return <div className="tg-scroll">
    {rows.slice(0,limit).map(group=>{
      const keys=[...new Set(group.items.flatMap(item=>item.tags))];
      const original=group.items.find(it=>it.kind==="chat");
      return <article key={group.id}>
        {group.items.map(item=>{
          const isNote=item.kind==="note";
          const {page,snippet,titleOnly}=tagDestination(item,selected,hits);
          const spot=snippet?.toLowerCase().indexOf(term.toLowerCase())??-1;
          const question=isNote?(page!==undefined?item.pages[page].question:""):item.question;
          const label=isNote?"笔记":"问答";
          return <button className="tg-target" key={isNote?item.noteId:"chat"}
            title={label+" · "+item.path+" / "+item.title} onClick={()=>visit(item,page,titleOnly?"":term,
              isNote?hits.get(item)?.map(h=>h.page??-1):undefined)}>
            <span className="tg-line" data-note={isNote}>
              {isNote?<BookOpen/>:<MessageSquare/>}{label}
              <small>{item.path} / {item.title}</small>
              {page!==undefined&&item.kind==="note"&&item.pages.length>1&&<em>第 {page+1} 页</em>}
            </span>
            {!(isNote&&original&&question===original.question)&&<strong>{question||item.title}</strong>}
            {snippet&&<span className="tg-excerpt">{spot<0?snippet:<>{snippet.slice(0,spot)}<mark>{snippet.slice(spot,spot+term.length)}</mark>{snippet.slice(spot+term.length)}</>}</span>}
            <ChevronRight/>
          </button>;
        })}
        {!!keys.length&&<div className="tg-words">{keys.map(k=>
          <button key={k} title={names.get(k)} aria-pressed={selected.includes(k)}
            onClick={()=>toggle(k)}>#{names.get(k)}</button>)}</div>}
      </article>;
    })}
    {rows.length>limit&&<button className="tg-more" onClick={()=>show(limit+40)}>再看 40 条</button>}
    {!rows.length&&<div className="tg-empty"><Search/><strong>没有找到匹配的材料</strong>
      <span>可以减少标签，或切换到其他材料类型。</span><button onClick={clear}>查看全部材料</button></div>}
  </div>;
}
