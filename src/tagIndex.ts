import { normalizeTags, tagKey } from "./answerKnowledge.ts";
import { headline, type ChatBook } from "./conversations.ts";
import type { Entry } from "./model.ts";
import { noteTags } from "./noteSearch.ts";
import { readableNote, sectionPath } from "./noteTree.ts";
import { turnOrigin, type StudyPage } from "./studyPages.ts";

export type TagScope = "all" | "chat" | "note";
type Detail = {title:string; path:string; tags:string[]; time:number};
export type AnswerHit = Detail & {
  kind:"chat"; question:string; threadId:string; messageIndex:number;
};
export type NoteHit = Detail & {kind:"note"; noteId:string; pages:StudyPage[]};
export type TagHit = AnswerHit | NoteHit;
export type TagGroup = {id:string; items:TagHit[]};
export type TagCount = {key:string; label:string; count:number};
export type TagIndex = {groups:TagGroup[]; names:Map<string,string>};
export type TagFilter = {keys:string[]; any?:boolean; untagged?:boolean; scope?:TagScope};

// A tag is never inferred from text here. In particular, removing all tags
// from a note must not silently restore tags from its original question.
export function tagIndex(chat:ChatBook,notes:Entry[]):TagIndex {
  const groups:TagGroup[]=[], names=new Map<string,string>();
  const folders=new Map(chat.folders.map(f=>[f.id,f.name]));
  const originals=new Map<string,TagGroup|null>();
  const pair=(a:string,b:string)=>JSON.stringify([a,b]);
  function keys(labels:string[]){
    return labels.map(label=>{
      const key=tagKey(label);
      if(!names.has(key)) names.set(key,label);
      return key;
    });
  }
  for(const thread of chat.threads){
    const title=headline(thread);
    const path=(thread.archived?"已归档 / ":"")+(folders.get(thread.folder??"")||"未分文件夹");
    for(const [i,answer] of thread.messages.entries()){
      if(answer.role!=="assistant"||!answer.text.trim())continue;
      const prev=thread.messages[i-1];
      const q=prev?.role==="user"?prev:undefined;
      const item:AnswerHit={
        kind:"chat",threadId:thread.id,messageIndex:i,title,path,
        question:q?.text.trim()||(q?.imageAttached?"图片提问":""),
        time:answer.at??thread.updated,tags:keys(normalizeTags(answer.knowledge?.tags??[])),
      };
      const group={id:JSON.stringify(["chat",thread.id,i]),items:[item]};
      groups.push(group);
      const origin=turnOrigin(thread,i,q,answer);
      if(origin){
        const key=pair(thread.id,origin);
        originals.set(key,originals.has(key)?null:group);
      }
    }
  }
  for(const note of notes){
    if(!note.id||note.kind!=="知识笔记") continue;
    const doc=readableNote(note).document;
    const item:NoteHit={
      kind:"note",noteId:note.id,title:doc.title||"未命名笔记",
      path:sectionPath(doc.section)||"未分区",time:Date.parse(note.day)||0,
      tags:keys(noteTags(note)),pages:doc.pages,
    };
    // A whole conversation is a separate study document. Only a single
    // turn with unambiguous provenance can be folded into an answer.
    const origin=doc.pages.length===1?doc.pages[0].originId:undefined;
    const original=origin&&note.source&&originals.get(pair(note.source.threadId,origin));
    if(original)original.items.push(item);
    else groups.push({id:JSON.stringify(["note",note.id]),items:[item]});
  }
  const time=(g:TagGroup)=>g.items.reduce((t,item)=>Math.max(t,item.time),0);
  groups.sort((a,b)=>time(b)-time(a));
  return {groups,names};
}

// Check each source before collapsing it. A tag added only to a note
// cannot form a pair with another tag found only on the original reply.
export function matchingTags(groups:TagGroup[],{keys,any,scope,untagged}:TagFilter) {
  const hits:TagGroup[]=[];
  for(const group of groups){
    const items=group.items.filter(item=>{
      if(scope&&scope!=="all"&&scope!==item.kind)return false;
      if(untagged)return !item.tags.length;
      return !keys.length || (any?keys.some(k=>item.tags.includes(k)):keys.every(k=>item.tags.includes(k)));
    });
    if(items.length)hits.push({...group,items});
  }
  return hits;
}

// Only compute neighbours of the requested centre, never the full graph.
const order=new Intl.Collator("zh-CN",{numeric:true});
export function countTags(groups:TagGroup[],names:Map<string,string>,centre?:string):TagCount[] {
  const counts=new Map<string,number>();
  for(const group of groups){
    const seen=new Set<string>();
    for(const item of group.items){
      if(centre&&!item.tags.includes(centre))continue;
      for(const key of item.tags)if(key!==centre)seen.add(key);
    }
    for(const key of seen)counts.set(key,(counts.get(key)??0)+1);
  }
  return [...counts].map(([key,count])=>({key,label:names.get(key)!,count}))
    .sort((a,b)=>b.count-a.count||order.compare(a.label,b.label));
}

export function noteDestination(hit:NoteHit,keys:string[]) {
  let page:number|undefined,best=0;
  for(const [i,p] of hit.pages.entries()){
    const found=new Set(normalizeTags(p.tags??[]).map(tagKey));
    const score=keys.filter(k=>found.has(k)&&hit.tags.includes(k)).length;
    if(score>best){page=i;best=score}
  }
  if(page===undefined&&hit.pages.length===1&&!keys.length)page=0;
  return page;
}
