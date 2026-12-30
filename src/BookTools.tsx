import {useMemo,useState} from "react";
import {data,prose,type Run} from "./textbooks";
import {sources,sourceKey,type BookRef} from "./bookRef";
import type {Entry} from "./model";

export function ChapterForm({id,page,value,done}:{id:string;page:number;value:string;done:()=>void}){
  const [title,set]=useState(value),[error,warn]=useState("");
  async function save(title:string){
    try{await data("chapter",{id,n:page,title});set(title);done()}
    catch(e){warn(String(e))}
  }
  return <details className="tb-tools"><summary>{value?"编辑":"添加"}第 {page} 页目录</summary>
    <form className="tb-editor" onSubmit={e=>{e.preventDefault();void save(title.trim())}}>
      <input aria-label="本页目录标题" placeholder="章节或考点名称" maxLength={120} value={title} onChange={e=>set(e.target.value)}/>
      <div className="tb-row"><button disabled={!title.trim()||title.trim()===value}>保存目录</button>
      {value&&<button type="button" onClick={()=>void save("")}>恢复原目录</button>}</div>
      {error&&<small role="alert">{error}</small>}
    </form>
  </details>;
}

// Preserve word rectangles for unchanged lines. A corrected line has one box,
// typed additions without coordinates remain searchable at page level only.
function lineGroups(runs:Run[]){
  const rows:Run[][]=[];
  for(const run of runs){
    const row=rows.at(-1),prev=row?.at(-1);
    if(!row||!prev||!run[3]||Math.abs(prev[2]-run[2])>Math.max(prev[4],run[4])*.6)rows.push([run]);
    else row.push(run);
  }
  return rows;
}
function correct(row:Run[],value:string):Run[]{
  if(!value.trim())return [];
  if(value===prose(row))return row;
  const x=Math.min(...row.map(r=>r[1])),y=Math.min(...row.map(r=>r[2]));
  return [[value,x,y,Math.max(...row.map(r=>r[1]+r[3]))-x,Math.max(...row.map(r=>r[2]+r[4]))-y]];
}
export function PageCorrections({runs,save}:{runs:Run[];save:(r:Run[])=>Promise<void>}){
  const rows=useMemo(()=>lineGroups(runs),[runs]);
  const [editing,toggle]=useState(false),[values,set]=useState<string[]>([]),[extra,add]=useState("");
  const [busy,wait]=useState(false),[error,warn]=useState("");
  async function commit(){
    const next=rows.flatMap((row,i)=>correct(row,values[i]));
    for(const line of extra.split("\n"))if(line.trim())next.push([line.trim(),0,0,0,0]);
    if(!next.length)return warn("请至少保留一行文字。");
    wait(true);
    try{await save(next);toggle(false)}
    catch(e){warn(String(e))}
    finally{wait(false)}
  }
  return editing?<div className="tb-editor">
    <p>逐行校对，清空可删除该行。补录文字只能定位到页。保存后保留原图，自动索引会跳过本页。</p>
    {values.map((v,i)=><input key={i} aria-label={"第 "+(i+1)+" 行"} value={v} onChange={e=>set(values.map((s,j)=>i===j?e.target.value:s))}/>)}
    <textarea aria-label="补录文字" placeholder="补录漏掉的文字" value={extra} maxLength={20000} onChange={e=>add(e.target.value)}/>
    {error&&<small role="alert">{error}</small>}
    <div className="tb-row"><button disabled={busy} onClick={()=>toggle(false)}>取消</button><button disabled={busy} onClick={()=>void commit()}>保存校正</button></div>
  </div>:<button onClick={()=>{set(rows.map(prose));add("");warn("");toggle(true)}}>校正本页文字</button>;
}

export type Relink=(id:string,old:BookRef,next:BookRef)=>Promise<boolean>;
export function RebindSource({notes,next,relink}:{notes:Entry[];next:BookRef;relink:Relink}){
  const [filter,find]=useState(""),[error,warn]=useState("");
  const [open,expand]=useState(false);
  const key=sourceKey(next);
  const choices=useMemo(()=>open?notes.filter(n=>n.kind==="知识笔记"&&n.id).flatMap(n=>sources(n.document)
    .filter(r=>sourceKey(r)!==key)
    .map(ref=>({id:n.id,ref,label:(n.document?.title||"未命名笔记")+" · "+(ref.label||"第 "+ref.page+" 页")}))):[],[notes,key,open]);
  const filtered=choices.filter(c=>c.label.toLowerCase().includes(filter.trim().toLowerCase()));
  return <details className="tb-tools" onToggle={e=>expand(e.currentTarget.open)}><summary>将旧引用改到{next.area?"此选区":"本页"}</summary>
    <p>换版后，选择要重新定位的出处。笔记正文和题图保持原样。</p>
    <label className="tb-query"><input placeholder="查找笔记或原书名" value={filter} onChange={e=>find(e.target.value)}/></label>
    {error&&<p role="alert">{error}</p>}
    {!filtered.length&&<small>没有其他引用</small>}
    {filtered.slice(0,40).map(({id,ref,label},i)=><button className="tb-hit" key={i} onClick={async()=>{
      try{if(await relink(id,ref,next)){find("");warn("")}}catch(e){warn(String(e))}
    }}>{label}</button>)}
    {filtered.length>40&&<small>仅显示前 40 处，请输入标题缩小范围。</small>}
  </details>;
}
