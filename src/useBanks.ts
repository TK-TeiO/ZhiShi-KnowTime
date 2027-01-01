import {useEffect,useState,type RefObject} from "react";
import type {Data} from "./model";
import type {Bank,BankEntry,BankIndex} from "./questionBank";
import {bankSource,indexer,openBank,searchBank} from "./bankStorage";

export function useBankDirectory(enabled:boolean,ref:RefObject<Data>,set:(d:Data)=>void){
  const [error,fail]=useState(""),[attempt,retry]=useState(0);
  useEffect(()=>{
    if(!enabled)return;
    const pending=ref.current.questionBanks?.filter((b):b is BankIndex=>"indexed" in b&&!!b.pending);
    if(!pending?.length)return;
    let cancelled=false;
    const job=indexer();
    async function run(){
      fail("");
      for(const item of pending!){
        if(cancelled)break;
        try{
          if(!ref.current.questionBanks?.includes(item))continue;
          const summary=await job.build(item,()=>!cancelled&&!!ref.current.questionBanks?.includes(item));
          const list=ref.current.questionBanks;
          if(cancelled||!list?.includes(item))continue;
          // Runtime projections are not edits and should never trigger an auto-save.
          ref.current={...ref.current,questionBanks:list.map(x=>x===item?summary:x)};
          set(ref.current);
        }catch(e){
          if(!cancelled&&ref.current.questionBanks?.includes(item))fail(item.title+" · "+String(e));
        }
      }
    }
    void run().finally(()=>job.close());
    return ()=>{cancelled=true;job.close()};
  },[enabled,attempt,ref,set]);
  return {error,retry:()=>retry(n=>n+1)};
}

// Resolve only the active bank. Selecting a different row invalidates the
// subscriber; an older promise cannot put the wrong questions on screen.
export function useBank(entry?:BankEntry){
  const source=entry&&"indexed" in entry?bankSource(entry):entry;
  const [state,show]=useState<{entry:BankEntry;bank?:Bank;error?:string}>();
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    if(!entry||!("indexed" in entry)){show(undefined);return}
    let live=true;
    show(old=>old?.entry===source&&old?.bank?old:undefined);
    void openBank(entry).then(bank=>{if(live)show({entry:source!,bank})},e=>{if(live)show({entry:source!,error:String(e)})});
    return ()=>{live=false};
  },[entry,source,attempt]);
  const current=state?.entry===source?state:undefined;
  const bank=entry&&"indexed" in entry?current?.bank:entry;
  return {bank,loading:!!entry&&!bank,error:current?.error,retry:()=>retry(n=>n+1)};
}

export function useBankSearch(banks:BankEntry[]|undefined,enabled:boolean){
  const [state,set]=useState<{banks:BankEntry[];terms:Map<string,string>;error:boolean}>();
  useEffect(()=>{
    if(!enabled||!banks){set(undefined);return}
    let live=true;
    const read=async()=>{
      const terms=new Map<string,string>();
      let error=false;
      for(const b of banks){
        if(!live)return;
        if("indexed" in b&&!b.pending)try{
          for(const [key,text] of await searchBank(b))terms.set(key,text);
        }catch{error=true}
      }
      if(live)set({banks,terms,error});
    };
    void read();
    return ()=>{live=false};
  },[banks,enabled]);
  return enabled&&state?.banks===banks?state:undefined;
}
