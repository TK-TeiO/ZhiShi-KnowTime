
import {revisionOf,unpackLayout,type Layout} from "./noteLayout.ts";
import {mathText,richTree} from "./richBlocks.ts";
import {plainProse} from "./noteProse.ts";

export type ParagraphPosition={key:string;offset:number;cell?:string;label:string};
// Match the Markdown renderer, including the formula rewrite and cell boundaries.
// Count duplicates so a newly ambiguous link never points to a guessed paragraph.
export function paragraphPositions(text:string,layout?:Layout):ParagraphPosition[]{
  const parts=unpackLayout(text,layout)??[{source:text,id:undefined}];
  const rows:ParagraphPosition[]=[];
  const counts=new Map<string,number>();
  for(const part of parts){
    const source=mathText(part.source);
    for(const node of richTree(source).children){
      if(!node.position||!["paragraph","heading","list","blockquote"].includes(node.type))continue;
      const offset=node.position.start.offset;
      if(offset===undefined)continue;
      const content=plainProse(source.slice(offset,node.position.end.offset)).trim().replace(/\s+/g," ");
      if(!content)continue;
      const key=revisionOf(content);
      counts.set(key,(counts.get(key)??0)+1);
      rows.push({key,offset,cell:part.id,label:content.slice(0,80)});
    }
  }
  const seen=new Map<string,number>();
  for(const row of rows){
    const ordinal=(seen.get(row.key)??0)+1;
    seen.set(row.key,ordinal);
    row.key+="."+ordinal+"."+counts.get(row.key);
  }
  return rows;
}

// Return positions in the original UTF-16 string so browser ranges are exact.
export function textPositions(source:string,needle:string,limit=1000){
  const term=needle.trim().replace(/\s+/g," ");
  if(!term)return [];
  const literal=term.replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/ /g,"\\s+");
  const hits:{start:number;end:number}[]=[];
  for(const m of source.matchAll(new RegExp(literal,"giu"))){
    hits.push({start:m.index!,end:m.index!+m[0].length});
    if(hits.length>=limit)break;
  }
  return hits;
}
