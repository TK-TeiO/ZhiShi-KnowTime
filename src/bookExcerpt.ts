import {newKnowledgeNote,sectionPath} from "./noteTree.ts";
import {sources,sourceKey,type BookRef} from "./bookRef.ts";
import {photoBlock} from "./richBlocks.ts";
import {supplementLayout,encodeNote} from "./noteFormat.ts";
import type {Entry} from "./model";
import {paragraphPositions} from "./notePositions.ts";

export type ClipPart={ref:BookRef;text:string;image?:string;originalImage?:string};
export const exerciseTags=["真题","练习题","错题"];
export type BookExcerpt=ClipPart&{parts?:ClipPart[];title:string;section:string;comment:string;exercise?:string};

export function excerptTitle(text:string,chapter:string,page:number){
  const line=text.split("\n").map(v=>v.trim()).find(v=>v.length>1&&v.length<=50&&!/^[\d\s/.-]+$/.test(v));
  return (line||chapter||text.trim().split("\n")[0]||"第 "+page+" 页摘录").slice(0,60);
}

export function makeExcerpt(day:string,clip:BookExcerpt,parent?:Entry){
  const base=parent??newKnowledgeNote(day,sectionPath(clip.section)||"教材摘录");
  const old=base.document;
  if(!old||base.kind!=="知识笔记")throw Error("这篇笔记无法追加，请选择另一篇。");
  const refs=sources(old);
  const assets={...old.assets};
  const parts=clip.parts??[clip];
  if(!parts.length||parts.length>10)throw Error("每次可合并 1 到 10 段摘录。");
  const sections=parts.map(({ref,text,image})=>{
    if(!image&&!text.trim())throw Error("请框选原图或填写摘录。");
    const id=crypto.randomUUID();
    if(image)assets[id]=image;
    const photo=image?photoBlock({id,width:100,position:50,alt:clip.title,caption:""}):"";
    const rows=text.trim().split("\n");
    if(rows.length>1&&rows[0].trim()===clip.title)rows.shift();
    const quote=text.trim()?rows.map(s=>"> "+s).join("\n"):"";
    return {ref,anchor:image?"photo:"+id:undefined,quote,body:[photo,quote].filter(Boolean).join("\n\n")};
  });
  const body=[...sections.map(s=>s.body),clip.comment.trim()?"**我的理解**\n\n"+clip.comment.trim():""].filter(Boolean).join("\n\n");
  const heading="### "+clip.title;
  const text=parent?[base.text,heading,body].filter(Boolean).join("\n\n"):body;
  const layout=parent?supplementLayout(text,old.layout,heading):undefined;
  const positions=paragraphPositions(text,layout);
  for(const section of sections){
    const {ref,quote}=section;
    if(refs.some(r=>sourceKey(r)===sourceKey(ref)))continue;
    const key=section.anchor?undefined:paragraphPositions(quote)[0]?.key;
    // Ambiguous paragraphs fall back to opening the note, never guess a match.
    const anchor=section.anchor??positions.find(p=>p.key===key)?.key;
    refs.push({...ref,anchor});
  }
  const result={...base,text,document:{...old,bookRef:undefined,bookRefs:refs,
    ...(!parent&&clip.exercise&&exerciseTags.includes(clip.exercise)?{tags:[clip.exercise]}:{}),
    title:parent?old.title:clip.title,layout,assets:sections.some(s=>s.anchor)?assets:old.assets}};
  // Reuse the native image and note size limits, including for direct appends.
  encodeNote(result);
  return result;
}
