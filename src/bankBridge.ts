import {blankProblem,blankBank,figures,references,savedDraft,withFigures,type BankDraft} from "./questionBank.ts";
import {type Target} from "./bankCorrections.ts";
import type {ClipPart} from "./bookExcerpt.ts";
import {newKnowledgeNote} from "./noteTree.ts";
import {encodeNote} from "./noteFormat.ts";
import {photoBlock} from "./richBlocks.ts";
import {path,type Stroke} from "./ink.ts";
import type {TrialDraft} from "./bookPractice.ts";

// Only the chosen source clips. Do not copy the book, annotations, note or solution.
export function addBookProblem(draft:BankDraft|undefined,parts:ClipPart[],topic:string){
  if(!parts.length||parts.length>10)throw Error("一次可选 1 到 10 段教材内容。");
  const current=draft??{bank:{...blankBank(),title:"教材选题"},pending:[],answers:"",volume:""};
  const images=parts.flatMap(p=>p.originalImage||p.image?[p.originalImage||p.image!]:[]);
  const question=parts.map(p=>p.text.trim()).filter(Boolean).join("\n\n");
  if(!images.length&&!question)throw Error("请先框选题图或填写题干。");
  if(question.length>6000)throw Error("合并后的题干超过 6000 字，请缩短摘录。");
  const refs=parts.map(p=>p.ref);
  const item=withFigures({...blankProblem(),question,topic:topic.trim().slice(0,60),
    volume:current.volume?.trim()||undefined,source:refs[0],extraRefs:refs.length>1?refs.slice(1):undefined},images);
  return savedDraft({...current,bank:{...current.bank,questions:[...current.bank.questions,item]}});
}

function handwriting(page:Stroke[]){
  const canvas=document.createElement("canvas");canvas.width=1000;canvas.height=760;
  const ctx=canvas.getContext("2d")!;
  ctx.fillStyle="#fff";ctx.fillRect(0,0,1000,760);
  ctx.lineCap="round";ctx.lineJoin="round";
  for(const line of page){
    ctx.lineWidth=line.marker?20:3;ctx.globalAlpha=line.marker?.4:1;
    ctx.strokeStyle=line.color;ctx.stroke(new Path2D(path(line.points,.76)));
  }
  return canvas.toDataURL("image/png");
}
// External questions are quoted text. Avoid importing live widgets or remote images.
function quote(value:string){
  return value.trim().replace(/\r\n?/g,"\n").replace(/[\x60~]{3,}/g,v=>v.split("").join("\u200b"))
    .replaceAll("<","&lt;").replaceAll("[","\\[").replaceAll("!\\[","\\!\\[")
    .split("\n").map(s=>"> "+s).join("\n");
}
export function problemNote(day:string,title:string,target:Target,trial:TrialDraft,includeWork:boolean){
  const {q,edition}=target;
  const base=newKnowledgeNote(day,"题库复盘");
  const assets:Record<string,string>={};
  function photo(src:string,alt:string){
    const id=crypto.randomUUID();
    assets[id]=src;
    return photoBlock({id,width:100,position:50,alt,caption:""});
  }
  const text=[quote(title+" · 第 "+edition+" 版"),"### 题目",q.question&&quote(q.question),
    ...figures(q).map((src,i)=>photo(src,"题图 "+(i+1))),
    q.hint&&"### 提示\n\n"+quote(q.hint),
    q.answer&&"### 参考答案与解析\n\n"+quote(q.answer),
    includeWork&&trial.work.trim()&&"### 我的作答\n\n"+quote(trial.work),
    ...(includeWork?trial.ink??[]:[]).flatMap((page,i)=>page.length?[photo(handwriting(page),"我的演算 "+(i+1))]:[]),
    includeWork&&trial.cause.trim()&&"### 错因与提醒\n\n"+quote(trial.cause)
  ].filter(Boolean).join("\n\n");
  const tags=["题库复盘",q.topic.trim().slice(0,30)].filter(Boolean);
  const entry={...base,text,document:{...base.document,title:title.slice(0,100),
    tags:[...new Set(tags)],assets,bookRefs:references(q)}};
  encodeNote(entry);
  return entry;
}
