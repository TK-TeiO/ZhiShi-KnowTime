import { tagKey, withoutAddresses } from "./answerKnowledge.ts";
import { topicTags, type FilingRule } from "./noteFiling.ts";
import type { Entry } from "./model";
import { buildNoteTree, sectionPath } from "./noteTree.ts";

// Only the new text goes to the model. The directory and historical metadata stay here.
const key = (s:string) => tagKey(s.normalize("NFKC").trim()).replace(/\s+/g,"");
const parts = (s:string) => sectionPath(s).split("/").filter(Boolean).map(key);
const generic = /^(?:其他|其它|杂项|未分类|待整理|摘录|学习笔记|笔记|例题|基础|原理|概念|练习|总结|错题|介绍|概述|入门|应用|基础知识|知识点|复习|常见问题)$/;
const useful = (s:string) => s.length>=2 && !generic.test(s);
const suffix = (a:string[], b:string[]) => {
  let n=0;
  while(n<a.length && n<b.length && a[a.length-1-n]===b[b.length-1-n]) n++;
  return n;
};

export function filingCatalog(notes:Entry[], excludeId="") {
  const library=notes.filter(n=>n.kind==="知识笔记" && n.id!==excludeId);
  const paths=[...buildNoteTree(library).byPath.keys()].filter(p=>p && !generic.test(key(p)));
  const folders=paths.map(path=>({path, units:parts(path), tags:new Set<string>(), occupied:false}));
  const index=new Map(folders.map(f=>[f.path,f]));
  for (const note of library) {
    const doc=note.document;
    if(!doc) continue;
    const folder=index.get(sectionPath(doc.section));
    if(!folder)continue;
    folder.occupied=true;
    for(const tag of topicTags(doc.tags ?? doc.pages.flatMap(page=>page.tags??[])))
      folder.tags.add(key(tag));
  }
  return folders;
}

type Catalog=ReturnType<typeof filingCatalog>;
type Topic={title:string;tags:string[];category:string};
type Decision={section:string;reason:string};
const pending:Decision={section:"待整理",reason:"多个已有分区同样匹配，请手动选定"};
const existing=(section:string):Decision=>({section,reason:"复用已有分区"});

// 同名分区优先比较其上级。目录有多余的前缀时，沿用已经存在的较短完整分支。
function pick(matches:Catalog, proposed:string[], clues:Set<string>) {
  if(!matches.length)return;
  const ranked=matches.map(f=>{
    const common=suffix(f.units,proposed);
    const context=f.units.slice(0,-1).filter(k=>clues.has(k)).length;
    return {f, score:common*10+Math.min(context,9)};
  }).sort((a,b)=>b.score-a.score || a.f.units.length-b.f.units.length || a.f.path.localeCompare(b.f.path));
  const best=ranked[0].f;
  const tied=ranked.filter(m=>m.score===ranked[0].score);
  if(tied.length===1)return existing(best.path);
  if(best.units.length>=2 && tied.every(m=>suffix(m.f.units,best.units)===best.units.length))
    return existing(best.path);
  const exact=tied.find(m=>m.f.units.join("/")===proposed.join("/"));
  return exact ? existing(exact.f.path) : pending;
}

export function resolveSection(catalog:Catalog, topic:Topic, rules:FilingRule[]=[], content=""):Decision {
  const proposed=parts(topic.category);
  const draft=sectionPath(topic.category);
  const fresh={section:draft||"待整理",reason:draft?"保存时建立新分区":"未找到匹配分区"};
  if(!catalog.length)return fresh;
  const tags=new Set(topicTags(topic.tags).map(key).filter(useful));
  const matched=rules.filter(r=>Array.isArray(r?.tags) && typeof r.section==="string" && r.tags.every(t=>typeof t==="string") && topicTags(r.tags).length && r.tags.every(t=>tags.has(key(t))) &&
    catalog.some(f=>f.path===sectionPath(r.section))).sort((a,b)=>b.tags.length-a.tags.length);
  if(matched.length){
    if(matched.some(r=>r.tags.length===matched[0].tags.length && r.section!==matched[0].section))return pending;
    return {section:sectionPath(matched[0].section),reason:"使用已保存的归档规则"};
  }
  const clues=new Set([...proposed,...tags]);
  const text=withoutAddresses(topic.title+"\n"+content.slice(0,12000)).normalize("NFKC").toLowerCase();
  const words=new Set(text.split(/[^a-z0-9]+/));
  const mentioned=(name:string)=>/^[a-z0-9]+$/.test(name) ? words.has(name) : text.includes(name);
  const leaf=proposed.at(-1);
  const exact=catalog.filter(f=>f.units.join("/")===proposed.join("/"));
  const strong=catalog.filter(f=>suffix(f.units,proposed)>=2);
  if(strong.length) {
    const result=pick(strong,proposed,clues)!;
    // 两条路径只差外层目录，避免继续把同一个主题分散到新旧两处。
    const equivalent=strong.filter(f=>f.units.length>=2 && suffix(f.units,proposed)===f.units.length);
    if(equivalent.length>1) return existing(equivalent.sort((a,b)=>a.units.length-b.units.length)[0].path);
    return result;
  }
  if(exact.length)return existing(exact[0].path);
  // 在现有分区中已能找到明确的上级时，不能只因末级同名就放到别的学科。
  const parentName=proposed.at(-2);
  const knownParent=parentName && useful(parentName) && catalog.some(f=>f.units.at(-1)===parentName);
  const same=catalog.filter(f=>f.units.at(-1)===leaf && leaf && useful(leaf) &&
    (!knownParent || f.units.includes(parentName!)));
  if(same.length>1) {
    for(const f of same) for(const ancestor of f.units.slice(0,-1))
      if(useful(ancestor) && mentioned(ancestor))clues.add(ancestor);
  }
  const hit=pick(same,proposed,clues);
  if(hit && hit!==pending)return hit;
  // 当模型细分到更小的知识点，先找已有的具体上级或由标签确认的主题。
  const ranked=catalog.map(f=>{
    const name=f.units.at(-1)!;
    if(!useful(name))return {f,score:0};
    const parent=proposed.lastIndexOf(name);
    const shared=[...tags].filter(t=>t!==name && !f.units.includes(t) && f.tags.has(t));
    const inText=mentioned(name);
    const anchored=f.units.slice(0,-1).some(p=>clues.has(p));
    const subtopic=parent>=0 && parent<proposed.length-1 && (parent===0 ? f.occupied && f.units.length>1 && !catalog.some(other=>other.units.at(-1)===leaf) : suffix(f.units,proposed.slice(0,parent+1))>=2);
    const byTag=tags.has(name) && (!proposed.length || anchored || !proposed.includes(name));
    const score=(subtopic?9:byTag?7:inText && !proposed.includes(name)?5:0)
      +(shared.length>=2 || (shared.length && anchored) ? 4+Math.min(3,shared.length):0);
    return {f,score};
  }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score);
  if(ranked.length) return pick(ranked.filter(r=>r.score===ranked[0].score).map(r=>r.f),proposed,clues)!;
  if(hit)return hit;
  // 若确需新建主题，也尽可能沿用所属的本地父目录。
  for(let i=proposed.length-1;i>0;i--){
    const prefix=proposed.slice(0,i);
    const parent=pick(catalog.filter(f=>f.units.at(-1)===prefix.at(-1)),prefix,clues);
    if(!parent || parent===pending)continue;
    const tail=draft.split("/").slice(i);
    const path=[parent.section,...tail].join("/");
    if(path.length<=120 && path.split("/").length<=8 && path!==draft)
      return {section:path,reason:"在已有分区下创建子分区"};
    break;
  }
  return fresh;
}
