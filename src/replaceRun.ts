import {readingCopy} from "./richBlocks.ts";

export function cleanPaste(text:string){
  return text.replace(/\r\n?/g,"\n").replace(/[\u0000\u200b\ufeff]/g,"").replace(/[\u00a0\u202f]/g," ");
}

export function literalText(next:string){
  return next.replace(/([\\`*_{}[\]<>|~$&])/g,"\\$1")
    .replace(/(^|\n)(\s*)([#>+-]|\d+[.)])(?=\s)/g,"$1$2\\$3")
    .replace(/\n/g,"  \n");
}

export function replaceRun(raw:string,rendered:string,run:{from:number;to:number;value:string},next:string){
  const {from,to,value}=run;
  if(value===next)return raw;
  const offset=raw===rendered?(at:number)=>at:readingCopy(raw).offset;
  return raw.slice(0,offset(from))+literalText(next)+raw.slice(offset(to));
}
