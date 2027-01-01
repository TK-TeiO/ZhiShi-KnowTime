import type { Data, Entry, Item } from "./model";
import {readBookRef,validArea} from "./bookRef.ts";
import {ratings,maxImages,maxCovers} from "./bookPractice.ts";
import {savedBank,savedDraft} from "./questionBank.ts";
import {colors,markers,inkSize,maxSheets,maxPoints,maxStrokes,type Point} from "./ink.ts";
import { checkedProgress, image } from "./noteFormat.ts";
import { readBoard } from "./noteBoard.ts";
import { readExcerpt } from "./excerpts.ts";
import { assetId } from "./richBlocks.ts";
import { validLinks } from "./noteLinks.ts";

export const maxBackupBytes = 128 * 1024 * 1024;
const format = "zhishi-library";
const invalid = "学习备份内容不完整或格式错误。";
function check(ok: unknown, reason = invalid): asserts ok {
  if (!ok) throw Error(reason);
}

// Rebuild every object, including nested values. Unknown application settings
// never reach the download, the preview or the native restore command.
type Reader<T> = (value: unknown) => T;
function record(v: unknown): Record<string, unknown> {
  check(v && typeof v === "object" && !Array.isArray(v));
  return v as Record<string, unknown>;
}
function fields<T extends Record<string, Reader<unknown>>>(schema:T) {
  return (value:unknown) => {
    const input = record(value);
    return Object.fromEntries(Object.entries(schema).map(([key, read]) =>
      [key, read(input[key])])) as {[K in keyof T]: ReturnType<T[K]>};
  };
}
const optional = <T>(read: Reader<T>) => (v: unknown) => v === undefined ? undefined : read(v);
const list = <T>(read: Reader<T>) => (v: unknown) => {
  check(Array.isArray(v));
  return v.map(read);
};
const dictionary = <T>(read: Reader<T>) => (v: unknown) =>
  Object.fromEntries(Object.entries(record(v)).map(([key, value]) => [key, read(value)]));
const str = (v:unknown) => { check(typeof v === "string"); return v; };
const id = (v:unknown) => { const s=str(v); check(s.length && s.length<=512 && !/[\x00-\x1f]/.test(s)); return s; };
const bool = (v:unknown) => { check(typeof v === "boolean"); return v; };
const num = (v:unknown) => { check(typeof v === "number" && Number.isFinite(v)); return v; };
const integer = (v:unknown) => { const n=num(v); check(Number.isSafeInteger(n)); return n; };
const count = (v:unknown) => { const n=integer(v); check(n>=0); return n; };
const day = (v:unknown) => {
  const s=str(v);
  check(/^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s));
  return s;
};
const oneOf = <const T extends readonly string[]>(...choices:T) => (v:unknown):T[number] => {
  const s=str(v); check(choices.includes(s)); return s;
};
const strings = list(str), text = optional(str), flag = optional(bool);
const xy = fields({x:num,y:num});
const section = fields({
  moved:optional(dictionary(xy)), otherMoved:optional(dictionary(xy)), down:flag,
  ai:optional(list(fields({a:str,b:str,label:str,reason:str}))),
  expanded:optional(strings), hidden:optional(strings),
  added:optional(list((v):[string,string]=>{const a=strings(v); check(a.length===2); return [a[0],a[1]];})),
});
const layout = optional(fields({revision:str,widths:list(num),items:list(fields({id,lane:count,length:count}))}));
const page = fields({question:str,answer:str,originId:text,missing:flag,tags:optional(strings),
  picture:image,layout,excerpt:optional(readExcerpt)});
const documentFields = fields({
  bookRef:optional(v=>{const ref=readBookRef(v);check(ref);return ref;}),
  bookRefs:optional(list(v=>{const ref=readBookRef(v);check(ref);return ref;})),
  version:(v):1=>{check(v===1);return 1;},title:str,section:str,layout,
  board:optional(v=>readBoard(v,image)),localOnly:optional((v):true=>{check(v===true);return true;}),
  tags:optional(strings),points:optional(strings),originIds:optional(strings),summaryOmitted:optional(count),
  assets:optional(v=>{
    const result=dictionary(s=>{const data=image(s);check(data);return data;})(v);
    check(Object.keys(result).every(assetId));return result;
  }),
  links:optional(list(fields({from:integer,noteId:id,page:integer,anchor:text,fromAnchor:text}))),
  pages:list(v=>{
    const p=page(v);
    check(!(p.picture && p.missing));
    return {...p,demoProgress:checkedProgress(p.answer,record(v).demoProgress)};
  }),
});
const entry = fields({id,day,kind:str,text:str,question:text,
  source:optional(fields({threadId:id,messageIndex:count,at:optional(count)}))});
function note(value:unknown):Entry {
  const n=entry(value), doc=record(value).document;
  if (doc===undefined) return n; // legacy plain-text notes
  const d=documentFields(doc);
  check(n.kind==="知识笔记" && d.pages.length<=2048 && validLinks(d).length===(d.links?.length??0));
  return {...n,document:{...d,demoProgress:checkedProgress(n.text,record(doc).demoProgress)}};
}

const locator=fields({noteId:id,page:integer,block:str,version:str});
const span={start:count,length:count};
const citation=fields({ref:locator,...span});
const card=fields({
  id,kind:oneOf("知识点","错题","变式"),question:str,answer:str,why:str,source:citation,
  origin:oneOf("手工","AI","原文自述","AI 推测","AI 改编","错题记录"),
  evidence:optional(citation),initial:str,edited:flag,due:day,step:count,attempts:count,
  last:optional(day),grade:optional(oneOf("忘了","模糊","会了")),
});
const growth=fields({
  stageKind:optional(oneOf("普通阶段","重大阶段","最终阶段")),completedStages:optional(list(fields({goal:str,day}))),
  bookId:id,lookId:text,goal:text,pin:text,worn:optional(fields({cap:text,badge:text})),fabric:text,onCap:flag,
  awards:list(fields({kind:oneOf("练习册","常来坐坐","章节书签","专题小教员","学士帽"),
    key:str,day,lookId:str,basis:str,evidence:optional(strings),rule:(v)=>{check(v===1);return 1;}})),
  lessons:list(fields({id,cardId:str,revision:str,task:str,day,lookId:str,
    source:oneOf("自己核对","AI 陪练","本机演算"),outcome:oneOf("待练习","借助提示","已讲清","独立变式"),
    summary:str,variant:text,variantKey:text,passage:optional(locator),retry:flag})),
});
const message=fields({
  bookRefs:optional(list(v=>{const ref=readBookRef(v);check(ref);return ref;})),
  role:str,text:str,at:optional(count),imageAttached:flag,originId:text,viaNotes:flag,
  action:optional(oneOf("plan","note")),noteOmitted:optional(count),
  knowledge:optional(fields({tags:strings,points:strings,source:oneOf("ai","local","manual")})),
  evidence:optional(fields({strict:bool,refs:list(locator),excerpts:optional(list(v=>v===null?null:fields(span)(v)))})),
});
function inkPages(v:unknown){
  const pages=list(list(fields({color:oneOf(...colors,...markers),marker:bool,points: (raw:unknown)=>{
    const points=list((point):Point=>{
      check(Array.isArray(point)&&point.length===2);
      const x=num(point[0]),y=num(point[1]);check(x>=0&&x<=1000&&y>=0&&y<=1000);
      return [x,y];
    })(raw);
    check(points.length>0);return points;
  }})))(v);
  const {strokes,points}=inkSize(pages);
  check(pages.length<=maxSheets&&strokes<=maxStrokes&&points<=maxPoints);
  return pages;
}
const trialFields={work:str,cause:str,helped:bool,checked:bool,ink:optional(inkPages),
  sheet:optional(v=>{const n=count(v);check(n<maxSheets);return n})};
const questionImage={photo:str,visible:(v:unknown)=>{const n=count(v);check(n>=1&&n<=100);return n},
  covers:optional(v=>{
    const areas=list(fields({x:num,y:num,w:num,h:num}))(v);
    check(areas.length<=maxCovers&&areas.every(validArea));return areas;
  })};
const bookPractice=fields({
  earlier:optional(list(fields({day,version:str,rating:oneOf(...ratings)}))),
  bookId:id,noteId:id,total:count,step:count,due:optional(day),reviewSlots:optional(list(id)),
  setup:optional(fields({year:str,number:str,topic:str,question:str,hint:str,answer:str,...questionImage,
    more:optional(v=>{const images=list(fields(questionImage))(v);check(images.length<maxImages);return images})})),
  draft:optional(fields(trialFields)),
  attempts:list(fields({...trialFields,day,rating:oneOf(...ratings),version:str,score:optional(num),maxScore:optional(num)})),
});
const rows=fields({
  bankPapers:optional(list(fields({id,bookId:id,bankId:id,started:count,minutes:count,submitted:optional(count),cursor:count,
    answers:list(fields({key:id,work:str,ink:trialFields.ink,sheet:trialFields.sheet,score:optional(num),marked:bool,rating:optional(oneOf(...ratings)),cause:str}))}))),
  bankReports:optional(list(fields({id,bookId:id,bankId:id,title:str,day,minutes:count,seconds:count,total:count,
    independent:count,retry:count,helped:count,blank:count,written:count,score:optional(num),maxScore:optional(num),scored:optional(count)}))),
  questionBanks:optional(list(savedBank)),bankDraft:optional(savedDraft),parkedBanks:optional(list(savedDraft)),
  bookPractice:optional(list(bookPractice)),
  items:list(fields({id,name:str,parent:str,target:num,due:str,done:bool,sharedPlanTitle:text})),book:id,task:id,
  activityTime:optional(list(fields({bookId:id,kind:oneOf("reading","practice","exam"),start:count,end:count}))),
  logs:list(fields({id,task:id,title:str,start:count,end:count,bookId:text,sessionId:text})),
  schedule:optional(list(fields({id,task:id,day,start:count,end:count,weekly:flag,
    until:optional(day),skips:optional(list(day)),parentId:text,origin:optional(day)}))),
  weekTemplates:optional(list(fields({id,name:str,entries:list(fields({task:id,offset:count,start:count,end:count}))}))),
  notes:list(note),sectionMaps:optional(dictionary(section)),
  noteShelf:optional(fields({stars:strings,recent:strings,pinnedTags:optional(strings)})),
  filingRules:optional(list(fields({tags:strings,section:str}))),
  reviewCards:optional(list(card)),reviewScans:optional(list(fields({id,version:str}))),growth:optional(list(growth)),
  chat:fields({selected:str,folders:list(fields({id,name:str})),
    threads:list(fields({id,title:str,messages:list(message),updated:count,folder:text,pinned:flag,
      archived:flag,bookmarks:optional(list(count))}))}),
});
function unique(entries: {id:string}[]) {
  check(new Set(entries.map(v=>v.id)).size===entries.length,"备份中有重复编号。");
}
function project(value:unknown) {
  const d=rows(value);
  unique(d.bankPapers??[]);unique(d.bankReports??[]);
  unique([...(d.parkedBanks??[]),...d.bankDraft?[d.bankDraft]:[]].map(draft=>draft.bank));
  for(const paper of d.bankPapers??[]){
    check(paper.minutes>0&&paper.minutes<=360&&paper.cursor<paper.answers.length&&paper.answers.length<=200);
    check(new Set(paper.answers.map(r=>r.key)).size===paper.answers.length);
    check(paper.answers.every(r=>r.work.length<=6000&&r.cause.length<=1200&&(r.score===undefined||r.score>=0&&r.score<=1000&&Number.isInteger(r.score*2))));
  }
  for(const entries of [d.items,d.logs,d.notes,d.reviewCards??[],d.schedule??[],d.weekTemplates??[],d.questionBanks??[],
    d.chat.folders,d.chat.threads]) unique(entries);
  const items=new Map(d.items.map(item=>[item.id,item]));
  check(items.get("base")?.parent==="" && items.get(d.book)?.parent==="" && items.has(d.task),"计划书或当前任务缺失。");
  for(let item of d.items as Item[]){
    const seen=new Set<string>();
    while(item.parent){
      const next=items.get(item.parent);
      check(next && !seen.has(item.id) && seen.size<256,"计划层级不完整或存在循环。");
      seen.add(item.id);
      item=next;
    }
  }
  for(const log of d.logs) check(log.end>=log.start);
  for(const span of d.activityTime??[])check(span.end>span.start&&Number.isFinite(+new Date(span.end)));
  for(const s of d.schedule??[]) check(items.has(s.task)&&s.start<s.end&&s.end<=2880);
  for(const t of d.weekTemplates??[]) for(const s of t.entries)
    check(s.offset<=7&&s.start<1440&&s.start<s.end&&s.end<=s.start+1440);
  return {...d,active:null};
}

export function encodeBackup(data:Data) {
  return JSON.stringify({format,version:1,createdAt:new Date().toISOString(),data:project(data)});
}
export function checkBackupSize(bytes:number) {
  check(bytes>0 && bytes<=maxBackupBytes,"请选择非空且不超过 128 MiB 的备份文件。");
}
export function previewBackup(raw:string) {
  checkBackupSize(new TextEncoder().encode(raw).byteLength);
  let parsed;
  try { parsed=JSON.parse(raw); } catch { throw Error("无法读取 JSON，请检查文件是否完整。"); }
  check(parsed?.format===format && parsed.version===1,"仅支持知时学习备份 v1，无法恢复旧版导出或其他文件。");
  const createdAt=str(parsed.createdAt);
  check(Number.isFinite(Date.parse(createdAt)));
  const d=project(parsed.data);
  const summary=[
    "模拟 "+(d.bankReports?.length??0)+" 场、进行中 "+(d.bankPapers?.length??0)+" 场",
    "计划书 "+d.items.filter(i=>!i.parent).length,"任务 "+d.items.filter(i=>i.parent).length,
    "计时记录 "+d.logs.length,"日程 "+(d.schedule?.length??0),"笔记与手记 "+d.notes.length,
    "阅读与做题 "+(d.activityTime?.length??0)+" 段",
    "复习卡 "+(d.reviewCards?.length??0),"题集练习 "+(d.bookPractice?.length??0),"题库 "+(d.questionBanks?.length??0)+" · 整理草稿 "+((d.parkedBanks?.length??0)+Number(!!d.bankDraft)),"成长记录 "+(d.growth?.length??0),"对话 "+d.chat.threads.length,
  ].join(" · ");
  return {body:JSON.stringify(d),summary,createdAt};
}

export async function restoreCopy(body:string, choose:()=>Promise<string|null>,
  confirm:(directory:string)=>Promise<boolean>, write:(directory:string,body:string)=>Promise<string>) {
  const directory=await choose();
  if(!directory || !(await confirm(directory))) return;
  return write(directory,body);
}
