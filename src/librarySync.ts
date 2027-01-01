import type { Data, Entry, Item, Log } from "./model";
import { kimiLevel, openrouterLevel, loadChats, type Thread, type Folder, type Message } from "./conversations.ts";
import { readBook, type PetBook, type Memory } from "./petMemory.ts";
import { chatOnly, chatProviders, defaultService } from "./serviceConfig.ts";
import { cleanChatCodex } from "./chatReasoning.ts";
import { emptyTraits, initialTraits, readTraits, type Traits } from "./traits.ts";
import { decodeSync, encodeSync, type Target } from "./noteSync.ts";
import type { Slot } from "./schedule";
import type { FilingRule } from "./noteFiling";
import { noteCopy } from "./noteRecovery.ts";
import { validPetSize } from "./petControls.ts";

export type Local = { data: Data; pet: PetBook; traits: Traits };
export type Binding = {
  target: Target; enabled: boolean; allContent?: boolean; agent?: boolean; keyId: string;
  sha?: string; generation: number; base: Record<string,string>;
  last?: number; result?: string; notesPending?:boolean;
};
export type Library = {version: 2; generation: number; rows: Record<string,unknown>};
export type Decision = {local: string; other: string; keep: "local"|"other"|"both"};
export type Collision = {key:string; label:string; here:string; there:string; local:string; other:string};
const labels = {workspace:"上次使用位置",item:"任务或计划",log:"专注记录",slot:"周历",note:"知识笔记",journal:"手记或总结",
  thread:"问答",folder:"会话目录",pet:"桌宠记忆",pref:"偏好",traits:"学习记忆设置",
  observation:"学习记忆",fact:"个人资料",focus:"专注习惯"};
type Group = keyof typeof labels;
const prefNames = ["study","mode","countdownMinutes","focusMinutes","restMinutes",
  "weekTemplates","scheduleStep","theme","filingRules","petId","petSize","petMotion","autoPet"] as const;
const validId = (s:unknown): s is string => typeof s==="string" && /^[A-Za-z0-9_-]{1,128}$/.test(s) && !(s in Object.prototype);
const isDate = (s:unknown) => typeof s==="string" && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s));
const integer = (n:number) => Number.isSafeInteger(n) && n>=0 && n<8640000000000000;
const strings=(a:unknown):a is string[]=>Array.isArray(a)&&a.every(x=>typeof x==="string");
function check(ok:unknown): asserts ok {
  if(!ok) throw Error("同步资料格式无效或版本不兼容，未覆盖本机内容。");
}
function record(value:unknown): value is Record<string,unknown> {
  return !!value && typeof value==="object" && !Array.isArray(value);
}
function keyParts(k:string) {
  const [type,id,extra]=k.split("/");
  check(Object.hasOwn(labels,type)&&validId(id)&&extra===undefined);
  if(type==="workspace")check(k===workspaceKey);
  return [type as Group,id] as const;
}
// Only portable choices. A sync must never install an endpoint or grant local permissions.
function provider(v:unknown) {
  return chatProviders.find(id=>id===v);
}
function petProvider(v:unknown) {
  return typeof v==="string"&&!chatOnly(v)?provider(v):undefined;
}
function model(v:unknown) {
  return typeof v==="string" && /^[a-zA-Z0-9_.:/ -]{1,120}$/.test(v) && !v.includes("://") ? v : undefined;
}
function choice(v?:{provider?:string;apiModel?:string}) {
  const service=provider(v?.provider);
  return service?{provider:service,apiModel:service==="api"?model(v?.apiModel):undefined}:undefined;
}
const workspaceKey="workspace/current";
function workspace({data:d,pet,traits}:Local) {
  const t=d.chat.threads.find(t=>t.id===d.chat.selected);
  const selected=t&&(t.messages.length||t.title||t.pinned||t.folder||t.archived)?t.id:undefined;
  const service=d.petService;
  return {book:d.book,task:d.task,selected,petEnabled:pet.enabled,paused:traits.paused,
    provider:provider(d.provider),model:model(d.model),newChatMode:d.newChatMode,
    lastChatModel:choice(d.lastChatModel),
    petProvider:petProvider(service?.provider),petModel:model(service?.model),
    petCodex:service?.petCodex&&{model:model(service.petCodex.model),effort:model(service.petCodex.effort)}};
}
type Workspace=ReturnType<typeof workspace>;
function restorePreferences(data:Data,w:Workspace) {
  data.provider=provider(w.provider)??data.provider;
  data.model=model(w.model)??data.model;
  if(w.newChatMode==="recent"||w.newChatMode==="fixed")data.newChatMode=w.newChatMode;
  data.lastChatModel=choice(w.lastChatModel)??data.lastChatModel;
  const service=petProvider(w.petProvider);
  if(service&&!data.petService)data.petService={...defaultService(),provider:service,
    model:model(w.petModel)??defaultService().model,
    petCodex:w.petCodex?{model:model(w.petCodex.model)??"",effort:model(w.petCodex.effort)??""}:undefined};
}
function defaultPlan(v:unknown) {
  return record(v)&&v.name==="默认计划书"&&v.done===false&&!v.target&&!v.due;
}
function fresh(local:Local,rows:Library["rows"]) {
  const {data:d,traits}=local;
  return !d.active&&!d.localExclusions?.length&&!d.github&&!d.petService&&
    (!d.provider||d.provider==="codex")&&(!d.model||d.model===defaultService().model)&&
    (!d.lastChatModel||d.lastChatModel.provider==="codex")&&d.newChatMode!=="fixed"&&
    !traits.paused&&Object.keys(rows).every(k=>
      k==="item/base"&&defaultPlan(rows[k])||
      k==="pref/autoPet"&&rows[k]===true||
      k==="traits/settings"&&canonical(traits)===canonical(initialTraits(null,0)));
}

function cleanMessage(m:Message):Message {
  check(typeof m.role==="string" && typeof m.text==="string" && (m.at===undefined||integer(m.at)));
  const {role,text,at,imageAttached,originId,knowledge,action,noteOmitted,viaNotes,evidence}=m;
  if(knowledge) check(strings(knowledge.tags)&&strings(knowledge.points));
  if(evidence)check(typeof evidence.strict==="boolean" && Array.isArray(evidence.refs)&&
    evidence.refs.every(r=>validId(r.noteId)&&integer(r.page)&&typeof r.block==="string"&&typeof r.version==="string"));
  const excerpts=evidence?.excerpts;
  if(excerpts!==undefined)check(Array.isArray(excerpts)&&excerpts.length===evidence?.refs.length&&
    excerpts.every(v=>v===null||(v&&integer(v.start)&&v.start>=0&&integer(v.length)&&v.length>0&&v.length<=1280)));
  return {role,text,at,imageAttached,originId,action,noteOmitted,viaNotes,
    firstTextMs:typeof m.firstTextMs==="number"&&integer(m.firstTextMs)&&m.firstTextMs<=900000?m.firstTextMs:undefined,
    serviceLabel:typeof m.serviceLabel==="string"&&m.serviceLabel.length<=128?m.serviceLabel:undefined,
    knowledge:knowledge&&{tags:knowledge.tags,points:knowledge.points,source:knowledge.source},
    evidence:evidence&&{strict:evidence.strict,refs:evidence.refs.map(({noteId,page,block,version})=>({noteId,page,block,version})),
      ...(excerpts?{excerpts:excerpts.map(v=>v&&{start:v.start,length:v.length})}:{})}};
}
function safeThread(t:Thread):Thread {
  const {id,title,messages,updated,folder,pinned,archived,bookmarks}=t;
  check(typeof title==="string"&&Array.isArray(messages)&&integer(updated)&&(!folder||validId(folder))
    && (!bookmarks||(Array.isArray(bookmarks)&&bookmarks.every(integer))));
  const deepseekEffort=t.deepseekEffort==="low"||t.deepseekEffort==="high"||t.deepseekEffort==="max"?t.deepseekEffort:undefined;
  const chatCodex=cleanChatCodex(t.chatCodex);
  const kimiEffort=kimiLevel(t.kimiEffort);
  const glmThinking=typeof t.glmThinking==="boolean"?t.glmThinking:undefined;
  const glmVisionThinking=typeof t.glmVisionThinking==="boolean"?t.glmVisionThinking:undefined;
  const openrouterEffort=openrouterLevel(t.openrouterEffort);
  return {id,title,messages:messages.map(cleanMessage),updated,folder,pinned,archived,bookmarks,deepseekEffort,kimiEffort,
    glmThinking,glmVisionThinking,openrouterEffort,chatCodex,...choice(t)};
}
function pref(name:string,value:unknown) {
  switch(name){
    case "study":{
      const {at,minutes,later,skipped}=value as NonNullable<Data["study"]>;
      check((at===undefined||typeof at==="string")&&(minutes===undefined||integer(minutes))&&
        (later===undefined||integer(later))&&(!skipped||typeof skipped==="string"));
      return {at,minutes,later,skipped};
    }
    case "filingRules":return (value as FilingRule[]).map(({tags,section})=>{
      check(strings(tags)&&typeof section==="string");return {tags,section};
    });
    case "mode":check(["up","down","pomodoro"].includes(String(value)));break;
    case "weekTemplates":{
      check(Array.isArray(value));
      return (value as NonNullable<Data["weekTemplates"]>).map(({id,name,entries})=>{
        check(validId(id)&&typeof name==="string"&&name.length<=60&&Array.isArray(entries));
        return {id,name,entries:entries.map(({task,offset,start,end})=>{
          check(validId(task)&&integer(offset)&&offset<=7&&integer(start)&&start<1440&&integer(end)&&start<end&&end<=start+1440);
          return {task,offset,start,end};
        })};
      });
    }
    case "scheduleStep":check([5,15,30,60].includes(value as number));break;
    case "theme":case "petId":check(typeof value==="string");break;
    case "petSize":check(validPetSize(value));break;
    case "petMotion":case "autoPet":check(typeof value==="boolean");break;
    case "countdownMinutes":case "focusMinutes":case "restMinutes":
      check(typeof value==="number" && integer(value) && value<=10080);break;
    default:check(false);
  }
  return value;
}
// v2 can restore links to a synced chat, while legacy .zsn navigation stays local.
function validOrigin(s:unknown){return typeof s==="string"&&s.length>0&&s.length<512&&!/[\u0000-\u001f]/.test(s);}
function exportNote(n:Entry){
  const doc=n.document, origin=n.source;
  const source=origin&&{threadId:origin.threadId,messageIndex:origin.messageIndex,at:origin.at};
  return {body:encodeSync(n.id,n,"encrypted"),source,originIds:doc?.originIds,omitted:doc?.summaryOmitted,
    pages:doc?.pages.map(p=>p.originId??null)};
}
function importNote(raw:ReturnType<typeof exportNote>,id:string){
  check(typeof raw.body==="string");
  const n=decodeSync(id,raw.body,undefined,"encrypted");
  check(n&&n.document);
  if(raw.source){
    const {threadId,messageIndex,at}=raw.source;
    check(validId(threadId)&&integer(messageIndex)&&(at===undefined||integer(at)));
    n.source={threadId,messageIndex,at};
  }
  if(raw.originIds!==undefined){
    check(strings(raw.originIds)&&raw.originIds.every(validOrigin));
    n.document.originIds=raw.originIds;
  }
  if(raw.omitted!==undefined){check(integer(raw.omitted));n.document.summaryOmitted=raw.omitted;}
  if(raw.pages!==undefined){
    check(Array.isArray(raw.pages)&&raw.pages.length===n.document.pages.length);
    raw.pages.forEach((origin,i)=>{
      if(origin!==null){check(validOrigin(origin));n.document!.pages[i].originId=origin;}
    });
  }
  return n;
}

// Project fields explicitly. Neither the application state nor its database is serialized.
export function project({data:d,pet,traits}:Local) {
  const rows:Library["rows"]={};
  const blocked=new Set<string>();
  function put(group:Group,id:string,body:unknown){
    const k=group+"/"+id;
    check(validId(id)&&!Object.hasOwn(rows,k));
    rows[k]=body;
  }
  for(const {id,name,parent,done,target,due} of d.items)put("item",id,{id,name,parent,done,target,due});
  for(const {id,task,title,start,end,bookId,sessionId} of d.logs)put("log",id,{id,task,title,start,end,
    ...(bookId&&{bookId}), ...(sessionId&&{sessionId})});
  for(const {id,task,day,start,end,weekly,until,skips,parentId,origin} of d.schedule??[])
    put("slot",id,JSON.parse(JSON.stringify({id,task,day,start,end,weekly,until,skips,parentId,origin})));
  // Pre-upgrade deletions were explicitly local. Do not resurrect them or erase an older cloud copy.
  const saved=new Set(d.notes.map(n=>n.id));
  for(const id of d.localExclusions??[])if(!saved.has(id))blocked.add("note/"+id);
  for(const n of d.notes) {
    const {id,day,kind,text,question}=n;
    if(kind==="知识笔记") put("note",id,exportNote(n));
    else put("journal",id,{id,day,kind,text,question});
  }
  for(const {id,name} of d.chat.folders)put("folder",id,{id,name});
  for(const t of d.chat.threads) {
    if(t.messages.length||t.title||t.pinned||t.folder||t.archived)put("thread",t.id,safeThread(t));
  }
  for(const {id,kind,source,text,at,importance,mentions,topics,tone,about,landmark} of pet.items)
    put("pet",id,{id,kind,source,text,at,importance,mentions,topics,tone,about,
      landmark:landmark&&{cue:landmark.cue,points:landmark.points}});
  if(traits.allowed.length){
    const {allowed,ignored,excluded}=traits;
    put("traits","settings",{allowed,ignored,excluded});
    for(const e of traits.events)put("observation",e.origin,e);
    for(const f of traits.focus)put("focus",f.origin,f);
    for(const f of traits.confirmed)put("fact",f.field+"_"+encodeFact(f.value),f);
  }
  for(const name of prefNames)if(d[name]!==undefined)put("pref",name,pref(name,d[name]));
  // Drop undefined fields so a JSON round trip cannot change a digest.
  return {rows:JSON.parse(JSON.stringify(rows)) as Library["rows"],blocked};
}
function encodeFact(value:string) {
  return Array.from(new TextEncoder().encode(value),n=>n.toString(16).padStart(2,"0")).join("");
}

function parentCheck(items:Item[]) {
  const byId=new Map(items.map(v=>[v.id,v]));
  check(byId.get("base")?.parent==="");
  for (const v of items){
    let cursor=v;
    const chain=new Set([v.id]);
    while(cursor.parent){
      const next=byId.get(cursor.parent);
      if(!next||chain.has(next.id)||chain.size>256)
        throw Error("计划层级不完整，可能是一台设备删除了另一台正在编辑的上级任务。请先恢复上级任务。");
      chain.add(next.id);
      cursor=next;
    }
  }
  return byId;
}
function materialize(local:Local, chosen:Library["rows"], blocked:Set<string>, restoring=false): Local {
  const resume=restoring?chosen[workspaceKey] as Workspace|undefined:undefined;
  const {data:d}=local;
  const take=<T>(group:Group,checkRow:(v:T,id:string)=>void)=>{
    const list:T[]=[];
    for(const [k,value] of Object.entries(chosen)){
      if(value===null||!k.startsWith(group+"/")||blocked.has(k))continue;
      const [,id]=keyParts(k);
      checkRow(value as T,id);
      list.push(value as T);
    }
    return list;
  };
  const items=take<Item>("item",(v,id)=>check(v.id===id&&typeof v.name==="string"&&
    (v.parent===""||validId(v.parent))&&typeof v.done==="boolean"&&Number.isFinite(v.target)&&
    typeof v.due==="string"));
  const tasks=parentCheck(items);
  if(d.active&&!tasks.has(d.active.task)) throw Error("其他设备已删除正在计时的任务，请先结束本机计时。");
  const logs=take<Log>("log",(v,id)=>check(v.id===id&&typeof v.title==="string"&&
    (v.bookId===undefined||validId(v.bookId))&&(v.sessionId===undefined||validId(v.sessionId))&&
    validId(v.task)&&integer(v.start)&&integer(v.end)&&v.start<=v.end)).sort((a,b)=>a.start-b.start);
  const schedule=take<Slot>("slot",(v,id)=>check(v.id===id&&tasks.has(v.task)&&isDate(v.day)&&
    integer(v.start)&&integer(v.end)&&v.start<v.end&&v.end<=2880&&
    (v.weekly===undefined||typeof v.weekly==="boolean")&&(!v.weekly||(v.start<1440&&v.end-v.start<=1440))&&
    (v.until===undefined||(v.weekly&&isDate(v.until)&&v.until>=v.day))&&
    (v.skips===undefined||(v.weekly&&Array.isArray(v.skips)&&v.skips.every(isDate)))&&
    ((v.parentId===undefined&&v.origin===undefined)||(!v.weekly&&validId(v.parentId)&&isDate(v.origin)))));
  const old=new Map(d.notes.map(n=>[n.id,n]));
  const notes=take<Entry>("journal",(v,id)=>check(v.id===id&&typeof v.kind==="string"&&
    v.kind!=="知识笔记"&&isDate(v.day)&&typeof v.text==="string"&&(v.question===undefined||typeof v.question==="string")));
  take<ReturnType<typeof exportNote>>("note",(raw,id)=>{
    const prev=old.get(id);
    notes.push(prev&&canonical(exportNote(prev))===canonical(raw)?prev:importNote(raw,id));
  });
  check(new Set(notes.map(n=>n.id)).size===notes.length);
  notes.sort((a,b)=>b.day.localeCompare(a.day));
  const folders=take<Folder>("folder",(f,id)=>check(f.id===id&&typeof f.name==="string"));
  const prev=new Map(d.chat.threads.map(t=>[t.id,t]));
  const threads:Thread[]=take<Thread>("thread",(t,id)=>check(t.id===id)).map(t=>{
    const old=prev.get(t.id);
    const incoming=safeThread(t);
    if(old&&canonical(safeThread(old))===canonical(incoming))return old;
    // A remote follow-up or title edit must not orphan unchanged local citations.
    // No shelf metadata is accepted from the incoming thread.
    if(old&&!restoring){
      incoming.messages.forEach((m,i)=>{
        const prior=old.messages[i];
        if(m.role==="user"&&prior?.role==="user"&&m.originId&&prior.originId===m.originId&&prior.text===m.text&&prior.bookRefs)
          m.bookRefs=prior.bookRefs;
      });
    }
    return incoming.provider?incoming:{...incoming,...choice(old)};
  });
  if(!restoring)threads.push(...d.chat.threads.filter(t=>
    (!t.messages.length&&!t.title&&!t.folder&&!t.pinned&&!t.archived&&!Object.hasOwn(chosen,"thread/"+t.id))));
  const chat=loadChats({threads,folders,selected:resume?.selected??d.chat.selected});
  chat.folders=folders;
  const petItems=take<Memory>("pet",(m,id)=>check(m.id===id)).sort((a,b)=>b.at-a.at);
  if(petItems.length>240)throw Error("合并后桌宠记忆超过 240 条，请在图谱中整理后重试。");
  const pet=readBook({...(local.pet.coach?{coach:local.pet.coach}:{}),enabled:local.pet.enabled&&resume?.petEnabled!==false,items:petItems});
  const config=chosen["traits/settings"] as Pick<Traits,"allowed"|"ignored"|"excluded">|undefined;
  const events=take<Traits["events"][number]>("observation",(v,id)=>check(v.origin===id));
  const focus=take<Traits["focus"][number]>("focus",(v,id)=>check(v.origin===id));
  const confirmed=take<Traits["confirmed"][number]>("fact",(v,id)=>check(v.field+"_"+encodeFact(v.value)===id));
  if(!config && (confirmed.length||events.length||focus.length))
    throw Error("学习记忆权限和记录发生冲突。请先在两台设备核对学习记忆设置。");
  const traits=config?readTraits({version:1,allowed:config.allowed,ignored:config.ignored,excluded:config.excluded,
    paused:local.traits.paused||resume?.paused===true||config.allowed.some(s=>!local.traits.allowed.includes(s)),events,focus,confirmed}):emptyTraits();
  const wanted=resume?.book??d.book, task=resume?.task??d.task;
  const book=tasks.has(wanted)&&!tasks.get(wanted)?.parent?wanted:"base";
  const data:Data={...d,items,logs,schedule,chat,notes,book,task:tasks.has(task)?task:book};
  if(resume)restorePreferences(data,resume);
  for(const name of prefNames){
    const v=chosen["pref/"+name];
    if(v==null)delete data[name];else Object.assign(data,{[name]:pref(name,v)});
  }
  return {data,pet,traits};
}
const utf8=new TextEncoder();
function canonical(value:unknown):string {
  return JSON.stringify(value,(_,v)=>record(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
async function digest(value:unknown) {
  if(value===null)return "-";
  const bytes=await crypto.subtle.digest("SHA-256",utf8.encode(canonical(value)));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export function readLibrary(data:unknown, minGeneration:number) {
  check(record(data)&&data.version===2&&record(data.rows)&&typeof data.generation==="number"&&
    integer(data.generation)&&data.generation>0);
  if(data.generation<minGeneration)throw Error("仓库版本发生回退。请核对版本，已停止同步。");
  for(const k of Object.keys(data.rows))keyParts(k);
  const w=data.rows[workspaceKey];
  if(w!==undefined)check(record(w)&&validId(w.book)&&validId(w.task)&&
    (w.selected===undefined||validId(w.selected))&&typeof w.petEnabled==="boolean"&&typeof w.paused==="boolean");
  return data as Library;
}
function title(value:unknown):string{
  if(value==null)return "已删除";
  if(typeof value==="string"&&value.startsWith("{")){
    try{const note=JSON.parse(value);return (note.title||note.document?.title||value).slice(0,100);}catch{ /* plain string */ }
  }
  if(record(value)) {
    if(typeof value.body==="string") {
      try{const n=JSON.parse(value.body);return [n.title,n.section,n.blocks?.[0]?.source,n.pages?.[0]?.question].filter(Boolean).join(" · ").slice(0,180);}catch{return "无法读取预览";}
    }
    if(Array.isArray(value.messages))return [value.title,value.messages.at(-1)?.text].join(" · ").slice(0,180);
    if(typeof value.name==="string"&&"done" in value)return [value.name,value.done?"已完成":"未完成",value.due,value.target].filter(Boolean).join(" · ");
    if(value.start&&value.end)return [value.title,value.day,value.start,value.end].filter(Boolean).join(" · ");    if(typeof value.text==="string")return value.text.slice(0,180);
    const name=value.name||value.title||value.day;
    return (name?String(name)+" · ":"")+JSON.stringify(value).slice(0,135);
  }
  return JSON.stringify(value).slice(0,140);
}
export async function mergeLibrary(local:Local, prior:Record<string,string>, remote?:Library,
    decisions:Record<string,Decision>={}) {
  const {rows:here,blocked}=project(local);
  const there=remote?.rows??{};
  // A new installation has local defaults and a generated empty conversation, not user edits.
  const restoring=!!remote&&!Object.keys(prior).length&&fresh(local,here);
  if(restoring){
    const merged=materialize(local,there,blocked,true);
    const base:Record<string,string>={};
    for(const [k,v] of Object.entries(there))base[k]=await digest(v);
    base[workspaceKey]=await digest(workspace(merged));
    const downloaded=Object.values(there).filter(v=>v!==null).length;
    return {conflicts:[],merged,library:remote,base,uploaded:0,downloaded,restored:true} as const;
  }
  const next:Library["rows"]={}, base:Record<string,string>={};
  const conflicts:Collision[]=[];
  const copies=new Map<string,ReturnType<typeof exportNote>>();
  let uploaded=0,downloaded=0;
  const all=[...new Set([...Object.keys(here),...Object.keys(there),...Object.keys(prior)])];
  for(const k of all){
    if(k===workspaceKey)continue;
    const [group,id]=keyParts(k);
    const before=prior[k];
    if(before!==undefined&&!Object.hasOwn(there,k))throw Error("仓库里缺少已同步的记录。请先核对仓库，未将缺失视为删除。");
    if(blocked.has(k)){
      if(Object.hasOwn(there,k))next[k]=there[k];
      if(before!==undefined)base[k]=before;
      continue;
    }
    const a=here[k]??null, b=there[k]??null;
    const [l,r]=await Promise.all([digest(a),digest(b)]);
    const init=before===undefined;
    // An untouched installation should receive the other device’s saved defaults.
    const defaultValue=init&&b!==null&&((k==="pref/autoPet"&&a===true)||
      (k==="item/base"&&defaultPlan(a)));
    let useLocal=l!==r && (init?!Object.hasOwn(there,k):before===r);
    if(!defaultValue && l!==r && (init?a!==null&&Object.hasOwn(there,k):before!==r&&before!==l)){
      const choice=decisions[k];
      if(!choice||choice.local!==l||choice.other!==r||choice.keep==="both"&&group!=="note"){
        conflicts.push({key:k,label:labels[group],here:title(a),there:title(b),local:l,other:r});
        continue;
      }
      useLocal=choice.keep==="local";
      if(choice.keep==="both"){
        // Retain the remote identity on edit/edit. On delete/edit the
        // tombstone stays in place and the edited note gets a fresh identity.
        useLocal=a===null;
        const raw=a??b;
        check(record(raw)&&typeof raw.body==="string");
        const original=importNote(raw as ReturnType<typeof exportNote>,id);
        // A lost upload acknowledgement must not create more copies on retry.
        const copyId="copy-"+await digest([k,l,r]);
        const copy=noteCopy(original,copyId,a===null?"（仓库冲突副本）":"（本机冲突副本）");
        copies.set("note/"+copyId,exportNote(copy));
      }
    }
    next[k]=useLocal?a:b;
    base[k]=useLocal?l:r;
    if(l!==r) {if(useLocal)uploaded++;else downloaded++;}
  }
  if(conflicts.length)return {conflicts} as const;
  for(const [k,copy] of copies){
    if(blocked.has(k)||Object.hasOwn(next,k)&&canonical(next[k])!==canonical(copy))
      throw Error("冲突副本已变化，未替换现有笔记。请重新核对。");
    if(!Object.hasOwn(next,k)){
      next[k]=copy;base[k]=await digest(copy);uploaded++;
    }
  }
  const merged=downloaded||copies.size?materialize(local,next,blocked):local;
  // Keep other active devices in place. Track the local cursor separately to avoid an echo write.
  const position=workspace(merged);
  base[workspaceKey]=await digest(position);
  const moved=prior[workspaceKey]!==undefined&&prior[workspaceKey]!==await digest(workspace(local));
  if(!remote||uploaded||moved||(!there[workspaceKey]&&!prior[workspaceKey]&&Object.keys(prior).length)){
    next[workspaceKey]=position;
    if(base[workspaceKey]!==await digest(there[workspaceKey]??null))uploaded++;
  }else if(there[workspaceKey])next[workspaceKey]=there[workspaceKey];
  const library:Library={version:2,generation:(remote?.generation??0)+Number(!remote||uploaded>0),rows:next};
  return {conflicts,merged,library,base,uploaded,downloaded,copies:copies.size,restored:false} as const;
}
