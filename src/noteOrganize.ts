
import type { Entry } from "./model";
import { normalizeTags, tagKey } from "./answerKnowledge.ts";
import { noteMatches, parseNoteQuery } from "./noteSearch.ts";
import { readableNote, sectionPath } from "./noteTree.ts";

export type Shelf={stars:string[];recent:string[];pinnedTags?:string[]};
export const emptyShelf:Shelf={stars:[],recent:[]};
export type ShelfAction="star"|"visit"|"clear";
export function updateShelf(s:Shelf,action:ShelfAction,id:string){
  if(action==="clear")return {...s,recent:[]};
  if(!id)return s;
  if(action==="star")return {...s,stars:s.stars.includes(id)?s.stars.filter(x=>x!==id):[id,...s.stars]};
  if(s.recent[0]===id)return s;
  return {...s,recent:[id,...s.recent.filter(x=>x!==id)].slice(0,30)};
}

export type ShelfView="all"|"star"|"recent";
export function quickResults(notes:Entry[],s:Shelf,mode:ShelfView,term:string){
  const byId=new Map(notes.filter(n=>n.kind==="知识笔记"&&n.id).map(n=>[n.id,n]));
  const q=parseNoteQuery(term);
  const recent=new Set(s.recent);
  const order=mode==="all"?[...recent,...[...byId.keys()].filter(k=>!recent.has(k))]:
    mode==="star"?s.stars:s.recent;
  const rows=order.flatMap(id=>{
    const n=byId.get(id);
    return n&&(!term.trim()||!noteMatches(n,q).next().done)?[n]:[];
  });
  if(q.text){
    const term=q.text.toLowerCase();
    const rank=(n:Entry)=>{
      const title=readableNote(n).document.title.toLowerCase();
      return title===term?0:title.startsWith(term)?1:title.includes(term)?2:3;
    };
    rows.sort((a,b)=>rank(a)-rank(b));
  }
  return rows;
}

export type BatchEdit={type:"move";path:string}|{type:"merge";sources:string[];label:string};
export type NoteChange={before:Entry;after:Entry};
export function mergeLabels(n:Entry){
  const d=n.document;
  return d?normalizeTags([...(d.tags??[]),...d.pages.flatMap(p=>p.tags??[])]):[];
}

export function planBatch(notes:Entry[],selected:Set<string>,op:BatchEdit){
  const changes:NoteChange[]=[];
  const invalid=(error:string)=>({changes:[] as NoteChange[],error});
  const path=op.type==="move"?sectionPath(op.path):"";
  const sources=new Set(op.type==="merge"?op.sources.map(tagKey):[]);
  const names=op.type==="merge"?normalizeTags([op.label]):[];
  if(op.type==="move" && (op.path.trim()&&!path||path.length>1024||path.split("/").length>64||/[\p{C}]/u.test(path)))
    return invalid("请输入有效的分区路径，最多 64 层、1024 个字符。");
  if(op.type==="merge"){
    if(!sources.size)return invalid("勾选要合并的原标签。");
    if(names.length!==1||op.label.trim().length>40||/\s[#＃]/u.test(op.label))
      return invalid("请填写一个有效的新标签，最多 40 个字符。");
  }
  function merge(labels?:string[]){
    if(!labels?.some(t=>sources.has(tagKey(t))))return labels;
    const next:string[]=[];
    let inserted=false;
    for(const label of labels){
      const key=tagKey(label);
      if(sources.has(key)||key===tagKey(names[0])){
        if(!inserted)next.push(names[0]);
        inserted=true;
      }else next.push(label);
    }
    return next.length===labels.length&&labels.every((t,i)=>t===next[i])?labels:next;
  }
  for(const n of notes){
    if(!selected.has(n.id)||n.kind!=="知识笔记"||!n.id)continue;
    const d=readableNote(n).document;
    if(op.type==="move"){
      if(sectionPath(d.section)!==path)changes.push({before:n,after:{...n,document:{...d,section:path}}});
    }else{
      const tags=merge(d.tags);
      const pages=d.pages.map(p=>{
        const next=merge(p.tags);
        return next===p.tags?p:{...p,tags:next};
      });
      if(tags!==d.tags||pages.some((p,i)=>p!==d.pages[i]))
        changes.push({before:n,after:{...n,document:{...d,...(tags?{tags}:{}),pages}}});
    }
  }
  return {changes,error:changes.length?"":"所选笔记没有需要更改的内容。"};
}

// Only apply the exact entries that were shown in the preview.
export function applyBatch(notes:Entry[],changes:NoteChange[]){
  const pending=new Map(changes.map(c=>[c.before,c.after]));
  if(!pending.size||pending.size!==changes.length)return;
  const next=notes.map(n=>{
    const after=pending.get(n);
    if(!after||n.id!==after.id||n.kind!=="知识笔记"||after.kind!==n.kind)return n;
    pending.delete(n);
    return after;
  });
  if(!pending.size)return next;
}
