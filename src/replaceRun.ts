// Source offsets refer to the Markdown reading copy. Preserve the original
// math delimiters if the unchanged text can be aligned unambiguously.
export function replaceRun(raw:string,rendered:string,run:{from:number;to:number;value:string},next:string){
  const {from,to,value}=run;
  const original=rendered.slice(from,to);
  let start=from,source=raw;
  if(raw!==rendered){
    const first=raw.indexOf(original);
    if(first>=0&&first===raw.lastIndexOf(original))start=first;
    else source=rendered;
  }
  const escaped=next.replace(/([\\`*_{}[\]<>|~$])/g,"\\$1")
    .replace(/(^|\n)(\s*)([#>+-]|\d+[.)])(?=\s)/g,"$1$2\\$3")
    .replace(/\n/g,"  \n");
  if(value===next)return raw;
  return source.slice(0,start)+escaped+source.slice(start+original.length);
}
