import type { Root, RootContent, PhrasingContent } from "mdast";
import { richTree, readingCopy } from "./richBlocks.ts";
import { literalText } from "./replaceRun.ts";
import { packLayout, unpackLayout, type Layout } from "./noteLayout.ts";

// Only these paired, attribute-free inline tokens are styling. Raw HTML stays inert.
export function noteStyles() {
  return (tree: Root) => {
    function visit(parent: Root | RootContent) {
      if (!("children" in parent)) return;
      const result: RootContent[] = [];
      const stack: {name:string; index:number}[] = [];
      for (const child of parent.children) {
        visit(child);
        const token = child.type === "html" && /^<(\/?)(mark|small|big|strong|em|del)>$/.exec(child.value);
        if (token && !token[1]) {
          if(stack.length>=64)return;
          stack.push({name:token[2],index:result.length});
        }
        else if (token && stack.at(-1)?.name === token[2]) {
          const {name,index} = stack.pop()!;
          const children = result.splice(index+1) as PhrasingContent[];
          const start = result.pop()!.position?.start, end = child.position?.end;
          result.push({type:"emphasis",data:{hName:name},children,
            position:start && end ? {start,end} : undefined});
          continue;
        }
        result.push(child);
      }
      parent.children = result;
    }
    visit(tree);
  };
}

export function plainProse(text:string){
  return text.replace(/<\/?(?:mark|small|big|strong|em|del)>/g,"");
}

export function webAddress(value:string) {
  const text = value.trim();
  if (!/^https?:\/\//i.test(text) || /[\s<>\\\u0000-\u001f]/.test(text)) return;
  try {
    const url = new URL(text);
    if (url.username || url.password || !url.hostname) return;
    return url.href.replace(/\(/g,"%28").replace(/\)/g,"%29").replace(/&/g,"&amp;");
  } catch { return; }
}

export type PickText = {
  from:number; to:number; value:string; start:number; end:number; cell?:string;
};

// A new note starts in a textarea. Apply the same text-only boundaries there.
export function newNoteSelection(raw:string,start:number,end:number){
  const {text,offset}=readingCopy(raw);
  const picks:PickText[]=[];
  function visit(node:Root|RootContent) {
    if("children" in node)node.children.forEach(visit);
    if(node.type!=="text")return;
    const from=node.position?.start.offset,to=node.position?.end.offset;
    if(from===undefined||to===undefined||offset(to)<=start||offset(from)>=end)return;
    const value=text.slice(from,to);
    const a=Math.max(0,start-offset(from)), b=Math.min(value.length,end-offset(from));
    if(value.slice(a,b).trim())picks.push({from,to,value,start:a,end:b});
  }
  visit(richTree(text));
  return picks;
}
type Interval = {from:number;to:number};
type Change = Interval & {text:string};
type Wrap = Interval & {name:string;left:number;right:number};
export type Action = "strong" | "mark" | "small" | "big" | "normal" | "bullets" | "numbers"
  | "unstrong" | "unmark" | "unlink" | {url:string} | {replace:string};

// A rendered character may be an escaped delimiter, an entity or a CRLF pair.
// Unaligned selections are rejected instead of guessing at an offset in the note.
function sourceRange(text:string, pick:PickText):Interval {
  const {from,to,value,start,end} = pick;
  const raw = text.slice(from,to);
  if (raw === value) return {from:from+start,to:from+end};
  const offsets = [from];
  let i=0, j=0;
  const entity = /&(?:#x[\da-f]+|#\d+|[a-z]\w*);/iy;
  while (i<raw.length && j<value.length) {
    entity.lastIndex=i;
    const token = raw[i]==="&" && entity.exec(raw);
    if (token && (raw.length-i > value.length-j)) {
      i+=token[0].length;
      if (value.codePointAt(j)!>0xffff) { offsets.push(from+i); j++; }
    } else if (raw[i]==="\\" && raw[i+1]===value[j] && /[!-/:-@[-`{-~]/.test(value[j])) i+=2;
    else if (raw[i]==="\r" && value[j]==="\n") i+=raw[i+1]==="\n"?2:1;
    else if (raw[i]===value[j]) i++;
    else break;
    j++;
    offsets.push(from+i);
  }
  if (i!==raw.length || j!==value.length) throw Error("这段文字含有特殊标记，请在高级编辑里修改。");
  return {from:offsets[start],to:offsets[end]};
}

function wrappers(text:string) {
  const root=richTree(text);
  noteStyles()(root);
  const found:Wrap[]=[];
  function visit(node:Root|RootContent) {
    if (!("children" in node)) return;
    const from=node.position?.start.offset,to=node.position?.end.offset;
    if (from!==undefined && to!==undefined) {
      const name=node.type==="emphasis"?node.data?.hName??"em":node.type==="delete"?"del":node.type;
      if (name==="link" || name==="linkReference") {
        const left=node.children[0]?.position?.start.offset, right=node.children.at(-1)?.position?.end.offset;
        if(left!==undefined && right!==undefined)found.push({from,to,left,right,name:"link"});
      } else if (["mark","big","small","strong","em","del"].includes(name)) {
        const md=node.type==="strong"?2:node.type==="delete"?(text.startsWith("~~",from)?2:1)
          :node.type==="emphasis"&&!node.data?.hName?1:0;
        found.push({from,to,name,left:from+(md||name.length+2),right:to-(md||name.length+3)});
      }
    }
    node.children.forEach(visit);
  }
  visit(root);
  return found;
}

function lists(text:string, ranges:Interval[], ordered:boolean) {
  const starts=new Set<number>();
  for (const {from,to} of ranges) {
    let at=text.lastIndexOf("\n",from-1)+1;
    while(at<to){
      starts.add(at);
      const end=text.indexOf("\n",at);
      if(end<0)break;
      at=end+1;
    }
  }
  const rows=Array.from(starts).sort((a,b)=>a-b).map(start=>{
    const end=text.indexOf("\n",start);
    const line=text.slice(start,end<0?undefined:end);
    const [,indent,prefix=""]=line.match(/^((?:[ \t]*> ?)*[ \t]*)((?:[-+*]|\d+[.)])[ \t]+)?/)!;
    return {from:start+indent.length,to:start+indent.length+prefix.length,prefix};
  });
  const remove=rows.every(r=>r.prefix && /^\d/.test(r.prefix)===ordered);
  return rows.map(({from,to},i)=>({from,to,text:remove?"":ordered?(i+1)+". ":"- "}));
}

const unchanged = "选区已变化，请重新选择。";
function patch(raw:string, picks:PickText[], action:Action) {
  const {text,offset}=readingCopy(raw);
  const ranges=picks.map(p=>sourceRange(text,p));
  const changes:Change[]=[];
  if (action==="bullets" || action==="numbers") changes.push(...lists(text,ranges,action==="numbers"));
  else if (typeof action==="object" && "replace" in action) {
    const replacement=literalText(action.replace);
    const byStart=new Map(replacement?[]:wrappers(text).map(w=>[w.left,w]));
    for(const range of ranges){
      // Removing a complete label must not leave an empty link or a row of stars.
      let {from,to}=range;
      for(let w=byStart.get(from);w && w.right===to && w.from<from;w=byStart.get(from)){
        from=w.from;to=w.to;
      }
      changes.push({from,to,text:replacement});
    }
  } else {
    const marks=wrappers(text);
    const removed=new Set<Wrap>();
    const split=new Set<Wrap>();
    function remove(w:Wrap) {
      if(removed.has(w))return;
      removed.add(w);
      // Split the requested style at the selection boundaries. If another
      // style is nested inside, close and reopen it in the same order.
      const covered=ranges.filter(r=>r.from>=w.left && r.to<=w.right);
      const inside=marks.filter(m=>m.from>=w.left && m.to<=w.right);
      let start=covered[0].from, end=covered.at(-1)!.to;
      for(const child of inside.slice().reverse()){
        if(child.left===start)start=child.from;
        if(child.right===end)end=child.to;
      }
      function boundary(at:number,token:string){
        const inner=inside.filter(m=>m.left<at && m.right>at);
        if(inner.some(m=>m.name==="link"))throw Error("请选中完整的链接文字再调整外层样式。");
        for(const m of inner)split.add(m);
        const before=inner.slice().reverse().map(m=>"</"+m.name+">").join("");
        const after=inner.map(m=>"<"+m.name+">").join("");
        changes.push({from:at,to:at,text:before+token+after});
      }
      const open=w.name!=="link" && w.left<start;
      const close=w.name!=="link" && w.right>end;
      if(open)boundary(start,"</"+w.name+">");
      if(close)boundary(end,"<"+w.name+">");
      changes.push({from:w.from,to:w.left,text:open?"<"+w.name+">":""},
        {from:w.right,to:w.to,text:close?"</"+w.name+">":""});
    }
    for (const range of ranges) {
      const {from,to}=range;
      const parents=marks.filter(w=>w.left<=from && w.right>=to);
      const link=parents.find(w=>w.name==="link");
      if(link && text[link.from]!=="[")throw Error("自动识别的网址请直接修改原文。");
      if(action==="unlink" || typeof action==="object"){
        if(link){
          if(action==="unlink")remove(link);
          else changes.push({from:link.right,to:link.to,text:"]("+action.url+")"});
        }else if(typeof action==="object"){
          changes.push({from,to,text:"["+text.slice(from,to)+"]("+action.url+")"});
        }
        continue;
      }
      const size=["normal","small","big"].includes(action);
      const clear=action==="unstrong"||action==="unmark";
      const existing=parents.filter(w=>size?["small","big"].includes(w.name):w.name===(clear?action.slice(2):action));
      if(!size && !clear && existing.length)continue;
      for(const w of existing)remove(w);
      if(!clear && action!=="normal")changes.push({from,to,text:"<"+action+">"+text.slice(from,to)+"</"+action+">"});
    }
    // In CJK text, inserting punctuation next to ** can invalidate both
    // Markdown delimiters. Convert just the affected pair to inline tokens.
    const boundaries=new Set(changes.flatMap(c=>[c.from,c.to]));
    for(const w of marks){
      if(removed.has(w) || w.name==="link" || text[w.from]==="<")continue;
      if(split.has(w) || boundaries.has(w.left) || boundaries.has(w.right)){
        changes.push({from:w.from,to:w.left,text:"<"+w.name+">"},
          {from:w.right,to:w.to,text:"</"+w.name+">"});
      }
    }
  }
  changes.sort((a,b)=>a.from-b.from || a.to-b.to);
  const chunks:string[]=[];
  let cursor=0;
  for (const change of changes) {
    const from=offset(change.from), to=offset(change.to);
    if(from<cursor || to<from || to>raw.length)throw Error(unchanged);
    chunks.push(raw.slice(cursor,from),change.text);
    cursor=to;
  }
  return chunks.join("")+raw.slice(cursor);
}

export function changeProse(text:string,layout:Layout|undefined,picks:PickText[],action:Action){
  const cells=unpackLayout(text,layout);
  if(!cells || !layout){
    if(picks.some(p=>p.cell!==undefined))throw Error(unchanged);
    return {text:patch(text,picks,action),layout:undefined};
  }
  const byCell=new Map<string,PickText[]>();
  for(const pick of picks){
    if(!pick.cell)throw Error(unchanged);
    if(!byCell.has(pick.cell))byCell.set(pick.cell,[]);
    byCell.get(pick.cell)!.push(pick);
  }
  const next=cells.map(cell=>{
    const parts=byCell.get(cell.id);
    if(!parts)return cell;
    byCell.delete(cell.id);
    return {...cell,source:patch(cell.source,parts,action)};
  });
  if(byCell.size)throw Error(unchanged);
  return packLayout(next,layout.widths);
}
