import {call,type Data} from "./model.ts";
import {savedBank,summarizeBank,openIndexed,type Bank,type BankEntry,type BankIndex} from "./questionBank.ts";

export function bankSnapshot(banks:BankEntry[],prior:BankEntry[]|undefined,revision:number){
  if(banks===prior)return {reuseRevision:revision};
  const unchanged=new Set(prior);
  return {reuseRevision:revision,items:banks.map(b=>{
    if("indexed" in b||unchanged.has(b))return {reuseId:b.id};
    return {bank:b,index:summarizeBank(b),search:b.questions.map(q=>q.question)};
  })};
}

let revision=()=>0;
export function bindBankRevision(get:()=>number){revision=get}
const decoder=new TextDecoder("utf-8",{fatal:true});
// A clock or note save can advance the shared revision during a read.
// A conflict with a different window must still fail rather than adopting its revision.
async function readBytes(entry:BankIndex,search=false){
  const rev=revision();
  const read=(r:number)=>call<ArrayBuffer>(search?"bank_search_text":"load_bank",
    {id:entry.id,revision:r,indexed:!entry.pending});
  try{return await read(rev)}catch(e){
    if(rev===revision())throw e;
    return read(revision());
  }
}

type IndexResult={summary:BankIndex;search:string[];error?:string};
export function indexer(){
  const worker=new Worker(new URL("./bankIndexWorker.ts",import.meta.url),{type:"module"});
  return {
    close:()=>worker.terminate(),
    async build(entry:BankIndex,current:()=>boolean){
      performance.mark("bank-index");
      const raw=await readBytes(entry);
      const result=await new Promise<IndexResult>((resolve,reject)=>{
        worker.onmessage=e=>resolve(e.data);
        worker.onerror=()=>reject(Error("题库索引进程未能启动"));
        worker.onmessageerror=()=>reject(Error("题库目录传输失败"));
        worker.postMessage(raw,[raw]);
      });
      if(result.error)throw Error(result.error);
      const {summary,search}=result;
      if(summary.id!==entry.id)throw Error("目录与题库编号不匹配");
      const rev=revision();
      const save=(n:number)=>current()?call("cache_bank",{id:entry.id,revision:n,summary,search}):Promise.reject(Error("题库已变更"));
      try{await save(rev)}catch(e){
        if(revision()===rev)throw e;
        await save(revision());
      }
      // Completing a legacy index does not replace the document. Keep an
      // already open editor or exercise mounted, even while a read is in flight.
      sources.set(summary,entry);
      return summary;
    },
  };
}

const sources=new WeakMap<BankIndex,BankIndex>();
export function bankSource(entry:BankIndex){return sources.get(entry)??entry}
const opened=new Map<BankIndex,Promise<Bank>>();
export function openBank(entry:BankEntry):Promise<Bank>{
  if(!("indexed" in entry))return Promise.resolve(entry);
  const key=bankSource(entry);
  const prior=opened.get(key);
  if(prior){opened.delete(key);opened.set(key,prior);return prior}
  performance.mark("bank-open");
  const pending=readBytes(entry).then(bytes=>{
    const raw=JSON.parse(decoder.decode(bytes));
    const bank=entry.pending?savedBank(raw):openIndexed(entry,raw);
    if(bank.id!==entry.id)throw Error("题库编号不匹配");
    return bank;
  });
  opened.set(key,pending);
  if(opened.size>3)opened.delete(opened.keys().next().value!);
  void pending.catch(()=>{if(opened.get(key)===pending)opened.delete(key)});
  return pending;
}
export async function searchBank(entry:BankIndex){
  const values:unknown=JSON.parse(decoder.decode(await readBytes(entry,true)));
  if(!Array.isArray(values)||values.length!==entry.questions.length||values.some(v=>typeof v!=="string"))
    throw Error("题库搜索目录不完整");
  return entry.questions.map((q,i)=>[q.key,values[i]] as const);
}
export async function completeBanks(data:Data){
  if(!data.questionBanks?.some(b=>"indexed" in b))return data;
  const banks:Bank[]=[];
  for(const entry of data.questionBanks)banks.push(await openBank(entry));
  return {...data,questionBanks:banks};
}
