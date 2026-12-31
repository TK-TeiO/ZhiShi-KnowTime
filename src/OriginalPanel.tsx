import type {Original} from "./bankImport";
import type {Problem} from "./questionBank";
import {ask} from "./PromptHost";

export function OriginalPanel({originals,choices,q,replace}:{
  originals:Original[];choices:string[];q:Problem;replace:(fields:Partial<Problem>)=>void;
}){
  async function apply(field:"question"|"answer",value:string){
    const name=field==="answer"?"答案":"题干";
    if(q[field].trim()&&!await ask({title:"替换当前"+name+"？",
      message:"仅更改草稿的这项文字，其余内容保留。",detail:<pre className="qb-proof">{value}</pre>,
      action:"替换"+name}))return;
    replace({[field]:value});
  }
  function action(field:"question"|"answer",value:string){
    if(value.length>6000)return <small>内容过长，请手动摘取。</small>;
    if(value===q[field])return <small>与当前{field==="answer"?"答案":"题干"}一致</small>;
    return <button onClick={()=>void apply(field,value)}>{field==="answer"?"采用这份答案":"采用原题干"}</button>;
  }
  return <div className="qb-original" role="region" aria-label="原文对照">
    {originals.map(({batch,row,item,raw})=><div key={batch+"-"+row}>
      <b>第 {batch+1} 批 · {item?.number?"原题 "+item.number:item?"原文":"仅定位到整批"}</b>
      {!item?<pre>{raw}</pre>:<>
        <pre>{item.question}</pre>
        {item.question&&action("question",item.question)}
        {item.answer?<><strong>原文答案</strong><pre>{item.answer}</pre>{action("answer",item.answer)}</>:<small>未读到单独标明的答案</small>}
      </>}
    </div>)}
    {choices.length>0&&<div><b>本卷答案表 · {q.number}</b>
      {choices.length>1&&<small>同一题号有不同答案，请核对后选择。</small>}
      {choices.map((v,i)=><div key={i}><pre>{v}</pre>{action("answer",v)}</div>)}
    </div>}
  </div>;
}
