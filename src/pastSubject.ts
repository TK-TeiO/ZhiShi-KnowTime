import type {Bank} from "./questionBank.ts";

export const subjects:Record<string,string>={english1:"英语一",english2:"英语二",politics:"政治",math1:"数学一",math2:"数学二",cs408:"408 计算机"};
export const annualId=(subject:string,year:number)=>"upstream-"+subject+"-"+year;

export function subjectOf(bank:Pick<Bank,"id">){
  const match=/^upstream-([a-z0-9]+)-(\d{4})$/.exec(bank.id);
  return match&&Object.hasOwn(subjects,match[1])?match[1]:"";
}
export function subjectYears(subject:string,all:number[],banks:Pick<Bank,"id">[]){
  const existing=new Set(banks.map(b=>b.id));
  return all.filter(y=>!existing.has(annualId(subject,y)));
}
// Only add missing annual records. Never replace edited copies or lose their history.
export function addSubject<T extends Pick<Bank,"id">>(current:T[],prepared:Bank[],busy:(id:string)=>boolean){
  const seen=new Set(current.map(b=>b.id));
  const subject=prepared.length&&subjectOf(prepared[0]);
  if(!subject)throw Error("没有可安装的真题。");
  for(const bank of prepared){
    if(subjectOf(bank)!==subject||seen.has(bank.id))throw Error("题库列表有变化，请返回重新选择科目。");
    if(busy(bank.id))throw Error(bank.title+" 仍有草稿或未结束的模拟，请先处理。");
    seen.add(bank.id);
  }
  return [...prepared,...current];
}
