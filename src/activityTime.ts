import {anchorLogs} from "./growth.ts";
import type {Item, Log} from "./model";
import type {Range} from "./review";

export type ActivityKind="reading"|"practice"|"exam";
export type ActivitySpan={bookId:string;kind:ActivityKind;start:number;end:number};
export type ActivitySummary={
  total:number;days:number;focus:number;
  reading:number;practice:number;exam:number;
  activity:number;overlap:number;extra:number;
};

export const idleLimit=180_000;
export const heartbeat=5_000;
const checkpoint=30_000;
type Signal="input"|"tick"|"suspend"|"flush";
type Clock={start:number;last:number;idleAt:number};

// No unfinished interval is persisted. On wake-up a late heartbeat cannot
// revive the old interval or claim time while the machine was asleep.
export function activityClock(){
  let clock:Clock|undefined;
  return (now:number,signal:Signal)=>{
    let segment:{start:number;end:number}|undefined;
    if(clock){
      const {start,last,idleAt}=clock;
      const gap=now<last||now-last>3*heartbeat;
      const end=gap?last:Math.min(now,idleAt);
      const stop=gap||now>=idleAt||signal==="suspend";
      if(stop||signal==="flush"||end-start>=checkpoint){
        if(end>start)segment={start,end};
        clock=stop?undefined:{start:end,last:now,idleAt};
      }else clock.last=now;
    }
    if(signal==="input")clock={start:clock?.start??now,last:now,idleAt:now+idleLimit};
    return segment;
  };
}

// Collapse adjacent checkpoints without bridging a background or idle gap.
export function appendActivity(spans:ActivitySpan[]|undefined,next:ActivitySpan){
  const previous=spans?.at(-1);
  if(previous&&previous.bookId===next.bookId&&previous.kind===next.kind&&previous.end===next.start)
    return [...spans!.slice(0,-1),{...previous,end:next.end}];
  return [...spans??[],next];
}

type Edge={time:number;kind:ActivityKind|"focus";delta:number};
function dayNumber(t:number){
  const d=new Date(t);
  // Local calendar dates, independent of the length of a DST transition day.
  d.setUTCFullYear(d.getFullYear(),d.getMonth(),d.getDate());
  return d.setUTCHours(0,0,0,0)/86_400_000;
}

// Count elapsed time in [from local midnight, midnight after to).
// Timer logs and app activity overlap by design. Never change the original
// logs, task targets or streaks to account for that overlap.
export function activitySummary(
  spans:ActivitySpan[]|undefined,logs:Log[],items:Item[],range:Range,bookId?:string
):ActivitySummary{
  const result:ActivitySummary={total:0,days:0,focus:0,reading:0,practice:0,exam:0,activity:0,overlap:0,extra:0};
  const from=Date.parse(range.from+"T00:00:00");
  const last=new Date(range.to+"T00:00:00");
  const until=last.setHours(24,0,0,0);
  if(!(from<until))return result;
  const edges:Edge[]=[];
  function add(span:Pick<Log,"start"|"end"|"bookId">,kind:Edge["kind"]){
    if(bookId!==undefined&&span.bookId!==bookId)return;
    const start=Math.max(from,span.start),end=Math.min(until,span.end);
    if(start<end)edges.push({time:start,kind,delta:1},{time:end,kind,delta:-1});
  }
  for(const row of bookId===undefined?logs:anchorLogs(items,logs))add(row,"focus");
  for(const row of spans??[])add(row,row.kind);
  edges.sort((a,b)=>a.time-b.time);
  const active={focus:0,reading:0,practice:0,exam:0};
  let previous=from,previousDay=-Infinity;
  for(const {time,kind,delta} of edges){
    const ms=time-previous;
    const category=active.exam?"exam":active.practice?"practice":active.reading?"reading":undefined;
    if(ms>0&&(active.focus||category)){
      result.total+=ms;
      if(active.focus)result.focus+=ms;
      if(category){
        result[category]+=ms;
        result.activity+=ms;
        if(active.focus)result.overlap+=ms;
        else result.extra+=ms;
      }
      const firstDay=dayNumber(previous),endDay=dayNumber(time-1);
      result.days+=Math.max(0,endDay-Math.max(firstDay,previousDay+1)+1);
      previousDay=endDay;
    }
    active[kind]+=delta;
    previous=time;
  }
  return result;
}
