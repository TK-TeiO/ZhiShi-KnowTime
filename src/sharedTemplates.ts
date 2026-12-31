import {date, uid, type Data, type Entry, type Item} from "./model.ts";
import {importItems, importLimit, rowError} from "./planImportModel.ts";
import {localOnly, staticText} from "./excerpts.ts";
import {encodeNote, image, parseBody} from "./noteFormat.ts";
import {newKnowledgeNote} from "./noteTree.ts";
import {photoBlock, photoSummary} from "./richBlocks.ts";
import {checkSecrets} from "./quickIntake.ts";
import {limit} from "./questionBank.ts";
import {decodePicture} from "./bankImages.ts";

const header={format:"zhishi-template", version:1} as const;
type Task={name:string;level:number;target:number};
type Head=typeof header & {title:string};
export type SharedTemplate=Head & (
  {kind:"plan";target:number;rows:Task[]} |
  {kind:"note";text:string;pictures:string[]}
);
export const maxPictures=24;

function check(ok:unknown,reason="文件内容不完整，请使用知时导出的计划书或笔记分享文件。"):asserts ok{
  if(!ok)throw Error(reason);
}
function fields(o:unknown,keys:string[]):asserts o is Record<string,unknown>{
  check(o && typeof o==="object" && !Array.isArray(o) &&
    Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k)));
}
function checkSize(raw:string){
  check(raw.length<=limit && new TextEncoder().encode(raw).length<=limit,"分享文件不能超过 16 MiB，请缩小范围或减少配图。");
}
function publicText(value:unknown,max:number,multiline=false){
  check(typeof value==="string" && value.trim() && value.length<=max,"请填写内容，并控制在 "+max+" 个字符以内。");
  check(!/[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(value) &&
    (multiline||!/[\r\n]/.test(value)),"请移除不可见控制字符或标题中的换行。");
  try{checkSecrets(value)}catch{throw Error("疑似含密钥或密码，请先从分享内容中移除。")}
  check(!/(?:\bfile:\/|[a-z]:\\[^\s\\]+\\|\\\\[^\\\s]+\\|zhishi:\/\/)/i.test(value),"请先移除本机路径或库内链接。");
  return value.trim();
}
function minutes(n:unknown){
  check(typeof n==="number" && Number.isInteger(n) && n>=0 && n<=9999999,"目标时长应为 0 至 9999999 之间的整数分钟。");
  return n;
}
function readTemplate(source:unknown):SharedTemplate{
  const base=["format","version","kind","title"];
  const kind=(source as {kind?:unknown}|null)?.kind;
  check(kind==="plan"||kind==="note");
  fields(source,[...base,...(kind==="plan"?["target","rows"]:["text","pictures"])]);
  const v=source;
  check(v.format===header.format && v.version===header.version,"当前版本无法读取此分享文件。");
  const title=publicText(v.title,v.kind==="plan"?120:240);
  if(v.kind==="plan"){
    check(Array.isArray(v.rows) && v.rows.length<=importLimit,"一次最多分享 "+importLimit+" 项任务，请选择较小的任务分支。");
    let nextLevel=0;
    const rows=v.rows.map(r=>{
      fields(r,["name","target","level"]);
      const {level}=r;
      check(typeof level==="number" && Number.isInteger(level) && level>=0 && level<=nextLevel,"请检查任务层级。");
      nextLevel=level+1;
      const target=minutes(r.target),name=publicText(r.name,120);
      const issue=rowError({id:"",level,name,minutes:String(target),due:""});
      check(!issue,issue);
      return {level,name,target};
    });
    const target=minutes(v.target);
    check(rows.length || target,"这份计划书没有任务或目标时长，请先添加内容。");
    return {...header,kind:"plan",title,target,rows};
  }
  check(Array.isArray(v.pictures) && v.pictures.length<=maxPictures,"一次最多分享 "+maxPictures+" 张配图。");
  const pictures=v.pictures.map(s=>{
    check(typeof s==="string" && s.length<=2_800_000 && image(s),"请使用较小的 PNG 配图。");
    return s;
  });
  const text=publicText(v.text,1_900_000,true);
  check(!/zhishi-(?:image|demo|program|diagram|widget)\b/i.test(text) &&
    !parseBody(text).clips.length && staticText(text)===text,
    "请移除交互组件、外部图片或带参数的链接，配图请单独选择。");
  return {...header,kind:"note",title,text,pictures};
}

export function parseTemplate(raw:string){
  checkSize(raw);
  let source:unknown;
  try{source=JSON.parse(raw.replace(/^\uFEFF/,""))}catch{throw Error("分享文件无法解析，请重新获取完整文件。")}
  return readTemplate(source);
}
export function templateFile(value:SharedTemplate){
  const raw=JSON.stringify(readTemplate(value));
  checkSize(raw);
  return raw;
}
export async function verifyTemplateImages(value:SharedTemplate){
  if(value.kind!=="note")return;
  for(const [i,png] of value.pictures.entries()){
    try{await decodePicture(png)}
    catch{throw Error("第 "+(i+1)+" 张笔记配图损坏、含附加信息或超出尺寸限制。")}
  }
}

// Only names, tree depth and time targets are portable. A selected subtree
// becomes a new plan, without parent names, dates, schedules or completion.
export function sharePlan(items:Item[],root:Item,title:string){
  const children=new Map<string,Item[]>();
  for(const item of items){
    const siblings=children.get(item.parent)??[];
    siblings.push(item);
    children.set(item.parent,siblings);
  }
  const seen=new Set<string>([root.id]),rows:Task[]=[];
  function visit(id:string,level:number){
    for(const item of children.get(id)??[]){
      check(!seen.has(item.id),"计划书包含重复任务，请检查任务层级。");
      check(rows.length<importLimit,"一次最多分享 "+importLimit+" 项任务，请选择较小的任务分支。");
      seen.add(item.id);
      rows.push({level,name:item.name,target:item.target});
      visit(item.id,level+1);
    }
  }
  visit(root.id,0);
  return readTemplate({...header,kind:"plan",title,target:root.target,rows});
}
export const shareableNote=(n:Entry)=>n.kind==="知识笔记" && !localOnly(n);
export function draftText(text:string){
  return staticText(photoSummary(text).replace(/^([~\x60]{3,})[ \t]*zhishi-[^\n]*\n[\s\S]*?^\1[ \t]*$/gim,"〔已省略互动内容〕"));
}
export function shareNote(note:Entry,title:string,text:string,pictures:string[]){
  check(shareableNote(note),"仅支持分享普通知识笔记。");
  const value=readTemplate({...header,kind:"note",title,text,pictures});
  if(pictures.length)checkSize(JSON.stringify(value));
  return value;
}
function freeTitle(base:string,used:Set<string>,max:number){
  if(!used.has(base))return base;
  for(let i=1;;i++){
    const suffix="（副本"+(i===1?"":i)+"）";
    const name=base.slice(0,max-suffix.length)+suffix;
    if(!used.has(name))return name;
  }
}

// Only undo a suffix created by this importer. Never guess from a user's title.
export function planTitle(item:Item){
  const original=item.sharedPlanTitle;
  const suffix=item.name.match(/（副本(?:[2-9]|[1-9]\d+)?）$/)?.[0];
  return original && suffix && original.slice(0,120-suffix.length)+suffix===item.name
    ? original : item.name;
}

export function templatePatch(d:Data,value:SharedTemplate):Partial<Data>{
  const t=parseTemplate(templateFile(value));
  if(t.kind==="plan"){
    const name=freeTitle(t.title,new Set(d.items.filter(i=>!i.parent).map(i=>i.name)),120);
    const root:Item={id:uid(),name,parent:"",target:t.target,due:"",done:false};
    if(name!==t.title)root.sharedPlanTitle=t.title;
    const rows=t.rows.map(r=>({id:uid(),name:r.name,level:r.level,minutes:String(r.target),due:""}));
    return {items:[...d.items,root,...(rows.length?importItems(rows,root.id):[])]};
  }
  const note=newKnowledgeNote(date(),"共享笔记");
  note.id=uid();
  note.document.title=freeTitle(t.title,new Set(d.notes.map(n=>n.document?.title??"")),240);
  note.text=t.text;
  for(const [index,png] of t.pictures.entries()){
    const id=uid();
    (note.document.assets??={})[id]=png;
    note.text+="\n\n"+photoBlock({id,width:80,position:50,alt:"",caption:"配图 "+(index+1)});
  }
  const portable=JSON.parse(encodeNote(note));
  check(Object.keys(portable.assets??{}).length===t.pictures.length,"笔记配图无法插入，请检查正文中未关闭的代码块。");
  return {notes:[note,...d.notes]};
}
