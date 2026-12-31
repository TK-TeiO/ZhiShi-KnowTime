
import {shift,type Entry} from "./model.ts";
import {revisionOf} from "./noteLayout.ts";
import type {Locator} from "./knowledgeBase.ts";

export const kinds=["知识点","错题","变式"] as const;
export type Kind=typeof kinds[number];
export type Filter="全部"|"知识点"|"错题";
export const grades=["忘了","模糊","会了"] as const;
export type Grade=typeof grades[number];
export type Content={kind:Kind;question:string;answer:string;why:string};
export type Citation={ref:Locator;start:number;length:number};
export type DraftCard=Content&{
  source:Citation;origin:"手工"|"AI"|"原文自述"|"AI 推测"|"AI 改编"|"错题记录";
  evidence?:Citation;
  initial?:string;edited?:boolean;
};
export type Card=DraftCard&{
  id:string;initial:string;
  due:string;step:number;attempts:number;last?:string;grade?:Grade;
};
export const emptyCards:Card[]=[];
export const intervals=[1,3,7,14,30,60];
export const inKind=(kind:Kind,filter:Filter)=>filter==="全部"||
  (filter==="错题"?kind!=="知识点":kind==="知识点");
export const isDue=(card:Card,day:string)=>card.due<=day;
export function reviewList(cards:Card[],day:string,onlyDue:boolean,filter:Filter,noteId=""){
  return cards.filter(c=>(!noteId||c.source.ref.noteId===noteId)&&inKind(c.kind,filter)&&(!onlyDue||isDue(c,day)))
    .sort((a,b)=>a.due.localeCompare(b.due)||a.attempts-b.attempts);
}

// A second correct answer on the same day and an early voluntary review
// must not move a due date further into the future.
export function gradeCard(card:Card,grade:Grade,day:string):Card{
  return {...card,...reviewTiming(card,grade,day),attempts:card.attempts+1,last:day,grade};
}
export function reviewTiming(card:Pick<Card,"step"|"due"|"last">,grade:Grade,day:string){
  if(grade==="会了"){
    if(card.due>day||card.last===day)return {step:card.step,due:card.due};
    const step=Math.min(card.step+1,intervals.length);
    return {step,due:shift(day,intervals[step-1])};
  }
  const step=grade==="忘了"?0:Math.max(0,card.step-1);
  return {step,due:shift(day,1)};
}

export function cardIssue(c:Content){
  if(!kinds.includes(c.kind))return "请选择卡片类型。";
  if(!c.question.trim()||!c.answer.trim())return "请补全问题和答案。";
  if(c.question.length>600||c.answer.length>800||c.why.length>1000)return "问题、答案和解释分别最多 600、800 和 1000 个字符。";
  if(c.question.trim()===c.answer.trim())return "问题和答案相同，请重新核对。";
  return "";
}
export function editCard<T extends Content>(card:T,fields:Content):T{
  return {...card,question:fields.question.trim(),answer:fields.answer.trim(),
    kind:fields.kind,why:fields.why.trim()};
}
const identity=(c:DraftCard)=>revisionOf(JSON.stringify([c.source.ref.noteId,
  c.question.normalize("NFKC").toLowerCase().replace(/\s+/g," ").trim().replace(/[？?。]+$/u,"")]));
export function newQuestions(cards:Card[],drafts:DraftCard[]){
  const known=new Set(cards.flatMap(c=>[c.initial,identity(c)]));
  return drafts.filter(d=>{
    const key=identity(d),initial=d.initial??key;
    if(known.has(initial)||known.has(key))return false;
    known.add(initial);known.add(key);
    return true;
  });
}
export function reviseSuggestion(draft:DraftCard,fields:Content):DraftCard{
  return {...draft,question:fields.question,answer:fields.answer,why:fields.why,
    initial:draft.initial??identity(draft),edited:true};
}
export function appendCards(cards:Card[],drafts:DraftCard[],day:string,uid:()=>string){
  for(const d of drafts){
    const issue=cardIssue(d);
    if(issue)throw Error(issue);
  }
  const fresh:Card[]=newQuestions(cards,drafts).map(d=>({...editCard(d,d),initial:d.initial??identity(d),id:uid(),due:day,step:0,attempts:0}));
  return {fresh,cards:fresh.length?[...fresh,...cards]:cards,skipped:drafts.length-fresh.length};
}

export type Session={
  queue:string[];
  past:{id:string;prior?:Card;grade?:Grade}[];
};
export const sessionFor=(cards:Card[]):Session=>({queue:cards.map(c=>c.id),past:[]});
export function advance(session:Session,cards:Card[],day:string,grade?:Grade){
  const [id,...queue]=session.queue;
  const old=cards.find(c=>c.id===id);
  if(!old)throw Error("卡片已变化，请重新开始。");
  const next=grade?cards.map(c=>c===old?gradeCard(old,grade,day):c):cards;
  return {cards:next,session:{queue,past:[...session.past,{id,grade,prior:grade?old:undefined}]}};
}
export function undoGrade(session:Session,cards:Card[]){
  const item=session.past.at(-1);
  if(!item||!cards.some(c=>c.id===item.id))return;
  const previous=item.prior;
  return {cards:previous?cards.map(c=>c.id===item.id?previous:c):cards,
    session:{queue:[item.id,...session.queue],past:session.past.slice(0,-1)}};
}
export function again(session:Session){
  return {queue:session.past.filter(p=>p.grade&&p.grade!=="会了").map(p=>p.id),past:[]};
}
export function sourceTitle(notes:Entry[],c:DraftCard){
  const source=notes.find(n=>n.kind==="知识笔记"&&n.id===c.source.ref.noteId);
  return source?source.document?.title||"未命名笔记":"来源已删除";
}
