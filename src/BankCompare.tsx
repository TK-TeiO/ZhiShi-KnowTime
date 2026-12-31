import {useMemo,useState} from "react";
import type {PracticeIndex,PracticeRecord} from "./bookPractice";
import {figures,problemKey,type Bank,type Problem} from "./questionBank";
import {ProblemText} from "./ProblemText";
import "./bankCompare.css";

type Props={before:Bank;after:Bank;journal:PracticeIndex["journal"]};
const labels={revised:"题面或答案",removed:"移除",meta:"仅资料调整",added:"新增"};
type Change={
  from?:Problem;to?:Problem;kind:keyof typeof labels;fields:string[];
  detached:boolean;restored:boolean;kept:boolean;
};
function hasWork(r?:PracticeRecord){
  return !!(r?.total||r?.attempts.length||r?.draft||r?.reviewSlots?.length);
}
function compare({before,after,journal}:Props){
  const old=new Map(before.questions.map(q=>[q.id,q]));
  const changes:Change[]=[];
  let kept=0,detached=0,restored=0;
  function check(from?:Problem,to?:Problem){
    const prev=from&&problemKey(before,from),next=to&&problemKey(after,to);
    const was=!!prev&&hasWork(journal.get(prev)),will=!!next&&hasWork(journal.get(next));
    const same=prev===next;
    if(was&&same)kept++;
    if(was&&!same)detached++;
    if(will&&!same)restored++;
    const fields:string[]=[];
    if(from&&to){
      if(from.question!==to.question)fields.push("题干");
      if(from.picture!==to.picture||JSON.stringify(from.extras)!==JSON.stringify(to.extras))fields.push("题图");
      if(from.points!==to.points)fields.push("分值");
      if(from.answer!==to.answer)fields.push("答案");
      if(from.volume!==to.volume)fields.push("卷名");
      if(from.number!==to.number)fields.push("题号");
      if(from.topic!==to.topic)fields.push("考点");
      if(from.hint!==to.hint)fields.push("提示");
      if(from.ai!==to.ai)fields.push("AI 标记");
      if(!fields.length&&same)return;
    }
    const kind=!from?"added":!to?"removed":same?"meta":"revised";
    changes.push({from,to,kind,fields,detached:was&&!same,restored:will&&!same,kept:was&&same});
  }
  for(const q of after.questions){
    check(old.get(q.id),q);
    old.delete(q.id);
  }
  for(const q of old.values())check(q);
  const types=Object.keys(labels) as Change["kind"][];
  const groups=types.map(kind=>({name:labels[kind],rows:changes.filter(c=>c.kind===kind)}));
  const affected=changes.filter(c=>c.detached||c.restored);
  const filters=[{name:"全部变化",rows:changes},{name:"影响记录",rows:affected},...groups].filter(g=>g.rows.length);
  return {groups,filters,kept,detached,restored,changes};
}
function identity(q:Problem){
  return [q.volume,q.number||"无题号",q.topic,q.ai&&"AI 整理"].filter(Boolean).join(" · ");
}
function Side({title,q,fields}:{title:string;q?:Problem;fields:string[]}){
  return <div className="qb-comparison-side">
    <strong>{title}</strong>
    {!q?<p>此版本没有这道题</p>:<>
      <p>{identity(q)}</p>
      {(q.points||fields.includes("分值"))&&<div><b data-changed={fields.includes("分值")}>分值</b>　{q.points??"未设置"}</div>}
      <b data-changed={fields.includes("题干")}>题干</b>
      <div><ProblemText text={q.question||"见题图"}/></div>
      {(q.picture||fields.includes("题图"))&&<><b data-changed={fields.includes("题图")}>题图</b>
        {q.picture?figures(q).map((src,i)=><img key={i} src={src} alt={title+"题图 "+(i+1)}/>):<div>无图</div>}</>}
      {(q.hint||fields.includes("提示"))&&<><b data-changed={fields.includes("提示")}>提示</b>
        <div><ProblemText text={q.hint||"无提示"}/></div></>}
      <b data-changed={fields.includes("答案")}>参考答案</b>
      <div><ProblemText text={q.answer||"未提供"}/></div>
    </>}
  </div>;
}
function Inspect({filters}:Pick<ReturnType<typeof compare>,"filters">){
  const [group,pick]=useState(""),[at,move]=useState(0);
  const current=filters.find(g=>g.name===group)??filters[0];
  const rows=current.rows,index=Math.min(at,rows.length-1),item=rows[index];
  return <>
    <div className="qb-line">{filters.map(g=><button type="button" key={g.name} aria-pressed={current===g}
      onClick={()=>{pick(g.name);move(0)}}>{g.name} {g.rows.length}</button>)}</div>
    <div className="qb-line">
      <button type="button" disabled={!index} onClick={()=>move(index-1)}>上一处</button>
      <select className="qb-grow" aria-label="选择变化的题目" value={index} onChange={e=>move(+e.target.value)}>
        {rows.map(({from,to,kind},i)=>{
          const q=to??from!;
          return <option key={q.id} value={i}>{i+1} / {rows.length}　{labels[kind]}　{identity(q)}　{q.question.slice(0,30)}</option>;
        })}
      </select>
      <button type="button" disabled={index===rows.length-1} onClick={()=>move(index+1)}>下一处</button>
    </div>
    <p aria-live="polite">{item.fields.length?item.fields.join("、")+"有变化":labels[item.kind]}
      {item.kept&&" · 保留当前进度"}{item.detached&&" · 原记录仍在本机，替换后暂不关联"}
      {item.restored?" · 可找回目标版本的练习记录":item.kind==="revised"?" · 需重新练习":""}</p>
    <div className="qb-comparison-pair" key={current.name+index}>
      <Side title="当前版本" q={item.from} fields={item.fields}/>
      <Side title="替换后" q={item.to} fields={item.fields}/>
    </div>
  </>;
}
function caption(b:Bank){
  return [b.title,b.year,"第 "+b.edition+" 版",b.author||"未署名"].filter(Boolean).join(" · ");
}
export function BankCompare({before,after,journal}:Props){
  const {groups,filters,kept,detached,restored,changes}=useMemo(()=>compare({before,after,journal}),[before,after,journal]);
  const [expanded,toggle]=useState(false);
  const reordered=!changes.length&&before.questions.some((q,i)=>q.id!==after.questions[i].id);
  const warnings=[
    before.author!==after.author&&"整理者署名发生变化，请核对来源。",
    after.edition<before.edition&&"目标版本号较低，可能缺少后续修订。",
    after.edition===before.edition&&(changes.length||reordered||caption(before)!==caption(after)||before.revisionNote!==after.revisionNote)?"版本号相同，内容有差异。":""
  ].filter(Boolean);
  return <div className="qb-comparison">
    <strong>本机已有这份题库</strong>
    <p>当前　{caption(before)}<br/>目标　{caption(after)}</p>
    {!!warnings.length&&<p role="alert">{warnings.join("")}</p>}
    <b>{changes.length?groups.map(g=>g.name+" "+g.rows.length+" 题").join("　"):reordered?"题目顺序改变，进度不变。":"题目内容相同，进度不变。"}</b>
    <p>当前计划中，{kept} 题保留记录，{detached} 题的原记录暂不关联，{restored} 题可恢复记录。
      {!!detached&&"旧记录留在本机，重新安装对应题面后可找回。"}
      {groups[0].rows.length>0&&"修改题干、题图或答案后，未练过的版本需重新练习。"}</p>
    {!!changes.length&&<details onToggle={e=>toggle(e.currentTarget.open)}>
      <summary>逐题对照 · {changes.length} 处变化</summary>
      {expanded&&<Inspect filters={filters}/>}
    </details>}
  </div>;
}
