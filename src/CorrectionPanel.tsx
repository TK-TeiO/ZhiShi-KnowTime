import {useState} from "react";
import {Download,FileInput,MessageSquareText} from "lucide-react";
import {addCorrections,adopt,correctionFile,fields,fileLimit,inspect,makeCorrection,maxText,parseCorrection,
  type Correction,type Field,type Target} from "./bankCorrections";
import {figures,type BankDraft} from "./questionBank";
import {checkSecrets} from "./quickIntake";
import {ProblemText} from "./ProblemText";
import "./bankCorrections.css";

function safe(c:Correction){
  try{for(const value of Object.values(c))if(typeof value==="string")checkSecrets(value)}
  catch{throw Error("纠错单疑似含密钥或密码，请移除后再试。")}
}
function label(c:Correction){
  return ["第 "+c.edition+" 版",c.volume,c.number&&"题号 "+c.number,fields[c.field]].filter(Boolean).join(" · ");
}
function Contents({item}:{item:Correction}){
  return <>
    {item.reason&&<div className="qc-reason"><b>问题说明</b><p>{item.reason}</p></div>}
    {item.suggestion&&<div><b>建议改为</b><p><ProblemText text={item.suggestion}/></p></div>}
  </>;
}
export function ReportProblem({target}:{target:Target}){
  const [field,pick]=useState<Field>("answer"),[reason,describe]=useState("");
  const [suggestions,write]=useState<Partial<Record<Field,string>>>({});
  const suggestion=suggestions[field]??"";
  function propose(value:string){write({...suggestions,[field]:value})}
  const [preview,show]=useState<Correction>(),[error,warn]=useState(""),[sent,done]=useState(false);
  const q=target.q;
  function prepare(){
    try{
      const item=makeCorrection(target,field,reason,suggestion);
      safe(item);show(item);warn("");
    }catch(e){warn(e instanceof Error?e.message:"请检查纠错内容。")}
  }
  function save(){
    if(!preview)return;
    const url=URL.createObjectURL(new Blob([correctionFile(preview)],{type:"application/octet-stream"}));
    const a=document.createElement("a");
    a.href=url;
    a.download="知时纠错-"+fields[preview.field]+"-"+Date.now()+".zqc";
    a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    show(undefined);describe("");propose("");done(true);
  }
  return <details className="qc-form" onToggle={e=>{
    if(e.currentTarget.open)e.currentTarget.scrollIntoView({block:"nearest"});
  }}>
    <summary><MessageSquareText/>反馈这道题</summary>
    {preview?<><strong>{label(preview)}</strong><Contents item={preview}/>
      <small>文件还包含题库和题目的编号、版本匹配标记。请确认填写的文字适合分享。不会自动发送。</small>
      <div className="ex-tools"><button onClick={()=>show(undefined)}>返回修改</button>
        <button className="tb-cta" onClick={save}><Download/>导出纠错单</button></div></>:<>
      {sent&&<p role="status">已请求保存。请把下载的 .zqc 文件发给整理者。</p>}
      <small>针对题库原版反馈，不附带个人编辑、作答、笔迹或题图。一次反馈一项。</small>
      <label>反馈位置<select value={field} onChange={e=>{pick(e.target.value as Field);warn("");done(false)}}>
        {(Object.keys(fields) as Field[]).map(f=><option value={f} key={f}>{fields[f]}</option>)}
      </select></label>
      {field!=="picture"&&<div><b>题库原文</b><p>{q[field]||"未填写"}</p></div>}
      <label>问题说明<textarea rows={2} maxLength={800} placeholder="例如第 3 步漏了一次命中" value={reason} onChange={e=>{describe(e.target.value);done(false)}}/></label>
      {field!=="picture"&&<label>建议替换为（选填，请写完整内容）
        <textarea aria-label="建议替换为" rows={3} maxLength={maxText[field]} value={suggestion} onChange={e=>{propose(e.target.value);done(false)}}/>
      </label>}
      <div className="ex-tools">{field!=="picture"&&!!q[field]&&!suggestion&&<button onClick={()=>{propose(q[field]!);done(false)}}>复制原文再改</button>}
        <button onClick={prepare}>预览纠错单</button></div>
      {error&&<p role="alert">{error}</p>}
    </>}
  </details>;
}

type Props={
  draft:BankDraft;update:(patch:Partial<BankDraft>)=>void;
  run:(work:()=>Promise<void>)=>Promise<void>;locate:(index:number,scroll?:boolean)=>void;
};
export function CorrectionInbox({draft,update,run,locate}:Props){
  const {bank,corrections:list=[]}=draft;
  const [cursor,move]=useState(0),[status,notify]=useState("");
  const index=Math.min(cursor,list.length-1),item=list[index];
  const match=item?inspect(bank,item):undefined;
  async function read(files:File[]){
    notify("");
    if(files.length>100)throw Error("一次最多选择 100 份纠错单。");
    const items:Correction[]=[];
    for(const [i,f] of files.entries()){
      try{
        if(f.size>fileLimit)throw Error("超过 48 KiB。");
        const c=parseCorrection(new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer()));
        safe(c);items.push(c);
        inspect(bank,c);
      }catch(e){throw Error("第 "+(i+1)+" 份文件无法导入，本批未修改。"+(e instanceof Error?e.message:"请重新选择。"))}
    }
    const result=addCorrections(bank,list,items);
    if(result.list.length!==list.length){
      update({corrections:result.list});move(list.length);
    }
    notify("新增 "+(items.length-result.duplicate)+" 条，重复或已采用 "+result.duplicate+" 条。");
  }
  function finish(apply:boolean){
    const corrections=list.filter((_,i)=>i!==index);
    const next=apply?adopt(bank,item):bank;
    update({bank:next,corrections:corrections.length?corrections:undefined});
    if(apply&&match)locate(match.at);
    notify(apply?"已写入整理草稿，确认入库后才会更新题库。":"已略过，原题保留。");
    move(Math.max(0,Math.min(index,corrections.length-1)));
  }
  return <div className="qc-inbox">
    <div className="qb-line">
      <label className="qb-file"><FileInput/>导入纠错单<input type="file" multiple accept=".zqc" aria-label="导入纠错单" onChange={e=>{
        const files=Array.from(e.target.files??[]);e.target.value="";
        if(files.length)void run(()=>read(files));
      }}/></label>
      <small>{list.length?list.length+" 条待核对":"可多选同学发来的 .zqc 文件，建议需逐条核对。"}</small>
      {status&&<small role="status">{status}</small>}
    </div>
    {item&&match&&<div className="qc-review">
      <div className="qb-line">
        <b>核对纠错单</b>
        <select className="qb-grow" aria-label="选择纠错单" value={index} onChange={e=>move(+e.target.value)}>
          {list.map((c,i)=><option key={i} value={i}>{i+1} / {list.length}　{label(c)}</option>)}
        </select>
        <strong>{match.state}</strong>
      </div>
      <div className="qc-pair">
        <div><b>当前草稿 · {fields[item.field]}</b>
          {match.q?<>{item.field==="picture"?match.q.picture?figures(match.q).map((src,i)=><img key={i} src={src} alt={"待核对题图 "+(i+1)}/>):<p>未添加题图</p>:
            <p><ProblemText text={match.q[item.field]||"未填写"}/></p>}
            {item.field!=="question"&&<small>{match.q.question.slice(0,180)}</small>}</>:<p>原题可能已删除，不能按题号猜测匹配。</p>}
        </div>
        <div><Contents item={item}/></div>
      </div>
      {match.state==="题目已改变"&&<p>收到建议后，题干、答案、图片或目标字段已有变化。请在下方手动核对，不能直接覆盖。</p>}
      <div className="qb-line">
        {match.state==="可采纳"&&<button className="tb-cta" onClick={()=>finish(true)}>采纳到草稿</button>}
        {match.q&&<button onClick={()=>locate(match.at,true)}>定位到题目</button>}
        <button onClick={()=>finish(false)}>{match.state==="已有相同内容"?"标为已处理":"略过这条"}</button>
        <small>问题说明不会进入分享文件。手动处理后可移除这条建议。</small>
      </div>
    </div>}
  </div>;
}
