import {shift} from "./model.ts";
import {setupVersion,type PracticeRecord,type Trial} from "./bookPractice.ts";
import type {Problem} from "./questionBank.ts";

export type TrendRow={key:string;i:number;q:Problem;record?:PracticeRecord;due:boolean;draft:boolean};
type Counts={total:number;alone:number};
type Evidence={row:TrendRow;last:Trial;miss:Trial;count:number};
type Topic={name:string;prior:Counts;recent:Counts;misses:Evidence[]};
export const nameOf=(r:TrendRow)=>r.q.topic.trim()||"未标考点";
const empty=():Counts=>({total:0,alone:0});
export const label=(c:Counts)=>c.total?c.alone+"/"+c.total+" · "+Math.round(100*c.alone/c.total)+"%":"暂无记录";

// Use local calendar dates, even across a clock change. The first half is always the comparison period.
export function bankTrend(rows:TrendRow[],today:string,end:string,span:14|28|84,selected:string){
  const width=span===14?1:7;
  const dates=Array.from({length:span},(_,i)=>shift(end,i+1-span));
  const buckets=dates.filter((_,i)=>i%width===0).map((from,i)=>({from,to:dates[(i+1)*width-1],...empty()}));
  const index=new Map(dates.map((day,i)=>[day,Math.floor(i/width)]));
  const groups=new Map<string,Topic>(),all=empty(),misses:Evidence[]=[];
  let first="",latest="",older="",truncated=false;
  for(const row of rows){
    const rec=row.record;
    if(!rec?.setup)continue;
    const version=setupVersion(rec.setup),name=nameOf(row);
    const active=!selected||selected===name;
    let evidence:Evidence|undefined,last:Trial|undefined;
    for(const trial of rec.attempts){
      if(trial.version!==version||trial.day>today)continue;
      last??=trial; // newest first, including attempts after the displayed period
      if(!first||trial.day<first)first=trial.day;
      if(trial.day>latest)latest=trial.day;
      if(trial.day<dates[0]&&trial.day>older)older=trial.day;
      const i=index.get(trial.day);
      if(i===undefined)continue;
      const topic:Topic=groups.get(name)??{name,prior:empty(),recent:empty(),misses:[]};
      groups.set(name,topic);
      const half=i<buckets.length/2?topic.prior:topic.recent;
      for(const c of active?[half,buckets[i],all]:[half]){
        c.total++;
        if(trial.rating==="独立完成")c.alone++;
      }
      if(trial.rating!=="独立完成"){
        if(!evidence){
          evidence={row,last,miss:trial,count:0};
          topic.misses.push(evidence);
          if(active)misses.push(evidence);
        }
        evidence.count++;
      }
    }
    if(active&&rec.total>rec.attempts.length)truncated=true;
  }
  const topics=[...groups.values()].sort((a,b)=>b.misses.length-a.misses.length||b.recent.total-a.recent.total);
  const retry=(e:Evidence)=>e.last.rating!=="独立完成";
  misses.sort((a,b)=>Number(retry(b))-Number(retry(a))||b.count-a.count||b.miss.day.localeCompare(a.miss.day));
  const keys=misses.filter(e=>retry(e)&&!e.row.draft).map(e=>e.row.key);
  return {buckets,topics,misses,keys,all,first,latest,older,truncated};
}
