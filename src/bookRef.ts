import type {StudyDocument} from "./studyPages";
import type {Entry} from "./model";
export type Area={x:number;y:number;w:number;h:number};
export type BookRef={id:string;page:number;y:number;term:string;label?:string;area?:Area;anchor?:string};
export function validArea(box:Area){
  const {x,y,w,h}=box;
  return [x,y,w,h].every(Number.isFinite)&&x>=0&&y>=0&&w>0&&h>0&&x+w<=1.000001&&y+h<=1.000001;
}
export function readBookRef(raw:unknown):BookRef|undefined{
  if(!raw||typeof raw!=="object")return;
  const {id,page,y,term,label,area,anchor}=raw as BookRef;
  const located=typeof anchor==="string"&&anchor.length<100&&/^(?:photo:[a-f0-9-]{36}|[a-z0-9-]+\.\d+\.\d+)$/.test(anchor);
  if(label!==undefined&&(typeof label!=="string"||label.length>320))return;
  if(area!==undefined&&(!area||!validArea(area)))return;
  if(typeof id==="string"&&/^[a-f0-9]{64}$/.test(id)&&Number.isInteger(page)&&page>0&&page<=50000&&
      Number.isFinite(y)&&y>=0&&y<=1&&typeof term==="string"&&term.length<=100)return {id,page,y,term,
        ...(label?{label}:{}),...(located?{anchor}:{}),...(area?{area:{x:area.x,y:area.y,w:area.w,h:area.h}}:{})};
}
// Old notes keep their single reference until the next excerpt is appended.
export function sources(doc?:StudyDocument){
  const list=Array.isArray(doc?.bookRefs)&&doc.bookRefs.length?doc.bookRefs:[doc?.bookRef];
  return list.map(readBookRef).filter((v):v is BookRef=>!!v);
}
export function sourceKey(ref:BookRef){
  return JSON.stringify([ref.id,ref.page,ref.area??ref.term]);
}
export function uniqueBookRefs(input:BookRef[]){
  const refs=new Map<string,BookRef>();
  for(const raw of input){
    const ref=readBookRef(raw);
    if(ref&&!refs.has(sourceKey(ref)))refs.set(sourceKey(ref),ref);
  }
  return refs.size?[...refs.values()]:undefined;
}
export function bookLinks(notes:Entry[],id:string){
  const result=new Map<number,{entry:Entry;ref:BookRef}[]>();
  for(const entry of notes){
    if(entry.kind!=="知识笔记"||!entry.id)continue;
    for(const ref of sources(entry.document)){
      if(ref.id!==id)continue;
      const existing=result.get(ref.page)??[];
      existing.push({entry,ref});result.set(ref.page,existing);
    }
  }
  return result;
}
