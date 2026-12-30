import {bookOf, date, type Data, type Item, type Log} from "./model.ts";
import {revisionOf} from "./noteLayout.ts";
import type {Card} from "./recall.ts";
import {lookup,matchesScope,passages,type Locator} from "./knowledgeBase.ts";
import {fabrics,type Fabric,type Outfit} from "./petOutfit.ts";

export type Lesson = {
  id:string; cardId:string; revision:string; task:string; day:string; lookId:string;
  source:"自己核对"|"AI 陪练"|"本机演算"; outcome:"待练习"|"借助提示"|"已讲清"|"独立变式";
  summary:string; variant?:string; variantKey?:string;
  passage?:Locator; retry?:boolean;
};
export type Award = {
  kind:"练习册"|"常来坐坐"|"章节书签"|"专题小教员"|"学士帽";
  key:string; day:string; lookId:string; basis:string; evidence?:string[]; rule:1;
};
export const stageKinds=["普通阶段","重大阶段","最终阶段"] as const;
export type StageKind=typeof stageKinds[number];
export type BookGrowth = {
  stageKind?:StageKind;
  completedStages?:{goal:string;day:string}[];
  bookId:string; lookId?:string; goal?:string; pin?:string;
  worn?:{cap?:string;badge?:string}; fabric?:Fabric; onCap?:boolean;
  awards:Award[]; lessons:Lesson[];
};
export function growthOf(d:Data,id:string):BookGrowth {
  return d.growth?.find(g=>g.bookId===id)??{bookId:id,awards:[],lessons:[]};
}
export function replaceGrowth(d:Data,g:BookGrowth) {
  return [...(d.growth??[]).filter(b=>b.bookId!==g.bookId),g];
}
export function studyingBook(d:Data){
  return d.active?.bookId || (d.active && bookOf(d.items,d.active.task)) || d.book;
}
export const lookOf=(d:Data,id:string)=>growthOf(d,id).lookId || d.petId || "qwen-q";
export function changeLook(d:Data,lookId:string):Partial<Data>{
  const g=growthOf(d,studyingBook(d));
  return g.lookId ? {growth:replaceGrowth(d,{...g,lookId})} : {petId:lookId};
}
export function pinned(g:BookGrowth) {
  return g.awards.find(a=>a.key===g.pin)?.kind??"";
}
// Before 0.52 a book had a single pin. Keep the last selection readable by older builds.
export function wearing(g:BookGrowth) {
  const cap=g.awards.find(a=>a.kind==="学士帽"&&a.key===(g.worn?g.worn.cap:g.pin));
  const badge=g.awards.find(a=>a.kind!=="学士帽"&&a.key===(g.worn?g.worn.badge:g.pin));
  return {cap:cap?.key,badge:badge?.key};
}
export function outfitOf(g:BookGrowth):Outfit {
  const slots=wearing(g);
  const badge=g.awards.find(a=>a.key===slots.badge)?.kind;
  return {cap:!!slots.cap,badge:badge==="学士帽"?undefined:badge,onCap:!!g.onCap,
    fabric:g.fabric&&Object.hasOwn(fabrics,g.fabric)?g.fabric:"midnight"};
}
export function toggleWear(g:BookGrowth,key:string):BookGrowth {
  const award=g.awards.find(a=>a.key===key);
  if(!award)return g;
  const worn=wearing(g);
  const slot=award.kind==="学士帽"?"cap":"badge";
  const remove=worn[slot]===key;
  worn[slot]=remove?undefined:key;
  return {...g,worn,pin:remove?(worn.cap??worn.badge??""):key};
}
export function cardRevision(c:Card) {
  return revisionOf(JSON.stringify([c.kind,c.question,c.answer,c.why]));
}
const textOnly=(p:{text:string})=>!/(?:data:image\/|zhishi-image\b|!\[[^\]]*\]\(|<img\b)/i.test(p.text);
export function practicePassages(d:Data,id:string){
  const note=d.notes.find(n=>n.id===id);
  return note&&matchesScope(note,{note:id})?passages(note).filter(textOnly):[];
}
export function practicePassage(d:Data,ref:Locator){
  const note=d.notes.find(n=>n.id===ref.noteId);
  if(!note||!matchesScope(note,{note:ref.noteId}))return;
  const found=lookup([note],ref);
  return !found.state&&found.passage&&textOnly(found.passage)?found.passage:undefined;
}
export function lessonKey(l:Pick<Lesson,"cardId"|"revision"|"passage">){
  const p=l.passage;
  return JSON.stringify(p?["note",p.noteId,p.page,p.block,p.version]:["card",l.cardId,l.revision]);
}
export function currentLesson(d:Data,l:Lesson){
  if(l.passage)return !l.cardId&&l.revision===l.passage.version&&!!practicePassage(d,l.passage);
  return !!d.reviewCards?.some(c=>c.id===l.cardId&&cardRevision(c)===l.revision);
}
// Lessons are newest first. Only a later independent success can close a personal request.
export function practicePoints(g:BookGrowth){
  const result=new Map<string,{marked:Lesson;success?:Lesson}>();
  const successes=new Map<string,Lesson>();
  for(const l of g.lessons){
    const key=lessonKey(l);
    if(l.retry===true&&!result.has(key))result.set(key,{marked:l,success:successes.get(key)});
    if(l.outcome==="独立变式"&&(l.variant||l.variantKey))successes.set(key,l);
  }
  return [...result.values()].sort((a,b)=>Number(!!a.success)-Number(!!b.success));
}
export const dayThreshold=10*60000;
function owners(items:Item[]) {
  const parent=new Map(items.map(i=>[i.id,i.parent]));
  const roots=new Map<string,string>();
  for(const i of items){
    let id=i.id;
    const path=new Set<string>();
    while(id && parent.has(id) && !path.has(id) && !roots.has(id)){
      path.add(id);
      if(!parent.get(id)) { roots.set(id,id); break; }
      id=parent.get(id)!;
    }
    for(const k of path)roots.set(k,roots.get(id)??"");
  }
  return roots;
}
// Resolve pre-upgrade records while the original task still exists. Never match titles.
export function anchorLogs(items:Item[],logs:Log[]) {
  const roots=owners(items);
  return logs.map(l=>!l.bookId && roots.get(l.task)?{...l,bookId:roots.get(l.task)}:l);
}
function focus(logs:Log[]) {
  const days=new Map<string,number>();
  let total=0,until=-Infinity;
  for(const {start,end} of logs.sort((a,b)=>a.start-b.start)){
    let t=Math.max(until,start);
    if(t>=end) continue;
    total+=end-t;
    until=end;
    while(t<end){
      const dt=new Date(t),day=date(dt);
      const stop=Math.min(end,dt.setHours(24,0,0,0));
      if(!(stop>t))break;
      days.set(day,(days.get(day)??0)+stop-t);
      t=stop;
    }
  }
  return {total,days,regular:[...days.values()].filter(n=>n>=dayThreshold).length};
}
function indexed(d:Data) {
  const roots=owners(d.items), logs=new Map<string,Log[]>(), groups=new Map<string,Item[]>();
  const parents=new Set(d.items.map(i=>i.parent));
  for(const item of d.items){
    const root=roots.get(item.id);
    if(!root || !item.parent || parents.has(item.id)) continue;
    if(!groups.has(root))groups.set(root,[]);
    groups.get(root)!.push(item);
  }
  for(const l of d.logs){
    const root=l.bookId||roots.get(l.task);
    if(!root || !Number.isSafeInteger(l.start)||!Number.isSafeInteger(l.end)||l.end<=l.start ||
      l.end-l.start>31*86400000 || !Number.isFinite(+new Date(l.end)))continue;
    if(!logs.has(root))logs.set(root,[]);
    logs.get(root)!.push(l);
  }
  return (id:string)=>{
    const tasks=groups.get(id)??[];
    return {...focus(logs.get(id)??[]),tasks,done:tasks.filter(t=>t.done).length};
  };
}
export function progress(d:Data,id:string){return indexed(d)(id)}
function grant(g:BookGrowth,a:Omit<Award,"rule">,pin=false):BookGrowth{
  if(g.awards.some(old=>old.key===a.key))return g;
  const next:BookGrowth={...g,awards:[{...a,rule:1},...g.awards]};
  return pin?toggleWear(next,a.key):next;
}
// Only durable logs and current leaf tasks count. Earned keepsakes survive edits and long breaks.
export function reconcile(d:Data,day:string) {
  const stats=indexed(d);
  const cards=new Set(d.reviewCards?.map(c=>c.id));
  const result:BookGrowth[]=[];
  for(const root of d.items.filter(i=>!i.parent)){
    let g=growthOf(d,root.id);
    const {total,regular,done,tasks}=stats(root.id);
    const who={day,lookId:lookOf(d,root.id)};
    if(total>=dayThreshold)g=grant(g,{...who,key:"start",kind:"练习册",basis:"本书累计专注满 10 分钟"});
    if(regular>=3)g=grant(g,{...who,key:"regular",kind:"常来坐坐",basis:"有 3 天各学满 10 分钟"});
    if(done && done===tasks.length)g=grant(g,{...who,key:"chapter",kind:"章节书签",basis:"当时的 "+done+" 项末级任务全部完成"});
    const keep=(l:Lesson)=>l.passage?
      d.notes.some(n=>n.id===l.passage!.noteId&&n.kind==="知识笔记"):cards.has(l.cardId);
    if(g.lessons.some(l=>!keep(l)))g={...g,lessons:g.lessons.filter(keep)};
    if(g.lookId||g.goal||g.completedStages?.length||g.awards.length||g.lessons.length)result.push(g);
  }
  return result;
}
export function completedGoal(g:BookGrowth,goal=g.goal?.trim()){
  return !!goal&&(g.completedStages?.some(s=>s.goal===goal)||g.awards.some(a=>a.key==="goal/"+goal));
}
export function isMajor(kind?:StageKind){
  return kind==="重大阶段"||kind==="最终阶段";
}
// Completion is explicitly confirmed by the learner. Legacy goals are ordinary by default.
export function completeStage(g:BookGrowth,lookId:string,day:string){
  const goal=g.goal?.trim();
  if(!goal||completedGoal(g,goal))return g;
  if(!isMajor(g.stageKind))return {...g,completedStages:[{goal,day},...(g.completedStages??[])]};
  return grant(g,{kind:"学士帽",key:"goal/"+goal,day,lookId,basis:"本人确认完成"+g.stageKind+"「"+goal+"」"},true);
}
export function addLesson(g:BookGrowth,l:Lesson,c:Card) {
  if(g.lessons.some(x=>x.id===l.id))return g;
  if(l.passage){
    if(c.id||l.cardId||l.revision!==l.passage.version||revisionOf(c.question)!==l.revision)return g;
  }else if(l.cardId!==c.id||cardRevision(c)!==l.revision)return g;
  return {...g,lessons:[l,...g.lessons]};
}
export function teacherEvidence(g:BookGrowth,c:Card){
  const rev=cardRevision(c);
  const lessons=g.lessons.filter(l=>!l.passage&&l.cardId===c.id&&l.revision===rev);
  for(const variant of lessons){
    if(variant.outcome!=="独立变式"||!variant.variant)continue;
    const explained=lessons.find(l=>l.outcome==="已讲清"&&l.day<variant.day);
    if(explained)return [explained,variant];
  }
}
export function honorTeacher(g:BookGrowth,c:Card,lookId:string,day:string) {
  const pair=teacherEvidence(g,c);
  if(!pair)return g;
  return grant(g,{kind:"专题小教员",key:"teach/"+c.id,day,lookId,
    basis:pair[0].day+" 讲清原理，"+pair[1].day+" 独立完成变式 · 本人确认",evidence:pair.map(l=>l.id)},true);
}
