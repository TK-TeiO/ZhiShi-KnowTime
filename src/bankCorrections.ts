import {revisionOf} from "./noteLayout.ts";
import type {Bank,Problem} from "./questionBank";

export const fields={answer:"答案与解析",question:"题干和选项",hint:"提示",topic:"考点",picture:"题图"};
export type Field=keyof typeof fields;
export const maxText={answer:6000,question:6000,hint:1000,topic:60,picture:0};
export type Target={bankId:string;edition:number;q:Problem};
export type Correction={
  bankId:string;edition:number;questionId:string;basis:string;field:Field;
  volume:string;number:string;reason:string;suggestion:string;
};
export const fileLimit=48*1024;
export const volumeIdentity=(parent:string,name:string)=>"volume-"+revisionOf(JSON.stringify([parent,name]));
function basis(q:Problem,field:Field){
  return revisionOf(JSON.stringify([q.question,q.answer,q.picture,field==="hint"||field==="topic"?q[field]:"",...q.extras??[]]));
}
function check(ok:unknown,message="纠错单格式有误，请重新导出。"):asserts ok{
  if(!ok)throw Error(message);
}
function text(v:unknown,max:number){
  check(typeof v==="string"&&v.length<=max&&!/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(v));
  return v.trim();
}
function id(v:unknown){
  check(typeof v==="string"&&/^[a-zA-Z0-9_-]{1,64}$/.test(v));
  return v;
}
// Reconstruct every field, both for sharing and when reading a local draft.
function project(value:unknown):Correction{
  check(value&&typeof value==="object"&&!Array.isArray(value));
  const v=value as Record<string,unknown>,field=v.field;
  check(typeof field==="string"&&Object.hasOwn(fields,field));
  check(typeof v.edition==="number"&&Number.isInteger(v.edition)&&v.edition>=1&&v.edition<1000000);
  const reason=text(v.reason,800),suggestion=text(v.suggestion,maxText[field as Field]);
  check(reason||suggestion,"请说明问题或填写建议修改的内容。");
  return {bankId:id(v.bankId),questionId:id(v.questionId),edition:v.edition,basis:id(v.basis),
    field:field as Field,number:text(v.number,60),volume:text(v.volume,60),reason,suggestion};
}
export function makeCorrection({bankId,edition,q}:Target,field:Field,reason:string,suggestion:string){
  check(!suggestion.trim()||suggestion.trim()!==q[field]?.trim(),"建议内容与当前内容相同，请修改或只填问题说明。");
  return project({bankId,edition,questionId:q.id,field,basis:basis(q,field),
    volume:q.volume??"",number:q.number,reason,suggestion});
}
export function correctionFile(item:Correction){
  return JSON.stringify({format:"zhishi-correction",version:1,item:project(item)});
}
export function parseCorrection(raw:string){
  check(new TextEncoder().encode(raw).length<=fileLimit,"纠错单超过 48 KiB。");
  let v;
  try{v=JSON.parse(raw.replace(/^\uFEFF/,""))}catch{throw Error("无法读取文件，请使用 .zqc 纠错单。")}
  check(v?.format==="zhishi-correction"&&v.version===1,"仅支持知时 .zqc 纠错单。");
  return project(v.item);
}
export function savedCorrections(raw:unknown,bank:Bank){
  if(raw===undefined)return;
  check(Array.isArray(raw)&&raw.length<=100,"草稿最多保留 100 条待处理纠错。");
  const list=raw.map(project);
  check(list.every(c=>belongs(bank,c)),"整理草稿中有不属于这套题库的纠错单。");
  return list;
}
function belongs(bank:Bank,c:Correction){
  return bank.id===c.bankId||volumeIdentity(bank.id,c.volume)===c.bankId;
}
export function inspect(bank:Bank,c:Correction){
  check(belongs(bank,c),"纠错单属于另一套题库。请在原题库中导入。");
  const at=bank.questions.findIndex(q=>q.id===c.questionId),q=bank.questions[at];
  const state=!q?"已找不到原题":c.suggestion&&c.suggestion===q[c.field]?.trim()?"已有相同内容":
    basis(q,c.field)!==c.basis?"题目已改变":!c.suggestion?"仅反馈问题":"可采纳";
  return {at,q,state};
}
export function addCorrections(bank:Bank,prior:Correction[],items:Correction[]){
  const seen=new Set(prior.map(correctionFile)),list=prior.slice();
  let duplicate=0;
  for(const c of items){
    const {state}=inspect(bank,c);
    const key=correctionFile(c);
    if(seen.has(key)||state==="已有相同内容"){duplicate++;continue}
    seen.add(key);list.push(c);
  }
  check(list.length<=100,"草稿最多保留 100 条待处理纠错，请先处理已有建议。");
  return {list,duplicate};
}
export function adopt(bank:Bank,c:Correction):Bank{
  const {at,state}=inspect(bank,c);
  check(state==="可采纳"&&c.field!=="picture","不能直接应用这条建议，请手动核对。");
  return {...bank,questions:bank.questions.map((q,i)=>i===at?{...q,[c.field]:c.suggestion}:q)};
}
