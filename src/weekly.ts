import type { Slot } from "./schedule";

const ordinal=(day:string)=>Date.parse(day+"T00:00:00Z")/86400000;
const plus=(day:string,n:number)=>new Date((ordinal(day)+n)*86400000).toISOString().slice(0,10);
const makeId=()=>crypto.randomUUID();
export type Scope="one"|"future"|"all";
export type Template={id:string;name:string;entries:{task:string;offset:number;start:number;end:number}[]};
const base=({task,day,start,end}:Slot,id:string):Slot=>({task,day,start,end,id,weekly:false});
export const recurring=(s:Slot)=>!!(s.weekly||s.parentId);

// Stored series have a start date and optional inclusive end. Only materialize the
// requested civil dates. Instance keys never become persisted slot IDs.
export function instances(rows:Slot[],from:string,to:string){
  const list:Slot[]=[];
  for(const s of rows){
    if(!s.weekly){
      if(s.day>=from&&s.day<=to)list.push(s);
      continue;
    }
    const last=ordinal(s.until&&s.until<to?s.until:to);
    const n=Math.max(0,Math.ceil((ordinal(from)-ordinal(s.day))/7));
    for(let k=ordinal(s.day)+n*7;k<=last;k+=7){
      const day=new Date(k*86400000).toISOString().slice(0,10);
      if(!s.skips?.includes(day))list.push({...base(s,s.id+"@"+day),day,parentId:s.id,origin:day});
    }
  }
  return list;
}

function endDate(s:Slot){return s.weekly?(s.until?ordinal(s.until):Infinity):ordinal(s.day)}
// Check all possible future collisions, including overnight on either side.
// Two weekly sequences with matching weekdays collide unless excluded or ended.
export function overlap(a:Slot,b:Slot){
  const x=ordinal(a.day),y=ordinal(b.day);
  for(let delta=-1;delta<=1;delta++){
    if(a.start>=b.end+delta*1440||a.end<=b.start+delta*1440)continue;
    if((y-x-delta)%7!==0)continue;
    const last=Math.min(endDate(a),endDate(b)-delta);
    for(let d=Math.max(x,y-delta);d<=last;d+=7){
      if(!a.skips?.includes(plus(a.day,d-x))&&!b.skips?.includes(plus(b.day,d+delta-y)))
        return plus(a.day,d-x);
    }
  }
  return "";
}
export function collision(row:Slot,rows:Slot[]){
  for(const other of rows){
    const when=overlap(row,other);
    if(when)return when;
  }
  return "";
}

// Migrate undated recurrence preferences exactly once. Older history stays intact.
export function upgrade(rows:Slot[],first:string){
  if(!rows.some(s=>s.weekly===undefined))return rows;
  const last=plus(first,6),previous=plus(first,-7);
  const copy=rows.map(s=>s.weekly===undefined?{...s,weekly:false}:s);
  const day=(s:Slot)=>s.start<240?plus(s.day,-1):s.day;
  for(const s of copy.filter((s,i)=>rows[i].weekly===undefined&&day(s)>=previous&&day(s)<=last)
      .sort((a,b)=>b.day.localeCompare(a.day))){
    const others=copy.filter(x=>x!==s);
    const probe={...s,weekly:true};
    if(!collision(probe,others))s.weekly=true;
  }
  return copy;
}
// Drag changes only the time fields. Preserve legacy one-off rows and
// any explicit exceptions already scheduled for later weeks.
export function dragTime(rows:Slot[],before:Slot|undefined,drop:Slot){
  if(!before){
    if(drop.id)return {rows,error:"原安排已变化，请重新拖动。"};
    return revise(rows,undefined,drop,"future");
  }
  const {day,start,end}=drop;
  if(before.day===day&&before.start===start&&before.end===end)return {rows,error:""};
  const old=rows.find(r=>r.id===before.id);
  if(old){
    const next={...old,day,start,end};
    const when=collision(next,rows.filter(r=>r!==old));
    return when?{rows,error:conflictText(when)}:{rows:rows.map(r=>r===old?next:r),error:""};
  }
  if(!before.origin||!rows.some(r=>r.weekly&&r.id===before.parentId))
    return {rows,error:"原安排已变化，请重新拖动。"};
  return revise(rows,before,{...before,day,start,end},"future",true);
}

const conflictText=(when:string)=>when+" 已有安排，原时间保持不变。";
export function revise(rows:Slot[],before:Slot|undefined,next:Slot|null,scope:Scope,keepExceptions=false){
  const series=before?.parentId?rows.find(s=>s.id===before.parentId&&s.weekly):undefined;
  const original=before?.origin;
  let keep=rows.slice();
  let add:Slot|undefined;
  if(series&&original&&before){
    const left=scope==="one";
    if(left){
      keep=rows.filter(s=>s.id!==before.id).map(s=>s!==series?s:{...s,skips:[...new Set([...(s.skips??[]),original])]});
      if(next)add={...base(next,before.id.includes("@")?makeId():before.id),parentId:series.id,origin:original};
    }else{
      const cut=scope==="all"?series.day:original;
      keep=rows.filter(s=>s!==series&&!(s.parentId===series.id&&s.origin&&s.origin>=cut));
      const split=cut>series.day;
      if(split)keep.push({...series,until:plus(cut,-1),skips:series.skips?.filter(d=>d<cut)});
      if(next){
        const delta=ordinal(next.day)-ordinal(original);
        const overrides=rows.filter(s=>s.parentId===series.id&&s.origin&&s.origin>=cut);
        const removed=new Set(keepExceptions?[]:overrides.map(s=>s.origin));
        const skips=series.skips?.filter(d=>d>=cut&&!removed.has(d)).map(d=>plus(d,delta));
        add={...base(next,split?makeId():series.id),weekly:true,day:plus(cut,delta),skips,
          until:series.until?plus(series.until,delta):undefined};
        if(keepExceptions){
          for(const item of overrides)keep.push({...item,parentId:add.id,origin:plus(item.origin!,delta)});
        }
      }
    }
  }else{
    if(before)keep=keep.filter(s=>s.id!==before.id);
    if(next)add={...base(next,before?.id||makeId()),weekly:!before};
  }
  if(add){
    const when=collision(add,keep);
    if(when)return {error:conflictText(when),rows};
    keep.push(add);
  }
  return {error:"",rows:keep};
}

export function capture(first:string,slots:Slot[]):Template["entries"]{
  return slots.flatMap(({day,task,start,end})=>{
    const offset=ordinal(day)-ordinal(first);
    return offset*1440+start>=240&&offset*1440+start<7*1440+240?[{offset,task,start,end}]:[];
  });
}
export function applyWeek(rows:Slot[],first:string,template:Template,tasks:Set<string>,replace:boolean){
  let result=rows.slice();
  const boundary=(s:Slot)=>plus(first,s.start<240?1:0);
  // Stop active patterns at this week's 04:00 boundary. Preserve past weeks,
  // future independently scheduled patterns and explicit one-off events.
  const stop=new Map<string,string>();
  if(replace){
    for(const s of rows)if(s.weekly){
      const start=boundary(s);
      if(s.day<plus(start,7)&&(!s.until||s.until>=start))stop.set(s.id,start);
    }
    result=rows.flatMap(s=>{
      const start=stop.get(s.id);
      if(start)return s.day<start?[{...s,until:plus(start,-1),skips:s.skips?.filter(day=>day<start)}]:[];
      if(s.parentId&&stop.has(s.parentId)&&s.origin&&s.origin>=stop.get(s.parentId)!)return [base(s,s.id)];
      return [s];
    });
  }
  const rejected:string[]=[];
  const issues:string[]=[];
  for(const t of template.entries){
    const s={id:makeId(),task:t.task,day:plus(first,t.offset),start:t.start,end:t.end,weekly:true};
    const problem=tasks.has(s.task)?collision(s,result):"任务已移除";
    issues.push(problem);
    if(problem)rejected.push(problem);
    else result.push(s);
  }
  const count=template.entries.length-rejected.length;
  return {rows:count?result:rows,count,rejected,issues,stopped:stop.size};
}
