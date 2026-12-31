import {readBookRef,type BookRef} from "./bookRef.ts";
import {revisionOf} from "./noteLayout.ts";
import {savedCorrections,type Correction} from "./bankCorrections.ts";
import type {Entry} from "./model";
import type {QuestionRow,QuestionSetup} from "./bookPractice";

export type Problem={
  id:string;number:string;topic:string;question:string;answer:string;hint:string;
  picture?:string;source?:BookRef;ai?:true;volume?:string;
};
export type Bank={
  id:string;title:string;year:string;author:string;edition:number;questions:Problem[];
  revisionNote?:string;
  // Local undo only. Never include this snapshot in a draft or published file.
  previous?:Bank;
};
export type Batch={raw:string;ref?:BookRef;done?:true;volume?:string};
export type BankDraft={bank:Bank;pending:Batch[];answers:string;input?:string;origin?:string;volume?:string;corrections?:Correction[]};
export type BankChanges={questionBanks?:Bank[];bankDraft?:BankDraft};
export const limit=16*1024*1024;
export const blankProblem=():Problem=>({id:crypto.randomUUID(),number:"",topic:"",question:"",answer:"",hint:""});
export const blankBank=():Bank=>({id:crypto.randomUUID(),title:"",year:"",author:"",edition:1,questions:[]});
function ensure(ok:unknown,reason="题库内容不完整或格式不支持。"):asserts ok{
  if(!ok)throw Error(reason);
}
function object(value:unknown){
  ensure(value&&typeof value==="object"&&!Array.isArray(value));
  return value as Record<string,unknown>;
}
function field(v:unknown,max:number){
  ensure(typeof v==="string"&&v.length<=max&&!/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(v),"字段缺失或内容过长，请检查原始资料。");
  return v;
}
function id(v:unknown){
  const value=field(v,64);
  ensure(/^[a-zA-Z0-9_-]{1,64}$/.test(value));return value;
}
function image(v:unknown,index:number){
  try{return checkedImage(v)}catch{throw Error("第 "+(index+1)+" 题的题图无效，请重新添加 PNG 图片。")}
}
function checkedImage(v:unknown){
  const data=field(v,2_800_000);
  ensure(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data),"仅支持内嵌的 PNG 题图。");
  const header=atob(data.slice(22,54));
  const size=new DataView(Uint8Array.from(header,c=>c.charCodeAt(0)).buffer);
  const w=size.getUint32(16),h=size.getUint32(20);
  ensure(w&&h&&w<=3200&&h<=3200,"题图尺寸无效或过大。");
  return data;
}
function source(raw:unknown){
  if(raw===undefined)return;
  const ref=readBookRef(raw);
  ensure(ref);
  return {id:ref.id,page:ref.page,term:ref.term,y:ref.y,label:ref.label};
}
function projectBank(input:unknown,local:boolean,draft=false):Bank{
  const raw=object(input),edition=raw.edition;
  const title=field(raw.title,100),author=field(raw.author,60),year=field(raw.year,4);
  ensure(draft||title.trim(),"请先填写题库名称。");
  ensure(draft||!year||/^\d{4}$/.test(year),"年份应为四位数字，也可以留空。");
  ensure(typeof edition==="number"&&Number.isSafeInteger(edition)&&edition>=1&&edition<1000000);
  ensure(Array.isArray(raw.questions)&&(draft||raw.questions.length)&&raw.questions.length<=1000,"每份题库支持 1–1000 道题。");
  const questions=raw.questions.map((v,i):Problem=>{
    const q=object(v),question=field(q.question,6000);
    ensure(draft||question.trim()||q.picture,"第 "+(i+1)+" 题缺少题干或图片。");
    return {id:id(q.id),number:field(q.number,60),topic:field(q.topic,60),question,
      answer:field(q.answer,6000),hint:field(q.hint,1000),
      volume:q.volume===undefined?undefined:(draft?field(q.volume,60):field(q.volume,60).trim()||undefined),
      picture:q.picture===undefined?undefined:image(q.picture,i),ai:q.ai===true?true:undefined,
      source:local?source(q.source):undefined};
  });
  ensure(new Set(questions.map(q=>q.id)).size===questions.length,"题库内出现重复编号。");
  const revisionNote=raw.revisionNote===undefined?undefined:field(raw.revisionNote,400).trim()||undefined;
  const bank={id:id(raw.id),title,author,year,edition,questions,revisionNote};
  ensure(new TextEncoder().encode(JSON.stringify(bank)).length<=limit-128,"单份题库不能超过 16 MiB，请拆分题库。");
  return bank;
}
export function savedBank(v:unknown):Bank{
  const bank=projectBank(v,true),snapshot=object(v).previous;
  if(snapshot!==undefined){
    const previous=projectBank(snapshot,true);
    ensure(previous.id===bank.id,"上一版与当前题库不匹配。");
    bank.previous=previous;
  }
  return bank;
}
export function savedDraft(value:unknown):BankDraft{
  const v=object(value);
  ensure(Array.isArray(v.pending)&&v.pending.length<=1000);
  const bank=projectBank(v.bank,true,true);
  return {bank,answers:field(v.answers,60000),
    corrections:savedCorrections(v.corrections,bank),
    volume:v.volume===undefined?undefined:field(v.volume,60),
    input:v.input===undefined?undefined:field(v.input,120000),
    origin:v.origin===undefined?undefined:field(v.origin,128),
    pending:v.pending.map(item=>{
      const b=object(item);
      return {raw:field(b.raw,120000),ref:source(b.ref),done:b.done===true?true:undefined,
        volume:b.volume===undefined?undefined:field(b.volume,60)};
    })};
}
export function bankFile(bank:Bank){
  // Always reconstruct the public payload, even when exporting an imported file.
  return JSON.stringify({format:"zhishi-questions",version:1,bank:projectBank(bank,false)});
}
export function parseBank(raw:string){
  ensure(new TextEncoder().encode(raw).length<=limit,"题库文件不能超过 16 MiB。");
  let v;
  try{v=object(JSON.parse(raw.replace(/^\uFEFF/,"")))}catch{throw Error("不能读取文件，请使用知时题库文件。")}
  ensure(v.format==="zhishi-questions"&&v.version===1,"无法识别题库版本。");
  return projectBank(v.bank,false);
}
// A new question or answer revision must never inherit the previous score.
const revisions=new WeakMap<Problem,{question:string;answer:string;picture?:string;value:string}>();
export function problemKey(bank:Bank,q:Problem){
  let prior=revisions.get(q);
  if(!prior||prior.question!==q.question||prior.answer!==q.answer||prior.picture!==q.picture){
    prior={question:q.question,answer:q.answer,picture:q.picture,value:revisionOf(JSON.stringify([q.question,q.answer,q.picture]))};
    revisions.set(q,prior);
  }
  return "bank:"+bank.id+":"+q.id+":"+prior.value;
}
export function bankRows(banks?:Bank[]):QuestionRow[]{
  return (banks??[]).flatMap(bank=>bank.questions.map((q,i)=>{
    const refs=q.source?[q.source]:[],photo=q.picture?"figure":"";
    const label=q.volume&&!bank.title.endsWith(" · "+q.volume)?bank.title+" · "+q.volume:bank.title;
    const title=label+" · "+(q.number||"第 "+(i+1)+" 题");
    const note:Entry={id:problemKey(bank,q),kind:"题库练习",day:"",text:q.question,
      document:{title,section:bank.title,version:1,pages:[],assets:q.picture?{figure:q.picture}:undefined}};
    const initial:QuestionSetup={number:q.number,topic:q.topic,year:bank.year,question:q.question,
      answer:q.answer,hint:q.hint,photo,visible:100};
    return {note,refs,tags:q.topic?[q.topic]:[],initial,fromBank:label,ai:q.ai,
      correctionTarget:{bankId:bank.id,edition:bank.edition,q}};
  }));
}
export function install(banks:Bank[],bank:Bank){
  const next=projectBank(bank,true);
  const prior=banks.find(b=>b.id===bank.id);
  if(prior)next.previous={...prior,previous:undefined};
  return [next,...banks.filter(b=>b.id!==next.id)];
}
export function changes(old:Bank,next:Bank){
  const before=new Map(old.questions.map(q=>[q.id,q]));
  let added=0,edited=0;
  for(const q of next.questions){
    const prev=before.get(q.id);
    if(!prev)added++;
    else if(problemKey(old,prev)!==problemKey(next,q)||q.topic!==prev.topic||q.hint!==prev.hint||q.number!==prev.number||q.volume!==prev.volume||q.ai!==prev.ai)edited++;
    before.delete(q.id);
  }
  return {added,edited,removed:before.size};
}
