import {questionSetup,problemKey,type Bank,type Problem} from "./questionBank.ts";
import type {Stroke} from './ink.ts';
import {ratings,recordTrial,setupVersion,type Rating,type PracticeRecord} from "./bookPractice.ts";

export type SheetAnswer={ink?:Stroke[][];sheet?:number;score?:number;key:string;work:string;marked:boolean;rating?:Rating;cause:string};
export type Paper={id:string;bankId:string;bookId:string;started:number;minutes:number;submitted?:number;
  cursor:number;answers:SheetAnswer[]};
export type Report={id:string;bankId:string;bookId:string;title:string;day:string;minutes:number;seconds:number;
  total:number;independent:number;helped:number;retry:number;blank:number;written:number;maxScore?:number;score?:number;scored?:number};
export type ExamPatch={bankPapers?:Paper[];bankReports?:Report[];bookPractice?:PracticeRecord[]};

export function makePaper(bank:Bank,bookId:string,keys:string[],minutes:number):Paper{
  const pool=new Set(bank.questions.map(q=>problemKey(bank,q)));
  if(!Number.isInteger(minutes)||minutes<1||minutes>360||!keys.length||keys.length>200||
    new Set(keys).size!==keys.length||keys.some(k=>!pool.has(k)))throw Error("每场可选 1–200 题，时间为 1–360 分钟。");
  return {id:crypto.randomUUID(),bookId,bankId:bank.id,started:Date.now(),minutes,cursor:0,
    answers:keys.map(key=>({key,work:"",marked:false,cause:""}))};
}
export function paperTime(p:Paper,now:number){
  const elapsed=Math.max(0,Math.floor(((p.submitted??now)-p.started)/1000));
  const delta=p.minutes*60-elapsed;
  const seconds=Math.abs(delta);
  return {elapsed,label:(delta<0?"已超时 ":"剩余 ")+Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0"),over:delta<=0};
}
export function answered(a:SheetAnswer){return !!a.work.trim()||!!a.ink?.some(p=>p.length)}
export function validScore(score:number|undefined,max:number){
  return score!==undefined&&Number.isInteger(score*2)&&score>=0&&score<=max;
}
export function needsReview(a:SheetAnswer,q?:Problem){
  return answered(a)&&(!a.rating||a.rating==="需要重练"&&!a.cause.trim()||!!q?.points&&!validScore(a.score,q.points));
}
export function scoreLabel(r:Report){
  return r.maxScore?" · 自评 "+r.score+" / "+r.maxScore+" 分"+(r.scored!==r.total?"（仅 "+r.scored+" 题设分）":""):"";
}
export function paperSummary(bank:Bank,p:Paper,records:PracticeRecord[],day:string){
  if(!p.submitted||p.bankId!==bank.id)throw Error("请先交卷。");
  const problems=new Map(bank.questions.map(q=>[problemKey(bank,q),q]));
  const volumes=new Set(p.answers.map(a=>problems.get(a.key)?.volume??""));
  const label=volumes.size===1?[...volumes][0]:"跨卷模拟";
  const report:Report={id:p.id,bookId:p.bookId,bankId:bank.id,title:label?bank.title+" · "+label:bank.title,day,minutes:p.minutes,
    seconds:paperTime(p,p.submitted).elapsed,total:p.answers.length,independent:0,helped:0,retry:0,blank:0,written:0};
  const additions:PracticeRecord[]=[];
  const done=new Set<string>();
  for(const a of p.answers){
    const q=problems.get(a.key);
    if(!q||done.has(a.key))throw Error("题面已变更，请恢复开考时的题库。");
    done.add(a.key);
    if(q.points){
      if(answered(a)&&!validScore(a.score,q.points))throw Error("请核对每题分数，按半分递增且不超过满分。");
      report.scored=(report.scored??0)+1;
      report.maxScore=(report.maxScore??0)+q.points;
      report.score=(report.score??0)+(answered(a)?a.score!:0);
    }
    if(!answered(a)){report.blank++;continue}
    if(!a.rating||!ratings.includes(a.rating)||a.rating==="需要重练"&&!a.cause.trim())throw Error("请补全已答题目的自评和错因。");
    if(a.rating==="独立完成")report.independent++;
    else if(a.rating==="借助提示")report.helped++;
    else report.retry++;
    const prior=records.find(r=>r.bookId===p.bookId&&r.noteId===a.key);
    const setup=questionSetup(bank,q);
    if(prior?.draft||prior?.setup&&setupVersion(prior.setup)!==setupVersion(setup))continue;
    const row=prior??{noteId:a.key,bookId:p.bookId,step:0,total:0,attempts:[]};
    const trial=recordTrial({...row,setup:prior?.setup??setup,
      draft:{work:a.work,cause:a.cause,ink:a.ink,sheet:a.sheet,helped:a.rating==="借助提示",checked:true}},day,a.rating);
    if(q.points)trial.attempts[0]={...trial.attempts[0],score:a.score,maxScore:q.points};
    additions.push(trial);report.written++;
  }
  const changed=new Set(additions.map(a=>a.noteId));
  return {report,bookPractice:[...additions,...records.filter(r=>r.bookId!==p.bookId||!changed.has(r.noteId))]};
}
export function topicGroups<T extends {q:Problem;latest?:{rating:Rating};due:boolean}>(rows:T[]){
  const map=new Map<string,{topic:string;total:number;tried:number;independent:number;due:number}>();
  for(const row of rows){
    const topic=row.q.topic.trim()||"未标考点";
    const group=map.get(topic)??{topic,total:0,tried:0,independent:0,due:0};
    group.total++;
    if(row.latest)group.tried++;
    if(row.latest?.rating==="独立完成")group.independent++;
    if(row.due)group.due++;
    map.set(topic,group);
  }
  return [...map.values()].sort((a,b)=>(b.tried-b.independent)-(a.tried-a.independent)||b.due-a.due);
}
