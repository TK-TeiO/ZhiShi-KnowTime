import { buildPrompt } from "./conversations.ts";
import { clip, clipStart, grounding, lookup, material, matchesPassageScope, maxSources,
  type Evidence, type Locator, type Passage, type Scope } from "./knowledgeBase.ts";
import type { Entry } from "./model";

type Excerpt = {start:number; length:number};
const changed = "所选资料或范围已变化。请核对原文，重新勾选后再发送。";

// A locator identifies the original block. The optional coordinates identify
// the exact preview inside it, without duplicating any text in the journal.
function spanFor(text:string, position:number, preview:string):Excerpt|null {
  if(text===preview)return null;
  const start=clipStart(text,position);
  const visible=preview.slice(start?1:0);
  const reachesEnd=start+visible.length===text.length&&text.endsWith(visible);
  return {start,length:visible.length-(reachesEnd?0:1)};
}

function sameRef(a:Locator,b:Locator){
  return a.noteId===b.noteId && a.page===b.page && a.block===b.block && a.version===b.version;
}

export function sentPreview(evidence:Evidence,index:number,result:ReturnType<typeof lookup>){
  const part=evidence.excerpts?.[index],ref=evidence.refs[index];
  if(!part||!ref||result.state||!result.passage||!sameRef(result.passage.ref,ref))return;
  const {start,length}=part;
  const body=result.passage.text;
  const end=start+length;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(length)||start<0||length<1||length>1280||
    end>body.length||length===body.length)return;
  return (start?"…":"")+body.slice(start,end)+(end<body.length?"…":"");
}

// Re-resolve the preview against the live library *before* creating the prompt.
// Clip using the selected search hit, never an arbitrary string from UI state.
export function prepareLibraryQuestion(notes:Entry[],question:string,selection:Passage[],strict:boolean,scope:Scope={}){
  if(!question.trim())return "请先输入要问的问题。";
  if(!selection.length||selection.length>maxSources)return "请选择 1 至 "+maxSources+" 段资料。";
  const rows:Passage[]=[];
  const excerpts:(Excerpt|null)[]=[];
  for(const row of selection){
    const {note,passage:p,state}=lookup(notes,row.ref);
    if(!note||!p||state||!matchesPassageScope(note,p,scope)
      ||p.title!==row.title||p.part!==row.part||p.section!==row.section)return changed;
    if(rows.some(item=>sameRef(item.ref,p.ref)))return "同一段材料只能选择一次。";
    const position=row.clipAt??0;
    if(!Number.isSafeInteger(position)||position < -1||position>p.text.length)return changed;
    const text=clip(p.text,position);
    if(text!==row.text)return changed;
    excerpts.push(spanFor(p.text,position,text));
    rows.push({...p,text});
  }
  const plan=buildPrompt([],question,material(rows),false,undefined,grounding(strict));
  if(!plan.prompt)return "问题和材料太长，请缩短问题或少选几段。";
  const evidence:Evidence={strict,refs:rows.map(p=>p.ref),...(excerpts.some(Boolean)?{excerpts}:{})};
  return {plan,evidence};
}
