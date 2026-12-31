import type {Batch, Problem} from "./questionBank.ts";
import {bodyText} from "./bankImport.ts";

// Materialize once. Preview, request and progress must use the same indices and text.
export function workList(batches:Batch[],selected?:readonly number[]){
  const allow=selected&&new Set(selected);
  return batches.flatMap((b,index)=>b.done||allow&&!allow.has(index)?[]:[{index,raw:bodyText(b)}]);
}
// A late retry goes before the next processed batch in the same volume. Do not move
// hand-entered questions, or use a continuation attached to an earlier row as an anchor.
export function insertBatch(qs:Problem[],batches:Batch[],index:number,items:Problem[]){
  const volume=batches[index].volume?.trim()||"";
  let at=qs.length;
  for(let i=index+1;i<batches.length;i++){
    const b=batches[i];
    if(!b.done||!b.links?.length||(b.volume?.trim()||"")!==volume)continue;
    const ids=new Set(b.links.filter(l=>l.row!==0||b.edge!=="question"&&b.edge!=="answer").map(l=>l.id));
    const pos=qs.findIndex(q=>ids.has(q.id)&&(q.volume?.trim()||"")===volume);
    if(pos>=0){at=pos;break}
  }
  qs.splice(at,0,...items);
  return at;
}
