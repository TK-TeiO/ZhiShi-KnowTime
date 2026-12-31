import {memo} from "react";
import Formula from "./Formula";

// Text and bounded math only. Never interpret imported Markdown links, HTML or app blocks.
export const ProblemText=memo(function ProblemText({text}:{text:string}){
  const math=/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|\$([^\n$]+?)\$/g;
  const chunks=[];
  let pos=0;
  for(const m of text.matchAll(math)){
    if(chunks.length>=120)break;
    chunks.push(text.slice(pos,m.index));
    chunks.push(<Formula key={m.index} tex={m[1]??m[2]??m[3]??m[4]} block={!!(m[1]||m[2])}/>);
    pos=m.index!+m[0].length;
  }
  chunks.push(text.slice(pos));
  return <>{chunks}</>;
});
