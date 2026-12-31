import {bankFile,blankBank,parseBank,savedBank,type Bank} from "./questionBank.ts";
import {volumeIdentity} from "./bankCorrections.ts";

export function volumeList(bank:Bank){
  const counts=new Map<string,{name:string;total:number;answered:number;images:number}>();
  for(const q of bank.questions){
    const name=q.volume??"";
    const row=counts.get(name)??{name,total:0,answered:0,images:0};
    row.total++;if(q.answer.trim())row.answered++;if(q.picture)row.images+=1+(q.extras?.length??0);
    counts.set(name,row);
  }
  return [...counts.values()];
}

// An independently installable volume must never overwrite its parent.
// Keep the same identity across subsequent exports of the same named volume.
export function extractVolume(bank:Bank,name:string):Bank{
  const label=name||"未分卷";
  return savedBank({...bank,previous:undefined,id:volumeIdentity(bank.id,name),
    title:bank.title.slice(0,97-label.length)+" · "+label,revisionNote:undefined,
    year:name.match(/(?:19|20)\d{2}/)?.[0]??bank.year,
    questions:bank.questions.filter(q=>(q.volume??"")===name)});
}

// Copy public fields only. An anthology and its sources have independent learning histories.
export function collectVolumes(banks:Bank[]):Bank{
  if(banks.length<2)throw Error("请至少选择两份题库。");
  if(new Set(banks.map(b=>b.id)).size!==banks.length)throw Error("请只选同一题库的一个版本。");
  if(banks.reduce((n,b)=>n+b.questions.length,0)>1000)throw Error("题目超过 1000 道，请分成几套合订。");
  const result=blankBank(),used=new Set<string>();
  result.title="试卷合订本";
  const authors=[...new Set(banks.map(b=>b.author.trim()).filter(Boolean))].join("、");
  if(authors.length<=60)result.author=authors;
  for(const item of banks){
    const b=parseBank(bankFile(item));
    const labels=new Map<string,string>();
    for(const q of b.questions){
      const volume=q.volume??"";
      if(!labels.has(volume)){
        const base=[b.year&&!b.title.includes(b.year)?b.year:"",b.title.trim(),volume].filter(Boolean).join(" · ");
        let name=base.slice(0,60).trim(),i=2;
        while(used.has(name))name=base.slice(0,52)+" ("+(i++)+")";
        used.add(name);labels.set(volume,name);
      }
      result.questions.push({...q,id:crypto.randomUUID(),volume:labels.get(volume)});
    }
  }
  return savedBank(result);
}
