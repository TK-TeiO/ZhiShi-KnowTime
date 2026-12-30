import type {ChatBook} from "./conversations.ts";
import type {Entry} from "./model.ts";
import {plainProse} from "./noteProse.ts";
import {richTree} from "./richBlocks.ts";
import {inSection,sectionPath} from "./noteTree.ts";
import {noteDestination,type TagGroup,type TagHit,type TagScope} from "./tagIndex.ts";

type Location={id:string;label:string;kind:"chat"|"note";path:string};
type Found={page?:number;snippet:string;titleOnly?:boolean};
type HitMap=Map<TagHit,Found[]>;

// Keep folder identity separate from the display name. A note section includes
// its children; a chat folder never matches a note section with the same name.
export function tagSources(chat:ChatBook,notes:Entry[]) {
  const threads=new Map(chat.threads.map(t=>[t.id,t]));
  const entries=new Map(notes.filter(n=>n.kind==="知识笔记"&&n.id).map(n=>[n.id,n]));
  const folders=new Map(chat.folders.map(f=>[f.id,f.name]));
  const locations=new Map<string,Location>();
  const add=(kind:Location["kind"],path:string,label:string)=>{
    const id=kind+":"+path;
    if(!locations.has(id))locations.set(id,{id,kind,path,label});
  };
  const folder=(threadId:string)=>{
    const id=threads.get(threadId)?.folder;
    return id&&folders.has(id)?id:"";
  };
  for(const t of chat.threads){
    if(!t.messages.some(m=>m.role==="assistant"&&m.text.trim()))continue;
    const id=folder(t.id);
    add("chat",id,folders.get(id)||"未分文件夹");
  }
  for(const note of entries.values()){
    let path=sectionPath(note.document?.section);
    if(!path)add("note","","未分区");
    while(path&&!locations.has("note:"+path)){
      add("note",path,path);
      const end=path.lastIndexOf("/");
      if(end<0)break;
      path=path.slice(0,end);
    }
  }
  const choices=[...locations.values()].sort((a,b)=>a.kind.localeCompare(b.kind)||a.label.localeCompare(b.label,"zh-CN",{numeric:true}));
  const serials=new Map<string,number>();
  for(const [i,c] of choices.entries()){
    const key=c.kind+":"+c.label;
    const n=(serials.get(key)??0)+1;
    serials.set(key,n);
    if(n>1||choices[i+1]?.kind===c.kind&&choices[i+1].label===c.label)
      c.label+=c.path?"（"+n+"）":"（默认）";
  }
  return {threads,entries,folder,locations,choices,prose:new Map<string,string>()};
}

type Sources=ReturnType<typeof tagSources>;
export const cleanTerm=(text:string)=>text.trim().replace(/\s+/g," ");

// Keep the generated program and inline image bytes out of result excerpts.
// No search index, query or extracted body is written to the study library.
function visibleBody(raw:string,sources:Sources){
  const cached=sources.prose.get(raw);
  if(cached!==undefined)return cached;
  const body=plainProse(raw.replace(/data:image\/[\w.+-]+;base64,[a-z0-9+/=]+/gi," "));
  // Common plain answers and bold terms need no syntax tree.
  if(!/zhishi-(?:app|ui|steps)|\]\(|\]\[|~~|\x60|</i.test(body)){
    const plain=body.replace(/\*\*([^*\n]+)\*\*/g,"$1");
    if(!/[*_][^\n*_]+[*_]/.test(plain))return cleanTerm(plain);
  }
  // Parse only formatted candidate bodies. Use the reader's Markdown rules
  // for nested blocks, links, inline emphasis and unfinished code fences.
  const parts:string[]=[];
  const pending=[...richTree(body).children].reverse();
  while(pending.length){
    const node=pending.pop()!;
    if("children" in node){
      if(["paragraph","list","tableCell","heading"].includes(node.type))parts.push(" ");
      for(let i=node.children.length-1;i>=0;i--)pending.push(node.children[i]);
    }else if(node.type==="code"){
      if(!/^zhishi-(?:app|steps|ui)$/i.test(node.lang??""))parts.push(" ",node.value);
      parts.push(" ");
    }else if(node.type==="break")parts.push(" ");
    else if(node.type==="image")parts.push(node.alt??"");
    else if("value" in node&&node.type!=="html")parts.push(node.value);
  }
  const text=cleanTerm(parts.join(""));
  sources.prose.set(raw,text);
  return text;
}

function excerpt(sources:Sources,needle:string,...values:(string|undefined)[]){
  for(const raw of values){
    if(!raw)continue;
    // Avoid parsing an entire Markdown library for each key press.
    if(!raw.toLowerCase().includes(needle)&&
      !cleanTerm(plainProse(raw).replace(/[*_~\x60]/g,"")).toLowerCase().includes(needle))continue;
    const text=visibleBody(raw,sources);
    const pos=text.toLowerCase().indexOf(needle);
    if(pos<0)continue;
    const start=Math.max(0,pos-28),end=pos+needle.length+60;
    return (start?"…":"")+text.slice(start,end)+(end<text.length?"…":"");
  }
}

function textHits(item:TagHit,sources:Sources,needle:string) {
  const found:Found[]=[];
  const sample=(...values:(string|undefined)[])=>excerpt(sources,needle,...values);
  if(item.kind==="chat"){
    const thread=sources.threads.get(item.threadId);
    const snippet=sample(item.question,thread?.messages[item.messageIndex]?.text);
    if(snippet)found.push({snippet});
    else{
      const title=sample(thread?.title);
      if(title)found.push({snippet:title,titleOnly:true});
    }
    return found;
  }
  const entry=sources.entries.get(item.noteId);
  if(!entry)return found;
  const doc=entry.document;
  for(const [page,p] of item.pages.entries()){
    const snippet=sample(p.question,p.answer,p.excerpt?.comment,p.excerpt?.source);
    if(snippet)found.push({page,snippet});
  }
  let summary=sample(entry.text,entry.question,doc?.title);
  if(!summary)for(const point of doc?.points??[]){
    summary=sample(point);
    if(summary)break;
  }
  if(!summary)for(const card of doc?.board?.cards??[]){
    summary=sample(card.text);
    if(summary)break;
  }
  if(summary)found.push({snippet:summary});
  return found;
}

export function searchTagSources(groups:TagGroup[],sources:Sources,scope:TagScope,location:string,text:string) {
  const needle=cleanTerm(text).toLowerCase();
  const at=sources.locations.get(location);
  const hits:HitMap=new Map();
  if(scope==="all"&&!location&&!needle)return {groups,hits};
  const filtered:TagGroup[]=[];
  for(const group of groups){
    const items=group.items.filter(item=>{
      if(scope!=="all"&&scope!==item.kind)return false;
      if(location){
        if(!at||at.kind!==item.kind)return false;
        if(item.kind==="chat"){
          if(sources.folder(item.threadId)!==at.path)return false;
        }else if(!inSection(sectionPath(sources.entries.get(item.noteId)?.document?.section),at.path))return false;
      }
      if(needle){
        const found=textHits(item,sources,needle);
        if(!found.length)return false;
        hits.set(item,found);
      }
      return true;
    });
    if(items.length)filtered.push({...group,items});
  }
  return {groups:filtered,hits};
}

// Yield between small batches so changing a query never waits on a whole
// library of formatted answers. Only a complete result can be navigated.
export function scheduleTagSearch(groups:TagGroup[],sources:Sources,scope:TagScope,location:string,text:string,
  finish:(value:ReturnType<typeof searchTagSources>)=>void){
  const output:{groups:TagGroup[];hits:HitMap}={groups:[],hits:new Map()};
  let cursor=0,timer:ReturnType<typeof setTimeout>;
  function step(){
    const stop=performance.now()+8;
    do{
      const batch=searchTagSources(groups.slice(cursor,cursor+12),sources,scope,location,text);
      output.groups.push(...batch.groups);
      for(const [item,matches] of batch.hits)output.hits.set(item,matches);
      cursor+=12;
    }while(cursor<groups.length&&performance.now()<stop);
    if(cursor<groups.length)timer=setTimeout(step,0);
    else finish(output);
  }
  timer=setTimeout(step,65);
  return ()=>clearTimeout(timer);
}

// Select the best tagged page *among the pages that contain the search term*.
// If the match only exists in the core note, do not jump to an unrelated page.
export function tagDestination(item:TagHit,keys:string[],hits:HitMap):Partial<Found> {
  const found=hits.get(item);
  if(item.kind==="chat")return found?.[0]??{};
  if(!found)return {page:noteDestination(item,keys)};
  const matches=found.filter((m):m is Found&{page:number}=>m.page!==undefined);
  if(!matches.length)return found[0];
  const best=noteDestination({...item,pages:matches.map(m=>item.pages[m.page])},keys);
  return matches[best??0];
}
