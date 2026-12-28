import type { Entry } from "./model";
import { noteTags } from "./noteSearch.ts";
import { tagKey } from "./answerKnowledge.ts";
import { validLinks, hasStudyPage } from "./noteLinks.ts";
import { inSection, readableNote, sectionPath } from "./noteTree.ts";
import type { Box, XY } from "./noteBoard";

// Store only adjustments in the local library. A map never owns a copy of a note.
export type SectionLayout = {
  down?:boolean;
  otherMoved?:Record<string,XY>;
  moved?: Record<string, XY>;
  ai?: import("./mapAI").Relation[];
  expanded?: string[];
  added?: [string,string][];
  hidden?: string[];
};
export type MapBook = Record<string, SectionLayout>;
export type Branch = {
  id:string; title:string; depth:number; tone:number; count:number;
  children:Branch[]; note?:Entry; tags:string[];
};
export type Link = {id:string; a:string; b:string; kind:"tree"|"tag"|"reference"|"manual"|"ai"; label:string; reason?:string};
export type MapNode = Branch & Box;
export const mapKey=(path:string|null)=>path===null?"all":"section:"+path;
export const pairKey=(a:string,b:string)=>JSON.stringify(a<b?[a,b]:[b,a]);

export function sectionGraph(notes:Entry[],scope:string|null) {
  const root:Branch={id:"root",title:scope===null?"全部笔记":scope.split("/").pop()||"未分类",
    depth:0,tone:0,count:0,children:[],tags:[]};
  const nodes=new Map([[root.id,root]]);
  const edges=new Map<string,Link>();
  const ordered=notes.filter(n=>n.id&&n.kind==="知识笔记"&&inSection(sectionPath(n.document?.section),scope))
    .sort((a,b)=>a.id.localeCompare(b.id));
  function link(a:string,b:string,kind:Link["kind"],label:string){
    const id=pairKey(a,b);
    if(a!==b&&!edges.has(id)&&nodes.has(a)&&nodes.has(b))edges.set(id,{a,b,id,kind,label});
  }
  function add(parent:Branch,id:string,title:string,note?:Entry){
    const node:Branch={id,title,note,depth:parent.depth+1,count:note?1:0,
      tone:parent===root?parent.children.length%5:parent.tone,children:[],tags:note?noteTags(note):[]};
    parent.children.push(node);
    nodes.set(id,node);
    link(parent.id,id,"tree","所属分区");
    return node;
  }
  for(const note of ordered){
    if(nodes.has("n:"+note.id))continue;
    const path=sectionPath(note.document?.section);
    let parent=root;
    root.count++;
    if(path!==scope){
      let full=scope||"";
      for(const part of path.slice(scope?scope.length+1:0).split("/")){
        full=full?full+"/"+part:part;
        const id="f:"+full;
        parent=nodes.get(id)??add(parent,id,part||"未分类");
        parent.count++;
      }
    }
    add(parent,"n:"+note.id,readableNote(note).document.title||"未命名笔记",note);
  }
  const members=new Map<string,Branch[]>();
  const leaves:Branch[]=[];
  const walk=(p:Branch)=>{
    if(p.note){leaves.push(p);return}
    p.children.sort((a,b)=>Number(!!a.note)-Number(!!b.note)||a.title.localeCompare(b.title,"zh-CN",{numeric:true}));
    p.children.forEach(walk);
  };
  walk(root);
  for(const n of leaves){
    if(n.note?.document)for(const l of validLinks(n.note.document)){
      const target=nodes.get("n:"+l.noteId);
      if(hasStudyPage(target?.note,l.page))link(n.id,target!.id,"reference","笔记引用");
    }
    for(const tag of n.tags){
      const k=tagKey(tag);
      if(!k||k===tagKey(root.title))continue;
      const group=members.get(k)??[];
      group.push(n);members.set(k,group);
    }
  }
  // Short chains keep shared concepts visible without building a complete graph.
  for(const [key,group] of [...members].sort((a,b)=>a[1].length-b[1].length)){
    if(group.length>Math.max(8,root.count*.65))continue;
    for(let i=1;i<group.length;i++){
      const n=group[i];
      link(group[i-1].id,n.id,"tag","#"+n.tags.find(t=>tagKey(t)===key));
    }
  }
  return {root,nodes,leaves,edges};
}
export type Graph=ReturnType<typeof sectionGraph>;

export function mapLinks(g:Graph,layout:SectionLayout){
  const hidden=new Set(layout.hidden), out=new Map(g.edges);
  for(const id of hidden)out.delete(id);
  for(const [a,b] of layout.added??[]){
    const id=pairKey(a,b);
    if(a!==b&&g.nodes.has(a)&&g.nodes.has(b)&&!hidden.has(id)&&!out.has(id))
      out.set(id,{id,a,b,kind:"manual",label:"手动关联"});
  }
  for(const r of layout.ai??[]){
    const id=pairKey(r.a,r.b);
    if(g.nodes.get(r.a)?.note&&g.nodes.get(r.b)?.note&&!hidden.has(id))
      out.set(id,{...r,id,kind:"ai"});
  }
  return [...out.values()];
}
export function toggleLink(g:Graph,s:SectionLayout,a:string,b:string):SectionLayout{
  if(a===b||!g.nodes.has(a)||!g.nodes.has(b))return s;
  const id=pairKey(a,b), hidden=new Set(s.hidden);
  if(g.edges.has(id)||s.ai?.some(l=>pairKey(l.a,l.b)===id)){
    if(hidden.has(id))hidden.delete(id);else hidden.add(id);
    return {...s,hidden:[...hidden]};
  }
  const added=(s.added??[]).filter(([x,y])=>pairKey(x,y)!==id);
  if(added.length===(s.added?.length??0)||hidden.has(id))added.push([a,b]);
  hidden.delete(id);
  return {...s,added,hidden:[...hidden]};
}

export function rotateMap(layout:SectionLayout):SectionLayout{
  return {...layout,down:!layout.down,moved:layout.otherMoved??{},otherMoved:layout.moved};
}
export function arrangeMap(g:Graph,layout:SectionLayout,heights:Record<string,number>){
  const expanded=new Set(layout.expanded);
  const boxes=new Map<string,MapNode>();
  let y=0,left=0;
  function place(n:Branch,level:number):MapNode{
    const open=n.note&&expanded.has(n.id);
    const w=n.note?(open?660:302):n.depth?180:192;
    const h=n.note?(open?heights[n.id]||245:146):n.depth?58:76;
    const x=n.depth*264;
    const kids=n.children.map(child=>place(child,level+h+76));
    if(layout.down){
      const center=(c:Box)=>c.x+c.w/2;
      const across=kids.length?(center(kids[0])+center(kids[kids.length-1])-w)/2:left;
      if(!kids.length)left+=w+40;
      else if(n.depth)left+=24;
      const node={...n,x:across,y:level,w,h};
      boxes.set(n.id,node);
      return node;
    }
    const middle=(c:Box)=>c.y+c.h/2;
    const top=kids.length?(middle(kids[0])+middle(kids[kids.length-1])-h)/2:y;
    if(!kids.length)y+=h+28;
    else if(n.depth)y+=12;
    const node={...n,x,y:top,w,h};
    boxes.set(n.id,node);
    return node;
  }
  place(g.root,0);
  // Keep user positions fixed when new notes arrive. Make room for the actual
  // height of an open card without overwriting the saved compact positions.
  const pinned:MapNode[]=[],free:MapNode[]=[];
  for(const node of boxes.values()){
    const p=layout.moved?.[node.id];
    if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)){
      node.x=p.x;node.y=p.y;pinned.push(node);
    }else free.push(node);
  }
  function clear(node:Box,obstacles:Box[]){
    for(const r of obstacles)if(node.x<r.x+r.w+16&&node.x+node.w+16>r.x&&node.y<r.y+r.h+18&&node.y+node.h+18>r.y)
      node.y=r.y+r.h+18;
  }
  if(expanded.size&&pinned.length){
    const settled:MapNode[]=[];
    for(const node of pinned.sort((a,b)=>a.y-b.y)){
      clear(node,settled);settled.push(node);settled.sort((a,b)=>a.y-b.y);
    }
  }
  if(pinned.length){
    const obstacles=[...pinned].sort((a,b)=>a.y-b.y);
    for(const node of free.sort((a,b)=>a.y-b.y)){
      const old=node.y;
      clear(node,obstacles);
      if(node.y!==old){obstacles.push(node);obstacles.sort((a,b)=>a.y-b.y)}
    }
  }
  return boxes;
}

// Put short relationship labels beside the curves and separate coincident
// midpoints (for example two pairs that span the same group of notes).
export function labelPositions(ai:Link[],boxes:Map<string,MapNode>){
  const slots=new Map<string,XY>();
  const taken:number[]=[];
  const side=Math.max(0,...ai.flatMap(l=>[l.a,l.b].map(id=>{const n=boxes.get(id)!;return n.x+n.w})));
  ai.forEach((l,i)=>{
    const a=boxes.get(l.a)!,b=boxes.get(l.b)!;
    const middle=(a.y+Math.min(73,a.h/2)+b.y+Math.min(73,b.h/2))/2;
    let y=middle;
    for(let k=1;taken.some(v=>Math.abs(y-v)<78);k++){
      y=middle+Math.ceil(k/2)*78*(k%2?1:-1);
    }
    taken.push(y);
    slots.set(l.id,{x:side+44+(i%4)*16,y});
  });
  return slots;
}
