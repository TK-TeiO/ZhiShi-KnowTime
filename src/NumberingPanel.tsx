import {ask} from "./PromptHost";
import {changeNumbering,type Numbering} from "./bankNumbering";
import type {BankDraft} from "./questionBank";
import "./bankNumbering.css";

type Props={draft:BankDraft;id:string;options:Numbering;
  apply:(delta:Pick<BankDraft,"bank"|"pending">,index:number,message:string)=>void;
  run:(work:()=>Promise<void>)=>Promise<void>};
export function NumberingPanel({draft,id,options,apply,run}:Props){
  const {previous,next,undo,suspect}=options;
  async function restore(direction:"previous"|"next"|"undo"){
    const {next:delta,index,part}=changeNumbering(draft,id,direction);
    const q=delta.bank.questions[index];
    if(direction==="undo"){
      apply(delta,index,delta.bank.questions.length>draft.bank.questions.length
        ?"已将末项恢复为独立题目。":"已撤回末项。请重新核对原稿中未匹配的行。");
      return;
    }
    const note=part.child?"该项将不再单独出题。"+(part.child.topic?"单独考点「"+part.child.topic+"」不会并入上题。":""):
      "该行将不再提示漏题。";
    const included=q.question===part.parent.question?"题干已含整行，不重复添加。":"";
    if(!await ask({title:"将编号 "+part.original.number+" 作为题内列表项？",
      subject:(q.volume||"未分卷")+" · "+(q.number||"未编号题")+" · 合并预览",
      message:note+included+"请核对题干和答案。入库、移除原文或继续拆合前可逐项撤回。",
      detail:<pre className="qb-proof">{q.question}{"\n\n参考答案\n"}{q.answer||"待核对"}</pre>,action:"确认还原列表项"}))return;
    apply(delta,index,"已按原编号还原列表项。可继续处理下一项，或撤回末项。");
  }
  return <details className="qb-numbering" open={!!(suspect||undo)}>
    <summary>核对题内编号{suspect?" · 可能误拆了列表":""}</summary>
    <small>数字行若属于上一题，可按原稿逐项还原。普通题号无需处理。</small>
    {undo&&<div><pre>{undo.line}</pre><button onClick={()=>void run(()=>restore("undo"))}>撤回末项</button></div>}
    {previous&&<div><pre>上题 {previous.parent.number}　{previous.parent.question}</pre>
      <button onClick={()=>void run(()=>restore("previous"))}>本项归入上题</button></div>}
    {next&&<div><pre>{next.child?"下一项":"未匹配行"}　{next.line}</pre>
      <button onClick={()=>void run(()=>restore("next"))}>下一项归入本题</button></div>}
  </details>;
}
