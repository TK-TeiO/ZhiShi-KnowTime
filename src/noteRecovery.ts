import type { Entry, Data } from "./model";
import { readableNote } from "./noteTree.ts";
import { validLinks } from "./noteLinks.ts";

export type RecoveryKind="draft"|"version"|"trash";
export type RecoveryItem={id:number;note:string;kind:RecoveryKind;stamp:number;title:string;size:number};
export type RecoveryRequest={action:"list"|"count"}|{action:"draft";slot:string;entry:Entry}|
  {action:"clear";slot:string;id:number}|{action:"get";id:number}|{action:"forget";id:number;kind:RecoveryKind};

export function noteCopy(entry:Entry,id:string,suffix:string):Entry {
  const source=readableNote(entry);
  const doc=source.document;
  return {...source,id,document:{...doc,title:(doc.title||"未命名笔记").slice(0,108)+suffix,
    links:validLinks(doc).map(l=>l.noteId===entry.id?{...l,noteId:id}:l)}};
}

// Serialize writes for one editor, including cleanup. Never clear an entry
// from another window or clear the revision that superseded a slow save.
export function checkpoints(send:(req:RecoveryRequest)=>Promise<unknown>,slot:string){
  let pending=Promise.resolve(true);
  let row:number|undefined;
  let last:object|undefined;
  function stage(draft:object,prepare:()=>Entry){
    if(last===draft)return pending;
    last=draft;
    let entry:Entry;
    try{entry=prepare()}catch{last=undefined;return Promise.resolve(false)}
    pending=pending.then(async()=>{
      const id=await send({action:"draft",slot,entry});
      if(typeof id!=="number"||id<1)throw Error();
      row=id;return true;
    }).catch(()=>{if(last===draft)last=undefined;return false});
    return pending;
  }
  function clear(){
    last=undefined;
    pending=pending.then(async()=>{
      if(row!==undefined)await send({action:"clear",slot,id:row});
      row=undefined;return true;
    }).catch(()=>false);
    return pending;
  }
  return {stage,clear};
}

// Keep recovery separate from body even in the browser-only development
// preview. Production desktop storage lives in the current SQLite database.
type Row=RecoveryItem & {entry:Entry;slot?:string};
type PreviewData={revision:number;body:Data|null;recovery?:{next:number;rows:Row[]}};
function insert(data:PreviewData,kind:RecoveryKind,entry:Entry,slot?:string){
  const store=data.recovery??={next:1,rows:[]};
  const id=store.next++;
  const size=new TextEncoder().encode(JSON.stringify(entry)).length;
  store.rows.unshift({kind,entry,id,slot,note:entry.id,size,stamp:Date.now(),
    title:entry.document?.title||"未命名笔记"});
  return id;
}
export function previewArchive(data:PreviewData,body:Data){
  const notes=(list?:Entry[])=>new Map((list??[]).filter(n=>n.kind==="知识笔记").map(n=>[n.id,n]));
  const old=notes(data.body?.notes),next=notes(body.notes);
  const equal=(a:Entry,b:Entry)=>JSON.stringify(a)===JSON.stringify(b);
  for(const [id,entry] of old){
    const n=next.get(id);
    if(!n)insert(data,"trash",entry);
    else if(!equal(n,entry))insert(data,"version",entry);
  }
  if(!data.recovery)return;
  const counts=new Map<string,number>();
  data.recovery.rows=data.recovery.rows.filter(r=>{
    const n=next.get(r.note);
    if(n&&!old.has(r.note)&&r.kind==="trash"){
      if(equal(n,r.entry))return false;
      r.kind="version";
    }
    if(r.kind!=="version")return true;
    const count=(counts.get(r.note)??0)+1;
    counts.set(r.note,count);
    return count<=30;
  });
}
export function previewRecovery(data:PreviewData,req:RecoveryRequest){
  const store=data.recovery??={next:1,rows:[]};
  const rows=store.rows;
  switch(req.action){
    case "list":return rows.map(({entry,slot,...meta})=>meta);
    case "count":return rows.filter(r=>r.kind==="draft").length;
    case "draft":
      store.rows=rows.filter(r=>r.slot!==req.slot);
      return insert(data,"draft",req.entry,req.slot);
    case "clear":
      store.rows=rows.filter(r=>r.slot!==req.slot||r.id!==req.id);
      return;
    case "get":
    case "forget":{
      const row=rows.find(r=>r.id===req.id);
      if(!row)throw Error("恢复记录已变化");
      if(req.action==="get")return row.entry;
      if(row.kind!==req.kind)throw Error("记录类型已变化");
      store.rows=rows.filter(r=>r!==row&&!(row.kind==="trash"&&r.note===row.note&&r.kind==="version"));
    }
  }
}

export function noteChangeStatus(sync:Data["librarySync"],online:boolean){
  if(!sync?.allContent||!sync.notesPending)return "";
  return !sync.enabled?"笔记有修改 · 同步已暂停":online?"笔记修改待同步":"离线修改 · 联网后同步";
}
