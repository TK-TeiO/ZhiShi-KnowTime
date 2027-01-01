import {type Entry} from "./model.ts";
import {sources,type Area} from "./bookRef.ts";
import type {Stroke} from "./ink.ts";
import {noteTags} from "./noteSearch.ts";
import {exerciseTags} from "./bookExcerpt.ts";
import {revisionOf} from "./noteLayout.ts";
import {reviewTiming} from "./recall.ts";
import {bankRows,type BankEntry} from "./questionBank.ts";

export const ratings=["独立完成","借助提示","需要重练"] as const;
export type Rating=typeof ratings[number];
export type QuestionImage={photo:string;visible:number;covers?:Area[]};
export const maxImages=10,maxCovers=20;
export type QuestionSetup=QuestionImage&{
  year:string;number:string;topic:string;question:string;hint:string;answer:string;
  more?:QuestionImage[];
};
export type TrialDraft={work:string;cause:string;helped:boolean;checked:boolean;ink?:Stroke[][];sheet?:number};
export function hasAnswer(draft:TrialDraft){
  return !!draft.work.trim()||!!draft.ink?.some(page=>page.length);
}
export function questionImages({photo,visible,covers,more}:QuestionSetup){
  return photo?[{photo,visible,covers},...more??[]]:[];
}
export type Trial=TrialDraft&{day:string;rating:Rating;version:string;score?:number;maxScore?:number};
// Only the ten latest trials retain free text and ink. Earlier outcomes
// have no answers, scores or notes and are kept newest first.
export type Outcome=Pick<Trial,"day"|"version"|"rating">;
export type PracticeRecord={
  earlier?:Outcome[];
  bookId:string;noteId:string;setup?:QuestionSetup;draft?:TrialDraft;
  attempts:Trial[];total:number;step:number;due?:string;
  reviewSlots?:string[];
};
export type PracticeProps={
  bookId:string;bookName:string;today:string;records:PracticeRecord[];
  saveRecord:(value:PracticeRecord)=>void;forgetRecord:(noteId:string)=>void;
};
export const emptyRecords:PracticeRecord[]=[];
export const emptyTrial:TrialDraft={work:"",cause:"",helped:false,checked:false};
export function studyQuestions(notes:Entry[]){
  return notes.flatMap(note=>{
    if(!note.id||note.kind!=="知识笔记"||!note.document)return [];
    const tags=noteTags(note);
    if(!tags.some(t=>exerciseTags.includes(t)))return [];
    const refs=sources(note.document);
    return refs.length?[{note,refs,tags}]:[];
  });
}
export type QuestionRow=ReturnType<typeof studyQuestions>[number]&{initial?:QuestionSetup;fromBank?:string;ai?:true;
  bankIndexId?:string;correctionTarget?:import("./bankCorrections").Target};
export function allQuestions(notes:Entry[],banks?:BankEntry[]):QuestionRow[]{
  return [...studyQuestions(notes),...bankRows(banks)];
}
export type PracticeIndex={
  questions:QuestionRow[];journal:Map<string,PracticeRecord>;today:string;bookName:string;
  begin:(id:string,queue:string[])=>void;
};
export function practiceMap(records:PracticeRecord[],bookId:string){
  return new Map(records.filter(r=>r.bookId===bookId).map(r=>[r.noteId,r]));
}
export function replaceRecord(rows:PracticeRecord[],value:PracticeRecord){
  return [value,...rows.filter(r=>r.noteId!==value.noteId||r.bookId!==value.bookId)];
}
export function readyToReview(row:PracticeRecord|undefined,today:string){
  return !!row?.due&&row.due<=today;
}
export function photoIds(note:Entry){
  return [...new Set(sources(note.document).flatMap(r=>r.anchor?.startsWith("photo:")?[r.anchor.slice(6)]:[]))]
    .filter(id=>note.document?.assets?.[id]?.startsWith("data:image/png;base64,"));
}
export function suggestedSetup(note:Entry):QuestionSetup{
  // Old excerpts may include the solution in the same crop. Do not show an
  // unreviewed crop or quote as a question until the learner picks the boundary.
  const title=note.document?.title??"";
  const split=note.text.split(/^\*\*我的理解\*\*\s*$/m);
  const quote=split[0].match(/^> .*?(?:\r?\n> .*)*/m)?.[0].replace(/^> /gm,"").trim();
  const year=title.match(/(?:19|20)\d{2}/)?.[0]??"";
  return {year,number:title.match(/第\s*\d+\s*题(?:\s*[（(]\d+[)）])?/)?.[0]??"",
    topic:note.document?.section.split("/").at(-1)??"",question:(quote||title).slice(0,6000),
    answer:(split[1]??"").trim().slice(0,6000),hint:"",photo:photoIds(note)[0]??"",visible:100};
}
export function setupVersion(setup:QuestionSetup){
  // Keep the former revision when a single image only uses the original crop.
  const key:unknown[]=[setup.question,setup.photo,setup.visible,setup.answer];
  if(setup.covers?.length||setup.more?.length)key.push(questionImages(setup).map(p=>
    [p.photo,p.visible,(p.covers??[]).map(a=>[a.x,a.y,a.w,a.h])]));
  return revisionOf(JSON.stringify(key));
}
export function latestTrial(row:PracticeRecord|undefined){
  const trial=row?.attempts[0];
  return trial&&row?.setup&&trial.version===setupVersion(row.setup)?trial:undefined;
}
export function recordTrial(row:PracticeRecord,day:string,rating:Rating):PracticeRecord{
  const draft=row.draft;
  if(!row.setup||!draft||!hasAnswer(draft)||!draft.checked)throw Error("请先写下答案并核对。");
  if(rating==="独立完成"&&draft.helped)throw Error("本次使用了提示，请按实际情况自评。");
  if(rating==="需要重练"&&!draft.cause.trim())throw Error("请写一句下次要注意的地方。");
  const trial={...draft,day,rating,version:setupVersion(row.setup)};
  const grade=rating==="独立完成"?"会了":rating==="借助提示"?"模糊":"忘了";
  const timing=reviewTiming({step:row.step,due:row.due??day,last:row.due?latestTrial(row)?.day:undefined},grade,day);
  const attempts=[trial,...row.attempts];
  const expired=attempts.slice(10).map(({day,version,rating})=>({day,version,rating}));
  const earlier=expired.length?[...expired,...row.earlier??[]]:row.earlier;
  return {...row,...timing,total:row.total+1,attempts:attempts.slice(0,10),earlier,draft:undefined};
}

export function currentOutcomes(record:PracticeRecord,today:string):(Outcome&{cause?:string})[]{
  if(!record.setup)return [];
  const version=setupVersion(record.setup);
  return [...record.attempts,...record.earlier??[]].filter(t=>t.version===version&&t.day<=today);
}
export function incompleteHistory(record:PracticeRecord){
  return record.total>record.attempts.length+(record.earlier?.length??0);
}
