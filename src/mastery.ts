import {currentOutcomes,incompleteHistory,readyToReview,type Outcome,type PracticeRecord,type QuestionRow} from "./bookPractice.ts";
import {subjects,subjectOf} from "./pastSubject.ts";
import {localOnly} from "./excerpts.ts";
import {shift} from "./model.ts";

export function progressOf(history:Outcome[]){
  const days=new Map<string,boolean>();
  let missed=0;
  for(const trial of history){
    const independent=trial.rating==="独立完成";
    if(!independent)missed++;
    days.set(trial.day,independent&&days.get(trial.day)!==false);
  }
  const last=history[0];
  const retry=!!last&&last.rating!=="独立完成";
  const results=[...days.values()];
  const stable=!!(results[0]&&results[1]);
  const difficult=results.filter(ok=>!ok).length;
  const status=!last?"未练":retry?"待巩固":stable?"连续独立":"待复验";
  return {last,status,retry,stable,missed,difficult,repeated:retry&&difficult>=2,days:days.size};
}

export function masteryRows(questions:QuestionRow[],journal:Map<string,PracticeRecord>,today:string){
  const seen=new Set<string>();
  const rows=[];
  for(const q of questions){
    const id=q.note.id;
    if(seen.has(id))continue;
    seen.add(id);
    const record=journal.get(id),setup=record?.setup??q.initial;
    const bankId=q.correctionTarget?.bankId??q.bankIndexId;
    const subject=bankId&&subjectOf({id:bankId});
    const source=subject?"subject/"+subject:bankId?"bank/"+bankId:"notes";
    const title=subject?subjects[subject]:bankId?q.note.document?.section||q.fromBank||"题库":"教材题集";
    const topic=setup?.topic.trim()||"未标考点";
    const history=record?currentOutcomes(record,today):[];
    const state=progressOf(history);
    rows.push({id,source,title,topic,restricted:localOnly(q.note),group:JSON.stringify([source,topic]),history,record,...state,
      name:q.note.document?.title||setup?.question||"未命名题目",year:setup?.year||"",setup,
      draft:!!record?.draft,due:!!state.last&&readyToReview(record,today),
      incomplete:!!record&&incompleteHistory(record)});
  }
  return rows;
}
export type MasteryRow=ReturnType<typeof masteryRows>[number];

export const modes=["今日推荐","到期","待巩固","反复失误","待复验","历史错题","未练","连续独立","草稿","全部"] as const;
export type Mode=typeof modes[number];
export function matchesMode(row:MasteryRow,mode:Mode,today:string){
  switch(mode){
    case "今日推荐":return !row.draft&&(!row.last||row.last.day<today&&(row.due||row.retry));
    case "到期":return row.due;
    case "反复失误":return row.repeated;
    case "历史错题":return row.missed>0;
    case "草稿":return row.draft;
    case "全部":return true;
    default:return row.status===mode;
  }
}
function priority(r:MasteryRow){
  return r.due?0:r.repeated?1:r.retry?2:r.last?3:4;
}
export function ordered(rows:MasteryRow[]){
  return [...rows].sort((a,b)=>priority(a)-priority(b)||
    (a.due&&b.due?a.record!.due!.localeCompare(b.record!.due!):0)||
    b.difficult-a.difficult||(a.last?.day??"").localeCompare(b.last?.day??""));
}
// Rotate topics within each priority band. Keep a due review ahead of new material.
export function practiceBatch(rows:MasteryRow[],limit:number){
  const result:MasteryRow[]=[];
  if(limit<1)return result;
  for(const rank of [0,1,2,3,4]){
    const groups=new Map<string,MasteryRow[]>();
    for(const row of rows){
      if(row.draft||priority(row)!==rank)continue;
      if(!groups.has(row.group))groups.set(row.group,[]);
      groups.get(row.group)!.push(row);
    }
    for(let i=0;groups.size;i++){
      for(const [key,list] of groups){
        result.push(list[i]);
        if(result.length>=limit)return result;
        if(i+1===list.length)groups.delete(key);
      }
    }
  }
  return result;
}
type Topic={group:string;name:string;tried:number;total:number;retry:number;stable:number;due:number};
export function topicStats(rows:MasteryRow[]){
  const byTopic=new Map<string,Topic>();
  for(const row of rows){
    const entry=byTopic.get(row.group)??{group:row.group,name:row.title+" · "+row.topic,tried:0,total:0,retry:0,stable:0,due:0};
    entry.total++;if(row.last)entry.tried++;if(row.retry)entry.retry++;if(row.stable)entry.stable++;if(row.due)entry.due++;
    byTopic.set(row.group,entry);
  }
  return [...byTopic.values()].sort((a,b)=>b.retry-a.retry||b.due-a.due||b.tried-a.tried);
}
export function monthly(rows:MasteryRow[],today:string){
  const byMonth=new Map<string,{month:string;total:number;alone:number;questions:Set<string>;missed:Set<string>}>();
  let total=0,alone=0,recent=0,previous=0,recentAlone=0,previousAlone=0;
  const start=shift(today,-29),prior=shift(today,-59);
  for(const row of rows)for(const t of row.history){
    const month=t.day.slice(0,7);
    const bucket=byMonth.get(month)??{month,total:0,alone:0,questions:new Set<string>(),missed:new Set<string>()};
    const ok=Number(t.rating==="独立完成");
    bucket.total++;bucket.alone+=ok;bucket.questions.add(row.id);
    if(!ok)bucket.missed.add(row.id);
    byMonth.set(month,bucket);total++;alone+=ok;
    if(t.day>=start){recent++;recentAlone+=ok}
    else if(t.day>=prior){previous++;previousAlone+=ok}
  }
  return {total,alone,recent,previous,recentAlone,previousAlone,
    months:[...byMonth.values()].sort((a,b)=>b.month.localeCompare(a.month))};
}
