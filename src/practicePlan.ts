import {bookOf,shift,uid,type Data,type Item} from "./model.ts";
import {latestTrial,practiceMap,allQuestions,type PracticeRecord} from "./bookPractice.ts";
import type {Slot} from "./schedule.ts";
import {overlap} from "./weekly.ts";

export type PlanRequest={bookId:string;ids:string[];task:string;day:string;start:number;minutes:number;practiceSnapshot?:{id:string;version:string;total:number}[]};
export const clockAt=(minutes:number)=>String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0");
export function planTasks(items:Item[],bookId:string){
  const index=new Map(items.map(i=>[i.id,i]));
  const root=index.get(bookId);
  if(!root||root.parent)return [];
  const children=new Map<string,Item[]>();
  for(const item of items){
    if(!children.has(item.parent))children.set(item.parent,[]);
    children.get(item.parent)!.push(item);
  }
  const result:{id:string;title:string;done:boolean}[]=[];
  const walk=(item:Item,title:string)=>{
    result.push({id:item.id,title,done:item.done});
    for(const child of children.get(item.id)??[])walk(child,item===root?child.name:title+" / "+child.name);
  };
  walk(root,root.name);
  return result;
}
export function reviewLinks(data:Data,bookId:string,day:string){
  const rows=practiceMap(data.bookPractice??[],bookId);
  if(!rows.size)return [];
  const notes=new Set(allQuestions(data.notes,data.questionBanks).map(q=>q.note.id));
  const bySlot=new Map<string,string[]>();
  for(const row of rows.values()){
    if(!notes.has(row.noteId))continue;
    for(const id of row.reviewSlots??[]){
      if(!bySlot.has(id))bySlot.set(id,[]);
      bySlot.get(id)!.push(row.noteId);
    }
  }
  return (data.schedule??[]).flatMap(slot=>{
    const ids=bySlot.get(slot.id);
    if(!ids||slot.weekly||slot.day!==day||bookOf(data.items,slot.task)!==bookId)return [];
    return [{slot,ids,task:data.items.find(i=>i.id===slot.task)!.name}];
  }).sort((a,b)=>a.slot.start-b.slot.start);
}
export function slotProblem(request:PlanRequest,slots:Slot[]){
  const {start,minutes,task,day}=request;
  if(!task)return "请选择复习任务。";
  if(!Number.isInteger(start)||start<0||![15,25,30,45,60,90].includes(minutes)||start+minutes>1440)return "请设置当天能完成的时段。";
  const slot={id:"",task,day,start,end:start+minutes,weekly:false};
  if(slots.some(other=>overlap(slot,other)))return "这个时段已有安排，请换时间或查找空档。";
  return "";
}
export function freeStart(input:PlanRequest,slots:Slot[]){
  const from=Number.isInteger(input.start)?input.start:480;
  for(let start=from;start+input.minutes<=1440;start+=5){
    if(!slotProblem({...input,start},slots))return start;
  }
  return undefined;
}
export function addReview(data:Data,request:PlanRequest,today:string){
  const {day,ids,bookId,start,task,minutes}=request;
  const schedule=data.schedule??[];
  if(shift(today,1)!==day||bookOf(data.items,task)!==bookId)throw Error("日期或计划书已变化，请重新选择。");
  const error=slotProblem(request,schedule);
  if(error)throw Error(error);
  const records=data.bookPractice??[],map=practiceMap(records,bookId);
  const selected=new Set(ids),from=shift(today,-6);
  const booked=new Set(reviewLinks(data,bookId,day).flatMap(s=>s.ids));
  const notes=new Set(allQuestions(data.notes,data.questionBanks).map(q=>q.note.id));
  if(!selected.size)throw Error("请选择至少一道题。");
  // Only the local long-term review supplies a snapshot. Existing seven-day
  // and external-assistant requests retain their original eligibility window.
  const snapshot=request.practiceSnapshot&&new Map(request.practiceSnapshot.map(s=>[s.id,s]));
  for(const id of selected){
    const row=map.get(id),last=latestTrial(row),expected=snapshot?.get(id);
    const valid=last&&(snapshot?expected&&expected.version===last.version&&expected.total===row?.total&&!row.draft:last.day>=from);
    if(!valid||!last||!notes.has(id)||last.day>today||booked.has(id))
      throw Error("所选题目已变更或已安排，请重新选择。");
  }
  const slot={id:uid(),task,day,start,end:start+minutes,weekly:false};
  const keep=new Set(schedule.filter(s=>!s.weekly&&s.day>=today).map(s=>s.id));
  const bookPractice:PracticeRecord[]=records.map(r=>r.bookId!==bookId||!selected.has(r.noteId)?r:
    {...r,reviewSlots:[...(r.reviewSlots??[]).filter(id=>keep.has(id)),slot.id]});
  return {schedule:[...schedule,slot],bookPractice};
}
