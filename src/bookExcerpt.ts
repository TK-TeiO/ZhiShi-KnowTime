import {newKnowledgeNote,sectionPath} from "./noteTree.ts";
import {sources,sourceKey,type BookRef} from "./bookRef.ts";
import {photoBlock} from "./richBlocks.ts";
import {supplementLayout,encodeNote} from "./noteFormat.ts";
import type {Entry} from "./model";

export type BookExcerpt={ref:BookRef;title:string;section:string;text:string;image?:string;comment:string};

export function excerptTitle(text:string,chapter:string,page:number){
  const line=text.split("\n").map(v=>v.trim()).find(v=>v.length>1&&v.length<=50&&!/^[\d\s/.-]+$/.test(v));
  return (line||chapter||text.trim().split("\n")[0]||"第 "+page+" 页摘录").slice(0,60);
}

export function makeExcerpt(day:string,clip:BookExcerpt,parent?:Entry){
  const base=parent??newKnowledgeNote(day,sectionPath(clip.section)||"教材摘录");
  const old=base.document;
  if(!old||base.kind!=="知识笔记")throw Error("这篇笔记无法追加，请选择另一篇。");
  const refs=sources(old);
  if(!refs.some(r=>sourceKey(r)===sourceKey(clip.ref)))refs.push(clip.ref);
  const id=crypto.randomUUID();
  const photo=clip.image?photoBlock({id,width:100,position:50,alt:clip.title,caption:""}):"";
  const rows=clip.text.trim().split("\n");
  if(rows.length>1&&rows[0].trim()===clip.title)rows.shift();
  const quote=rows.map(s=>"> "+s).join("\n");
  const body=[photo,clip.text.trim()?quote:"",clip.comment.trim()?"**我的理解**\n\n"+clip.comment.trim():""].filter(Boolean).join("\n\n");
  if(!photo&&!clip.text.trim())throw Error("请框选原图或填写摘录。");
  const heading="### "+clip.title;
  const text=parent?[base.text,heading,body].filter(Boolean).join("\n\n"):body;
  const result={...base,text,document:{...old,bookRef:undefined,bookRefs:refs,
    title:parent?old.title:clip.title,layout:parent?supplementLayout(text,old.layout,heading):undefined,
    assets:clip.image?{...old.assets,[id]:clip.image}:old.assets}};
  // Reuse the native image and note size limits, including for direct appends.
  encodeNote(result);
  return result;
}
