import {readBookRef,type BookRef} from "./bookRef.ts";
import {revisionOf} from "./noteLayout.ts";
import {savedCorrections,type Correction} from "./bankCorrections.ts";
import type {Entry} from "./model";
import type {QuestionRow,QuestionSetup} from "./bookPractice";

export type Problem={
  id:string;number:string;topic:string;question:string;answer:string;hint:string;
  picture?:string;extras?:string[];source?:BookRef;extraRefs?:BookRef[];ai?:true;volume?:string;points?:number;
};
export type Bank={
  id:string;title:string;year:string;author:string;edition:number;questions:Problem[];
  revisionNote?:string;
  // Local undo only. Never include this snapshot in a draft or published file.
  previous?:Bank;
};
// Row -1 refers to the whole batch when no single source question can be identified.
export type BatchLink={id:string;row:number;
  list?:{itemId?:string;topic?:string;ai?:true;addedQuestion?:true;addedAnswer?:true}};
// Offsets into the original, newline-normalized lead. Never copy a second version of the text.
export type EdgeRange={question?:[number,number];answer?:[number,number]};
// New imports only. Row zero is a separate unnumbered fragment when edge is set.
export type Batch={raw:string;ref?:BookRef;done?:true;failed?:true;volume?:string;links?:BatchLink[];ai?:true;
  edge?:"open"|"skip"|"question"|"answer";edgeRange?:EdgeRange};
export type BankDraft={bank:Bank;pending:Batch[];answers:string;input?:string;origin?:string;volume?:string;corrections?:Correction[];reviewed?:string[]};
// No question text, answers, images or previous editions in the startup index.
export type BankIndex=Pick<Bank,"id"|"title"|"author"|"year"|"edition">&{
  indexed:true; pending?:boolean; answers:number; volumes:number;
  questions:{key:string;id:string;number:string;topic:string;volume?:string;refs:BookRef[]}[];
};
export type BankEntry=Bank|BankIndex;
export function summarizeBank(b:Bank):BankIndex{
  const {id,title,author,year,edition}=b;
  return {id,title,author,year,edition,indexed:true,answers:b.questions.filter(q=>q.answer.trim()).length,
    volumes:new Set(b.questions.map(q=>q.volume??"")).size,
    questions:b.questions.map(q=>({id:q.id,key:problemKey(b,q),number:q.number,topic:q.topic,volume:q.volume,refs:references(q)}))};
}
export function catalogEntry(id:string,c?:BankIndex):BankIndex{
  if(c?.indexed===true&&c.id===id&&typeof c.title==="string"&&typeof c.author==="string"&&typeof c.year==="string"&&
    Array.isArray(c.questions)&&c.questions.length>0&&c.questions.every(q=>q&&typeof q.key==="string"&&q.key.startsWith("bank:"+id+":"+q.id+":")&&
      typeof q.topic==="string"&&typeof q.number==="string"&&Array.isArray(q.refs)))return c;
  return {id,indexed:true,pending:true,title:id,author:"",year:"",edition:0,questions:[],answers:0,volumes:0};
}
export type BankChanges={questionBanks?:BankEntry[];bankDraft?:BankDraft;parkedBanks?:BankDraft[]};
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
  return {id:ref.id,page:ref.page,term:ref.term,y:ref.y,label:ref.label,area:ref.area};
}
export function figures(q:Problem){return q.picture?[q.picture,...q.extras??[]]:[]}
export function withFigures(q:Problem,pictures:string[]):Problem{
  return {...q,picture:pictures[0],extras:pictures.length>1?pictures.slice(1):undefined};
}
export function references(q:Problem){return q.source?[q.source,...q.extraRefs??[]]:[]}
export function questionSetup(bank:Bank,q:Problem):QuestionSetup{
  return {number:q.number,topic:q.topic,year:bank.year,question:q.question,
    answer:q.answer,hint:q.hint,photo:q.picture?"figure":"",visible:100,
    more:q.extras?.map((_,i)=>({photo:"figure"+(i+2),visible:100}))};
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
    const extra=q.extras,refs=local?q.extraRefs:undefined,points=q.points;
    ensure(extra===undefined||q.picture&&Array.isArray(extra)&&extra.length>0&&extra.length<10,"每题最多 10 张题图。");
    ensure(refs===undefined||q.source&&Array.isArray(refs)&&refs.length<10,"每题最多 10 处来源。");
    ensure(points===undefined||typeof points==="number"&&Number.isInteger(points*2)&&points>=0.5&&points<=1000,"第 "+(i+1)+" 题分值应为 0.5–1000，按半分递增。");
    return {id:id(q.id),number:field(q.number,60),topic:field(q.topic,60),question,
      points,extras:extra?.map((v:unknown)=>image(v,i)),extraRefs:refs?.map((v:unknown)=>source(v)!),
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
function listItem(value:unknown,ids:Set<string>):BatchLink["list"]{
  if(!value||typeof value!=="object"||Array.isArray(value))return;
  const v=object(value),itemId=v.itemId===undefined?undefined:id(v.itemId);
  if(itemId&&ids.has(itemId))return;
  return {itemId,topic:v.topic===undefined?undefined:field(v.topic,60),
    ai:v.ai===true?true:undefined,addedQuestion:v.addedQuestion===true?true:undefined,
    addedAnswer:v.addedAnswer===true?true:undefined};
}
export function checkedEdgeRange(value:unknown,text:string):EdgeRange{
  const v=object(value);
  const splitsCharacter=(n:number)=>/[\uD800-\uDBFF]/.test(text.charAt(n-1))&&/[\uDC00-\uDFFF]/.test(text.charAt(n));
  function read(span:unknown):[number,number]|undefined{
    if(span===undefined)return;
    ensure(Array.isArray(span)&&span.length===2&&span.every(Number.isInteger));
    const [start,end]=span;
    ensure(start>=0&&end>start&&end<=text.length&&!splitsCharacter(start)&&!splitsCharacter(end)
      &&text.slice(start,end).trim(),"请在页首原文中选取有效文字。");
    return [start,end];
  }
  const question=read(v.question),answer=read(v.answer);
  ensure(question||answer,"请先选择要接入题干或答案的文字。");
  ensure(!question||!answer||question[1]<=answer[0]||answer[1]<=question[0],"题干和答案不能选中同一段文字，请重新选择。");
  return {question,answer};
}
export function savedDraft(value:unknown):BankDraft{
  const v=object(value);
  ensure(Array.isArray(v.pending)&&v.pending.length<=1000);
  const bank=projectBank(v.bank,true,true);
  const ids=new Set(bank.questions.map(q=>q.id));
  const reviewed=Array.isArray(v.reviewed)?v.reviewed.filter((x):x is string=>typeof x==="string"&&ids.has(x)):undefined;
  return {bank,answers:field(v.answers,60000),
    reviewed:reviewed?.length?[...new Set(reviewed)]:undefined,
    corrections:savedCorrections(v.corrections,bank),
    volume:v.volume===undefined?undefined:field(v.volume,60),
    input:v.input===undefined?undefined:field(v.input,120000),
    origin:v.origin===undefined?undefined:field(v.origin,128),
    pending:v.pending.map((item):Batch=>{
      const b=object(item),raw=field(b.raw,120000);
      const links=b.done===true&&Array.isArray(b.links)?b.links.filter(l=>l&&ids.has(l.id)&&Number.isInteger(l.row)&&l.row>=-1&&l.row<1000)
        .map((l):BatchLink=>({id:l.id,row:l.row,list:l.row>0?listItem(l.list,ids):undefined})):undefined;
      return {raw,ref:source(b.ref),done:b.done===true?true:undefined,failed:b.done!==true&&b.failed===true?true:undefined,
        links,ai:b.ai===true?true:undefined,
        edgeRange:b.done===true&&(b.edge==="open"||b.edge==="question")&&b.edgeRange!==undefined
          ?checkedEdgeRange(b.edgeRange,raw.replace(/\r\n?/g,"\n").trim()):undefined,
        edge:b.edge==="open"||b.edge==="skip"||b.edge==="question"||b.edge==="answer"?b.edge:undefined,
        volume:b.volume===undefined?undefined:field(b.volume,60)};
    })};
}
export function bankFile(bank:Bank){
  // Always reconstruct the public payload, even when exporting an imported file.
  const clean=projectBank(bank,false);
  const version=clean.questions.some(q=>q.extras||q.points!==undefined)?2:1;
  return JSON.stringify({format:"zhishi-questions",version,bank:clean});
}
export function parseBank(raw:string){
  ensure(new TextEncoder().encode(raw).length<=limit,"题库文件不能超过 16 MiB。");
  let v;
  try{v=object(JSON.parse(raw.replace(/^\uFEFF/,"")))}catch{throw Error("不能读取文件，请使用知时题库文件。")}
  ensure(v.format==="zhishi-questions"&&(v.version===1||v.version===2),"无法识别题库版本。");
  return projectBank(v.bank,false);
}
// A new question or answer revision must never inherit the previous score.
const revisions=new WeakMap<Problem,{question:string;answer:string;picture?:string;extras?:string[];value:string}>();
// SQLite invalidates the index on any write to a bank. Use previously
// computed content keys only for the matching, unmodified document.
export function openIndexed(index:BankIndex,b:Bank){
  if(!b||b.id!==index.id||b.edition!==index.edition||!Array.isArray(b.questions)||b.questions.length!==index.questions.length)
    throw Error("题库内容已变更，请重新打开。");
  b.questions.forEach((q,i)=>{
    const item=index.questions[i];
    if(item.id!==q.id)throw Error("题库顺序已变化，请重新打开。");
    revisions.set(q,{question:q.question,answer:q.answer,picture:q.picture,extras:q.extras,
      value:item.key.slice(("bank:"+b.id+":"+q.id+":").length)});
  });
  return b;
}
export function problemKey(bank:Bank,q:Problem){
  let prior=revisions.get(q);
  if(!prior||prior.question!==q.question||prior.answer!==q.answer||prior.picture!==q.picture||prior.extras!==q.extras){
    prior={question:q.question,answer:q.answer,picture:q.picture,extras:q.extras,value:revisionOf(JSON.stringify([q.question,q.answer,q.picture,...q.extras??[]]))};
    revisions.set(q,prior);
  }
  return "bank:"+bank.id+":"+q.id+":"+prior.value;
}
export function bankRows(banks?:BankEntry[]):QuestionRow[]{
  return (banks??[]).flatMap<QuestionRow>(bank=>{
    if("indexed" in bank)return bank.questions.map((q,i)=>{
      const label=q.volume&&!bank.title.endsWith(" · "+q.volume)?bank.title+" · "+q.volume:bank.title;
      const title=label+" · "+(q.number||"第 "+(i+1)+" 题");
      const note:Entry={id:q.key,kind:"题库练习",day:"",text:"",document:{title,section:bank.title,version:1,pages:[]}};
      return {note,refs:q.refs,tags:q.topic?[q.topic]:[],fromBank:label,bankIndexId:bank.id,
        initial:{number:q.number,year:bank.year,topic:q.topic,question:"",answer:"",hint:"",photo:"",visible:100}};
    });
    return bank.questions.map((q,i)=>{
    const refs=references(q),initial=questionSetup(bank,q);
    const assets=q.picture?Object.fromEntries(figures(q).map((src,i)=>[i?"figure"+(i+1):"figure",src])):undefined;
    const label=q.volume&&!bank.title.endsWith(" · "+q.volume)?bank.title+" · "+q.volume:bank.title;
    const title=label+" · "+(q.number||"第 "+(i+1)+" 题");
    const note:Entry={id:problemKey(bank,q),kind:"题库练习",day:"",text:q.question,
      document:{title,section:bank.title,version:1,pages:[],assets}};
    return {note,refs,tags:q.topic?[q.topic]:[],initial,fromBank:label,ai:q.ai,
      correctionTarget:{bankId:bank.id,edition:bank.edition,q}};
    });
  });
}
export function install<T extends BankEntry>(banks:T[],bank:Bank,loaded?:Bank){
  const next=projectBank(bank,true);
  const prior=loaded??banks.find(b=>b.id===bank.id);
  if(prior&&("indexed" in prior||prior.id!==bank.id))throw Error("请先打开原题库。");
  if(prior)next.previous={...prior,previous:undefined};
  return [next,...banks.filter(b=>b.id!==next.id)];
}
export function changes(old:Bank,next:Bank){
  const before=new Map(old.questions.map(q=>[q.id,q]));
  let added=0,edited=0;
  for(const q of next.questions){
    const prev=before.get(q.id);
    if(!prev)added++;
    else if(problemKey(old,prev)!==problemKey(next,q)||q.topic!==prev.topic||q.hint!==prev.hint||q.number!==prev.number||q.volume!==prev.volume||q.ai!==prev.ai||q.points!==prev.points)edited++;
    before.delete(q.id);
  }
  return {added,edited,removed:before.size};
}
