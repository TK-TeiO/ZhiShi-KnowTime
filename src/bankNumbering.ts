import {sourceMap,type Original} from "./bankImport.ts";
import {savedDraft,type BankDraft,type Batch,type Problem} from "./questionBank.ts";

type Item={batch:number;row:number;parent:Problem;child?:Problem;original:Problem;line:string};
export type Numbering={previous?:Item;next?:Item;undo?:Item;suspect?:boolean};
const volume=(q:Problem|Batch)=>q.volume?.trim()??"";

// A list is always identified by its place in the original, never by its number.
// Ambiguous rows, a split into subquestions and a later page join break adjacency.
export function numberingOptions(draft:BankDraft,source=sourceMap(draft.pending)){
  const qs=draft.bank.questions;
  const options=new Map<string,Numbering>();
  const rows=draft.pending.map(()=>new Map<number,{ref:Original;at?:number}|null>());
  const tail=new Map<number,number>();
  qs.forEach((q,at)=>{
    const refs=source.byId.get(q.id);
    if(!refs?.length)return;
    if(refs.every(r=>r.batch===refs[0].batch&&r.item))tail.set(at,Math.max(...refs.map(r=>r.row)));
    for(const ref of refs){
      const batch=rows[ref.batch];
      batch.set(ref.row,batch.has(ref.row)?null:{ref,at});
    }
  });
  for(const ref of source.missing)rows[ref.batch].set(ref.row,{ref});
  function get(q:Problem){
    const result=options.get(q.id)??{};
    options.set(q.id,result);
    return result;
  }
  rows.forEach((batchRows,batch)=>{
    const b=draft.pending[batch];
    const joined=new Set(b.links?.filter(l=>l.list).map(l=>l.row));
    for(const [row,entry] of batchRows){
      const prior=batchRows.get(row-1);
      if(!entry||prior?.at===undefined||!prior.ref.item?.number)continue;
      const {item,marker}=entry.ref;
      if(!item?.question||!marker||!/^\s*\d/.test(marker))continue;
      const parent=qs[prior.at],line=marker+item.question;
      if(volume(parent)!==volume(b))continue;
      const part={batch,row,parent,original:item,line};
      if(joined.has(row)){
        if(entry.at===prior.at&&tail.get(prior.at)===row)get(parent).undo=part;
        continue;
      }
      if(tail.get(prior.at)!==row-1)continue;
      const child=entry.at===undefined?undefined:qs[entry.at];
      if(child&&(entry.at!==prior.at+1||volume(child)!==volume(b)||source.byId.get(child.id)?.length!==1))continue;
      const candidate={...part,child};
      get(parent).next=candidate;
      if(child)get(child).previous=candidate;
      // Only hint at likely numbering resets. Ordinary adjacent questions stay collapsed.
      if(+item.number<=+prior.ref.item.number||/[：:]\s*$/.test(parent.question))get(parent).suspect=true;
    }
  });
  return options;
}

export function changeNumbering(draft:BankDraft,id:string,direction:"previous"|"next"|"undo"){
  const part=numberingOptions(draft).get(id)?.[direction];
  if(!part)throw Error("请先核对相邻的同卷原文。");
  const {batch,row,parent,child,original,line}=part;
  const pending=draft.pending.slice(),questions=draft.bank.questions.slice();
  const index=questions.indexOf(parent),b=pending[batch],links=(b.links??[]).filter(l=>l.row!==row);
  let {question,answer}=parent;
  if(direction==="undo"){
    const list=b.links?.find(l=>l.row===row&&l.id===parent.id)?.list;
    if(!list)throw Error("未找到列表还原记录。");
    if(list.addedQuestion){
      if(!question.endsWith("\n"+line))throw Error("列表末尾已修改，请先对照原文恢复该项，避免撤回时覆盖修改。");
      question=question.slice(0,-line.length-1);
    }
    if(list.addedAnswer){
      if(answer!==original.answer)throw Error("合入的答案已有修改，请先核对，避免撤回时丢失。");
      answer="";
    }
    if(list.itemId){
      questions.splice(index+1,0,{...original,id:list.itemId,topic:list.topic??"",ai:list.ai});
      links.push({id:list.itemId,row});
    }
  }else{
    if(child&&(child.number!==original.number||child.question!==original.question||child.answer!==original.answer||
      child.picture||child.hint||child.points||child.topic&&!child.ai||child.extraRefs?.length||child.source?.id!==original.source?.id||
      child.source?.page!==original.source?.page||child.source?.area||draft.corrections?.some(c=>c.questionId===child.id)))
      throw Error("该项已有改动、分值、题图或待办纠错。请先核对原文与答案，避免误并。");
    if(!question.trim())throw Error("请先补全上题题干。");
    if(original.answer&&answer&&answer!==original.answer)
      throw Error("两处答案不同，请核对后再操作。原有答案未修改。");
    // The model may already have kept the line but omitted its standalone entry.
    const addedQuestion=!("\n"+question+"\n").includes("\n"+line+"\n");
    const addedAnswer=!!original.answer&&!answer;
    if(addedQuestion)question+="\n"+line;
    if(addedAnswer)answer=original.answer;
    if(child)questions.splice(index+1,1);
    links.push({id:parent.id,row,list:{itemId:child?.id,topic:child?.topic||undefined,ai:child?.ai,
      addedQuestion:addedQuestion||undefined,addedAnswer:addedAnswer||undefined}});
  }
  pending[batch]={...b,links:links.sort((a,b)=>a.row-b.row)};
  questions[index]={...parent,question,answer};
  const next={bank:{...draft.bank,questions},pending};
  savedDraft({...draft,...next});
  return {next,index,part};
}
