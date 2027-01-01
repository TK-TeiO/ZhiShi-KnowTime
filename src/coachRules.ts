import type {Data} from "./model";
import {parts} from "./model.ts";
import {instances} from "./weekly.ts";
import {civil,clockText,hm} from "./coachTime.ts";
import {day} from "./petMemory.ts";

export type Origin="问答"|"问答听写"|"麦克风"|"手动提问";
export type Fact={kind:"起床"|"入睡"|"目标"|"完成"|"心情"|"偏好"|"日常";text:string;time:number;at:number;source:Origin};
export type Rule={
  kind:"once"|"daily"|"interval"|"game"|"wake"|"focus";
  target:string;value:number;created:number;source:Origin;
  on?:string;weekday?:boolean;last?:number;check?:"起床"|"学习"|"完成"|"游戏中";
};
export type Coach={facts:Fact[];rules:Rule[];quiet?:string;strict?:boolean;share?:boolean;externalCoach?:boolean;
  last?:{at:number;text:string};game?:number};
export const emptyCoach=():Coach=>({facts:[],rules:[]});
export function describe(r:Rule){
  const span=r.value%60000?r.value/1000+" 秒":r.value/60000+" 分钟";
  const when=r.kind==="once"?day(r.value)+" "+clockText(r.value):
    (r.on?r.on+" ":r.weekday?"工作日 ":"")+
    (r.kind==="daily"?(r.on||r.weekday?"":"每天 ")+hm(r.value):
     r.kind==="interval"?"每 "+span:r.kind==="game"?"游戏满 "+span:
     r.kind==="focus"?"专注满 "+span:"起床 "+span+" 后");
  return when+(r.check==="游戏中"?"，若还在游戏":r.check?"，若没有"+r.check+"记录":"")+"，提醒"+r.target;
}
export function summaryOf(d:Data,at:number){
  const today=day(at),start=civil(at);
  const active=d.active?.phase!=="rest"?d.active:null;
  const clip=(a:number,b:number)=>Math.max(0,Math.min(at,b)-Math.max(start,a));
  const playing=active?parts(active,at):[];
  const ms=d.logs.reduce((n,l)=>n+clip(l.start,l.end),0)+playing.reduce((n,[a,b])=>n+clip(a,b),0);
  const slots=new Set(instances(d.schedule??[],today,today).map(s=>s.task));
  const tasks=d.items.filter(i=>slots.has(i.id)||i.due===today);
  return {ms,started:ms>0||!!active?.since,focus:active?.since?playing.reduce((n,[a,b])=>n+b-a,0):0,
    session:playing[0]?.[0],tasks,done:tasks.length>0&&tasks.every(i=>i.done),items:d.items};
}
type Snapshot=ReturnType<typeof summaryOf>;
export function studyText(s:Snapshot){
  return "今天已记录专注 "+Math.floor(s.ms/60000)+" 分钟"+(s.tasks.length?"，今天排定或到期的任务已完成 "+s.tasks.filter(i=>i.done).length+"/"+s.tasks.length:"，没有今天排定或到期的任务");
}
function occasion(r:Rule,s:Snapshot,at:number,wake?:number,game?:number){
  if(r.on&&r.on!==day(at)||r.weekday&&[6,0].includes(new Date(at).getDay()))return;
  switch(r.kind){
    case "daily":return civil(at,0,r.value);
    case "once":return r.value;
    case "wake":return wake?wake+r.value:undefined;
    case "interval":return r.created+Math.max(1,Math.floor((at-r.created)/r.value))*r.value;
    case "game":return game?game+r.value:undefined;
    case "focus":return s.session&&s.focus>=r.value?s.session:undefined;
  }
}
function satisfied(r:Rule,c:Coach,s:Snapshot,today:string,wake?:number){
  if(r.check==="起床")return !!wake;
  if(!r.check||r.check==="游戏中")return false;
  const complete=c.facts.some(f=>f.kind==="完成"&&day(f.time)===today);
  const named=s.items.filter(i=>i.name.length>=2&&r.target.includes(i.name));
  const done=complete||(named.length?named.every(i=>i.done):s.done);
  return done||r.check==="学习"&&s.started;
}
export function checkDue(c:Coach,s:Snapshot,at:number,screenStart=0){
  const today=day(at),wake=c.facts.find(f=>f.kind==="起床"&&day(f.time)===today)?.time;
  const game=c.game&&at-c.game<12*3600000&&at>=c.game?c.game:screenStart;
  const rules:Rule[]=[];
  let text="",changed=false;
  for(const r of c.rules){
    if(r.on&&r.on<today){changed=true;continue;}
    const due=occasion(r,s,at,wake,game);
    if(!due||due>at||due<=(r.last??0)){rules.push(r);continue;}
    const stale=(r.kind==="once"||r.kind==="daily"||r.kind==="wake")&&at-due>3600000;
    const skip=stale||c.quiet===today||(r.check==="游戏中"&&!game)||satisfied(r,c,s,today,wake);
    if(!skip&&text){rules.push(r);continue;}
    changed=true;
    if(r.kind!=="once"&&!r.on)rules.push({...r,last:due});
    if(skip)continue;
    const lead=r.check==="起床"?"还没有今天的起床记录。":r.check&&r.check!=="游戏中"?
      (wake?clockText(wake)+" 报过起床。":"")+studyText(s)+"。":"";
    text=lead+(c.strict?"按约定，现在就":"到时间啦，")+r.target+"。";
  }
  if(changed)return {state:{...c,rules,last:text?{at,text}:c.last},text};
}
