import {matchesMode,ordered,type MasteryRow,type Mode} from "./mastery.ts";

export const phases=["待巩固","待复验","连续独立"] as const;
export type Phase=typeof phases[number]|"";

// The month selects historical events only. Progress always uses the whole current version.
export function mistakesOf(row:MasteryRow,month:string){
  return row.history.filter(t=>t.rating!=="独立完成"&&(!month||t.day.slice(0,7)===month));
}
export function reviewList(rows:MasteryRow[],today:string,mode:Mode,month:string,phase:Phase,search:string){
  const term=search.trim().toLowerCase();
  const history=mode==="历史错题";
  const counts={待巩固:0,待复验:0,连续独立:0};
  const matches=[];
  let total=0;
  for(const row of rows){
    if(!matchesMode(row,mode,today))continue;
    if(history){
      if(month&&!mistakesOf(row,month).length)continue;
      total++;
      if(row.retry)counts.待巩固++;
      else if(row.stable)counts.连续独立++;
      else counts.待复验++;
      if(phase&&row.status!==phase)continue;
    }
    if(term&&![row.topic,row.name,row.year,row.setup?.question,row.setup?.number].some(s=>s?.toLowerCase().includes(term))
      &&!mistakesOf(row,history?month:"").some(t=>t.cause?.toLowerCase().includes(term)))continue;
    matches.push(row);
  }
  return {candidates:ordered(matches),counts,total};
}
