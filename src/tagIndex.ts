import { normalizeTags, tagKey } from "./answerKnowledge.ts";
import { headline, type ChatBook } from "./conversations.ts";
import type { Entry } from "./model.ts";
import { isRoundCollection, isSavedRoundCollection } from "./noteFiling.ts";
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

type Original = {group:TagGroup; index:number; at?:number};

// Even a whole conversation can have just one question. A saved outline
// or a summary pointing at a different reply is not a copy of that answer.
function singleOrigin(note:Entry) {
  const doc=note.document;
  if(!note.source||!doc||doc.pages.length!==1||doc.localOnly)return;
  const page=doc.pages[0],origin=page.originId;
  if(!origin?.trim()||page.excerpt)return;
  if(doc.originIds&&(doc.originIds.length!==1||doc.originIds[0]!==origin))return;
  if(isRoundCollection(note)||isSavedRoundCollection(note))return;
  return origin;
}

// A tag is never inferred from text here. In particular, removing all tags
// from a note must not silently restore tags from its original question.
export function tagIndex(chat:ChatBook,notes:Entry[]):TagIndex {
  const groups:TagGroup[]=[], names=new Map<string,string>();
  const folders=new Map(chat.folders.map(f=>[f.id,f.name]));
  // Only build a provenance index for threads referenced by one-page notes.
  const originals=new Map<string,Map<string,Original|null>>();
  for(const note of notes){
    const id=note.source?.threadId;
    if(note.kind==="知识笔记"&&id?.trim()&&note.document?.pages.length===1&&!originals.has(id))
      originals.set(id,new Map());
  }
  // An explicitly edited answer wins over a document spelling, then a
  // suggested label. Within a tier retain the first spelling.
  const priority=new Map<string,number>(), keyByLabel=new Map<string,string>();
  const ranks={suggested:0,document:1,manual:2};
  function keys(labels:string[],source:keyof typeof ranks){
    const rank=ranks[source];
    return labels.map(label=>{
      let key=keyByLabel.get(label);
      if(key===undefined){key=tagKey(label);keyByLabel.set(label,key)}
      if((priority.get(key)??-1)<rank){
        priority.set(key,rank);
        names.set(key,label);
      }
      return key;
    });
  }
  for(const thread of chat.threads){
    const title=headline(thread);
    const sources=originals.get(thread.id);
    const path=(thread.archived?"已归档 / ":"")+(folders.get(thread.folder??"")||"未分文件夹");
    for(const [i,answer] of thread.messages.entries()){
      if(answer.role!=="assistant"||!answer.text.trim())continue;
      const prev=thread.messages[i-1];
      const q=prev?.role==="user"?prev:undefined;
      const item:AnswerHit={
        kind:"chat",threadId:thread.id,messageIndex:i,title,path,
        question:q?.text.trim()||(q?.imageAttached?"图片提问":""),
        time:answer.at??thread.updated,
        tags:keys(normalizeTags(answer.knowledge?.tags??[]),answer.knowledge?.source==="manual"?"manual":"suggested"),
      };
      const group={id:JSON.stringify(["chat",thread.id,i]),items:[item]};
      groups.push(group);
      if(sources){
        const origin=turnOrigin(thread,i,q,answer);
        if(origin){
          const ambiguous=sources.has(origin)||(q?.originId&&q.originId!==origin);
          sources.set(origin,ambiguous?null:{group,index:i,at:answer.at});
        }
      }
    }
  }
  for(const note of notes){
    if(!note.id||note.kind!=="知识笔记") continue;
    const doc=note.document??readableNote(note).document;
    const item:NoteHit={
      kind:"note",noteId:note.id,title:doc.title||"未命名笔记",
      path:sectionPath(doc.section)||"未分区",time:Date.parse(note.day)||0,
      tags:keys(noteTags(note),doc.tags?"document":"suggested"),pages:doc.pages,
    };
    // A whole conversation is a separate study document. Only a single
    // turn with unambiguous provenance can be folded into an answer.
    const source=note.source,origin=singleOrigin(note);
    const original=source&&origin&&originals.get(source.threadId)?.get(origin);
    if(original&&source?.messageIndex===original.index&&(source.at===undefined||source.at===original.at))
      original.group.items.push(item);
    else groups.push({id:JSON.stringify(["note",note.id]),items:[item]});
  }
  const time=(g:TagGroup)=>g.items.length===1?g.items[0].time:g.items.reduce((t,item)=>Math.max(t,item.time),0);
  groups.sort((a,b)=>time(b)-time(a));
  return {groups,names};
}

// Check each source before collapsing it. A tag added only to a note
// cannot form a pair with another tag found only on the original reply.
export function matchingTags(groups:TagGroup[],{keys,any,scope,untagged}:TagFilter) {
  if(!untagged&&!keys.length&&(!scope||scope==="all"))return groups;
  const wanted=new Set(keys.map(tagKey));
  function matches(item:TagHit) {
    if(scope&&scope!=="all"&&scope!==item.kind)return false;
    if(untagged)return !item.tags.length;
    if(!wanted.size)return true;
    if(any)return item.tags.some(key=>wanted.has(key));
    if(wanted.size>item.tags.length)return false;
    for(const key of wanted)if(!item.tags.includes(key))return false;
    return true;
  }
  const hits:TagGroup[]=[];
  for(const group of groups){
    if(group.items.length===1){
      if(matches(group.items[0]))hits.push(group);
      continue;
    }
    const items=group.items.filter(matches);
    if(items.length)hits.push({...group,items});
  }
  return hits;
}

// Only compute neighbours of the requested centre, never the full graph.
const order=new Intl.Collator("zh-CN",{numeric:true});
export function countTags(groups:TagGroup[],names:Map<string,string>,centre?:string):TagCount[] {
  const focus=centre&&tagKey(centre);
  const counts=new Map<string,{count:number; last:number}>();
  for(let i=0;i<groups.length;i++){
    for(const item of groups[i].items){
      if(focus&&!item.tags.includes(focus))continue;
      for(const key of item.tags){
        if(key===focus)continue;
        // The last group number avoids a separate set for every result.
        const row=counts.get(key);
        if(!row)counts.set(key,{count:1,last:i});
        else if(row.last!==i){row.count++;row.last=i}
      }
    }
  }
  return [...counts].map(([key,{count}])=>({key,label:names.get(key)!,count}))
    .sort((a,b)=>b.count-a.count||order.compare(a.label,b.label));
}

export function noteDestination(hit:NoteHit,keys:string[]) {
  if(!keys.length)return hit.pages.length===1?0:undefined;
  const wanted=new Set(keys.map(tagKey).filter(key=>hit.tags.includes(key)));
  if(!wanted.size)return;
  let page:number|undefined,best=0;
  for(const [i,p] of hit.pages.entries()){
    let score=0;
    for(const tag of normalizeTags(p.tags??[]))if(wanted.has(tagKey(tag)))score++;
    if(score===wanted.size)return i;
    if(score>best){page=i;best=score}
  }
  return page;
}
