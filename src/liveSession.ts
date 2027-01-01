import { safeMemo } from "./petMemory.ts";

const privateRequest=/别记|不要记|不用记|不要保存|不要回忆|别用记忆|忘掉|忘了这/;
const milestone=/这局|这把|开局|打算|准备|策略|约好|咱们|一定要|我要|目标|决定|留给|第.{1,4}(关|次|局)|翻盘|赢了|输了|通关|失败|击败|拿下|守住|阵容|撤退|险胜|团灭|紧张|开心|难过/;
const plain=(s:string)=>s.replace(/\s+/gu," ").trim();
const usable=(s:string)=>!privateRequest.test(s)&&safeMemo(s)&&!/[【】\[\]]/u.test(s);

export function spokenText(raw:string){
  const text=plain(raw.replace(/^\[搭话\]\s*/u,""));
  return usable(text)&&!/[{}\\\x60]|[A-Za-z0-9_-]{18,}/.test(text)?text:"";
}

type Event={at:number;text:string;weight:number};
type Turn={at:number;question:string;answer:string};
function matches(text:string,query:string){
  const terms=new Set(query.toLowerCase().match(/[a-z0-9]+/gu));
  const pairs=new Set(Array.from(query.matchAll(/(?=([\p{Script=Han}]{2}))/gu),m=>m[1]));
  return [...pairs,...Array.from(terms).filter(t=>t.length>1)].filter(w=>text.toLowerCase().includes(w)).length;
}

// One instance per capture. Neither layer is serialized or copied to the pet book.
export class SessionHistory {
  private recent:Turn[]=[];
  private events:Event[]=[];
  private generation=0;
  private now:()=>number;
  private start:number;
  enabled=true;
  constructor(now=()=>performance.now()){
    this.now=now; this.start=now();
  }
  clear(){
    this.generation++;this.recent=[];this.events=[];
  }
  setEnabled(on:boolean){
    if(on!==this.enabled){this.clear();this.enabled=on;}
  }
  view(){
    const cutoff=this.now()-600000;
    this.recent=this.recent.filter(t=>t.at>=cutoff);
    return {recent:this.recent,events:this.events,start:this.start};
  }
  private context(query:string){
    const {recent,events}=this.view();
    // Always preserve the last two turns. Fill two more slots by topic, then recency.
    const older=recent.slice(0,-2).map(t=>({t,score:matches(t.question+" "+t.answer,query)}))
      .sort((a,b)=>b.score-a.score||b.t.at-a.t.at).slice(0,2).map(x=>x.t);
    const turns=[...older,...recent.slice(-2)].sort((a,b)=>a.at-b.at);
    const pool=events.filter(e=>!turns.some(t=>t.at===e.at&&(e.text.startsWith("你说 · ")||e.text.startsWith("桌宠 · "))));
    const important=pool.slice(0,-1).map(e=>({e,score:matches(e.text,query)*10+e.weight}))
      .sort((a,b)=>b.score-a.score||b.e.at-a.e.at).slice(0,3).map(x=>x.e);
    const chosen=[...important,...pool.slice(-1)].sort((a,b)=>a.at-b.at);
    const data=[
      ...chosen.map(e=>"本场 "+Math.floor((e.at-this.start)/60000)+" 分 · "+e.text),
      ...turns.map(t=>(t.question?"你："+t.question+"　":"")+"桌宠："+t.answer),
    ];
    return data.join("\n");
  }
  begin(raw:string){
    const question=plain(raw);
    const id=this.generation;
    const allowed=this.enabled&&(!question||usable(question));
    let saved=false;
    return {
      context:allowed?this.context(question):"",
      valid:()=>this.generation===id,
      save:(rawAnswer:string,fact?:string)=>{
        if(saved||!allowed||id!==this.generation||rawAnswer==="[略过]")return;
        saved=true;
        const answer=plain(rawAnswer.replace(/^\[搭话\]\s*/u,""));
        const at=this.now();
        if(answer!=="[记下]"){
          if(!usable(answer))return;
          this.recent.push({at,question,answer});
          this.recent=this.recent.slice(-48);
        }
        // Reuse the accepted response's structured fact, or extract a short
        // milestone locally. Keep the speaker visible to avoid inventing facts.
        const line=(s:string)=>s.split(/(?<=[。！？!])/u).find(p=>milestone.test(p)&&!/[?？]/.test(p));
        const q=line(question), a=line(answer);
        const text=fact&&usable(fact)?"观察 · "+fact:q?"你说 · "+q:a?"桌宠 · "+a:"";
        if(!text||this.events.slice(-4).some(e=>e.text===text.slice(0,72)))return;
        this.events.push({at,text:text.slice(0,72),weight:/开局|打算|目标|决定|约好|通关|翻盘/.test(text)?3:1});
        if(this.events.length>80){
          const i=this.events.findIndex(e=>e.weight===1);
          this.events.splice(i<0?0:i,1);
        }
      },
    };
  }
}
