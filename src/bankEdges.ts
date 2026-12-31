import {checkedEdgeRange,references,savedDraft,type BankDraft,type Batch,type EdgeRange,type Problem} from "./questionBank.ts";
import {bodyText,sourceMap} from "./bankImport.ts";

type Action="skip"|"open"|"own"|"question"|"answer"|"undo";
const append=(text:string,part:string)=>[text,part].filter(Boolean).join("\n");
function remove(text:string,part:string){
  if(!part)return text;
  if(text===part)return "";
  if(!text.endsWith("\n"+part))throw Error("接续的文字已改动。请对照原文恢复末尾文字，或手动拆开，避免覆盖修改。");
  return text.slice(0,-part.length-1);
}
export function canJoin(item:Problem,q?:Problem){
  if(!q||(q.volume?.trim()||"")!==(item.volume?.trim()||""))return false;
  const last=references(q).at(-1);
  return item.source?last?.id===item.source.id&&last.page+1===item.source.page:!last;
}
// Work with the exact text before the next heading, including any inline answer marker.
export function edgeText(b:Batch){
  return b.raw.slice(0,b.raw.length-bodyText(b).length).replace(/\r\n?/g,"\n").trim();
}
export function selectEdgeRange(b:Batch,range?:EdgeRange):Batch{
  if(!b.done||b.edge!=="open"||b.links?.some(l=>l.row===0))throw Error("请先撤回接续，再重新选取。");
  return {...b,edgeRange:range?checkedEdgeRange(range,edgeText(b)):undefined};
}
export function selectedText(text:string,span?:[number,number]){
  return span?text.slice(...span).trim():"";
}
function parts(b:Batch,item:Problem,toAnswer:boolean){
  if(!b.edgeRange)return toAnswer?{question:"",answer:append(item.question,item.answer)}:item;
  if(toAnswer)throw Error("请先清空选段，再接入整段。");
  const text=edgeText(b),range=checkedEdgeRange(b.edgeRange,text);
  return {question:selectedText(text,range.question),answer:selectedText(text,range.answer)};
}
// The fragment itself stays in the batch. Only remove a matching suffix on undo.
export function resolveEdge(draft:BankDraft,batch:number,action:Action){
  const edge=sourceMap(draft.pending).edges.find(e=>e.batch===batch);
  if(!edge)throw Error("这段原文已处理，请重新查看。");
  const {item,joined,previous}=edge;
  const pending=draft.pending.slice(),questions=draft.bank.questions.slice();
  const b={...pending[batch]},links=b.links??[];
  pending[batch]=b;
  let index=questions.findIndex(q=>q.id===(joined??previous));
  const q=questions[index];
  if(action==="undo"){
    if(!joined||!q||(b.edge!=="question"&&b.edge!=="answer"))throw Error("请先检查接续记录。");
    if(pending.slice(batch+1).some(next=>(next.edge==="question"||next.edge==="answer")&&next.links?.some(l=>l.row===0&&l.id===joined)))
      throw Error("请从最后一页开始撤回。");
    const refs=references(q),last=refs.at(-1);
    if(item.source){
      if(last?.id!==item.source.id||last.page!==item.source.page)throw Error("请从最后一页开始撤回。");
      refs.pop();
    }
    const part=parts(b,item,b.edge==="answer");
    questions[index]={...q,question:remove(q.question,part.question),answer:remove(q.answer,part.answer),
      source:refs[0],extraRefs:refs.length>1?refs.slice(1):undefined};
    b.edge="open";b.links=links.filter(l=>l.row!==0);
  }else if(joined)throw Error("请先撤回接续。");
  else if(action==="skip"||action==="open"){
    b.edge=action;b.edgeRange=undefined;index=-1;
  }else if(action==="own"){
    if(b.edgeRange)throw Error("请先清空选段，再独立成题。");
    const after=new Set(links.filter(l=>l.row>0).map(l=>l.id));
    const next=questions.findIndex(p=>after.has(p.id));
    index=next>=0?next:q?index+1:questions.length;
    questions.splice(index,0,item);
    b.edge="open";b.links=[...links,{id:item.id,row:0}];
  }else{
    if(!canJoin(item,q))throw Error("请先核对同卷的上一批末题和资料页码。");
    const refs=references(q);
    if(item.source)refs.push(item.source);
    const part=parts(b,item,action==="answer");
    questions[index]={...q,question:append(q.question,part.question),answer:append(q.answer,part.answer),
      source:refs[0],extraRefs:refs.length>1?refs.slice(1):undefined};
    b.edge=action;b.links=[...links,{id:q.id,row:0}];
  }
  const next={bank:{...draft.bank,questions},pending};
  savedDraft({...draft,...next});
  return {next,index};
}
