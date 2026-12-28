// Keep regular code separate from executable demo fences and picture metadata.
export type Snippet={language:string;body:string};
export function readSnippet(text:string):Snippet|undefined{
  const start=/^([~]{3,}|\x60{3,})([\w+.#-]{0,64})[ \t]*\r?\n/.exec(text);
  if(!start||/^(zhishi-|math$)/i.test(start[2]))return;
  const [opening,fence,language]=start;
  const rest=text.slice(opening.length);
  const close=new RegExp("^ {0,3}"+fence[0]+"{"+fence.length+",}[ \\t]*$","m").exec(rest);
  if(!close||close.index+close[0].length!==rest.length)return;
  return {language,body:rest.slice(0,close.index).replace(/\r?\n$/,"")};
}

export function snippetSource(code:Snippet){
  let length=3;
  for(const m of code.body.matchAll(/^ {0,3}(~{3,})[ \t]*$/gm))length=Math.max(length,m[1].length+1);
  const fence="~".repeat(length);
  return fence+code.language+"\n"+code.body+"\n"+fence;
}

export function indentSnippet(body:string,from:number,to:number,unindent:boolean){
  const start=from?body.lastIndexOf("\n",from-1)+1:0;
  const stop=to>from&&body[to-1]==="\n"?to-1:to;
  const end=body.indexOf("\n",stop);
  const segment=body.slice(start,end<0?undefined:end);
  const lines=segment.split("\n");
  const next=lines.map(line=>unindent?line.replace(/^(?:\t| {1,2})/,""):"  "+line);
  const inserted=next.join("\n");
  const result=body.slice(0,start)+inserted+body.slice(start+segment.length);
  return {body:result,from:Math.max(start,from+next[0].length-lines[0].length),
    to:Math.max(start,to+inserted.length-segment.length)};
}

// The marked part is the editable slot, never saved as a placeholder token.
export const texTemplates=[
  ["分数","\\frac{#a#}{b}"],["根号","\\sqrt{#x#}"],["上标","{#x#}^{2}"],["下标","{#x#}_{i}"],
  ["求和","\\sum_{i=1}^{n} #i#"],["积分","\\int_{a}^{b} #f(x)#\\,dx"],
  ["矩阵","\\begin{bmatrix} #a# & b \\\\ c & d \\end{bmatrix}"],
  ["极限","\\lim_{x\\to 0} #f(x)#"],["导数","\\frac{d}{dx}\\left(#f(x)#\\right)"],
  ["向量","\\vec{#v#}"],["绝对值","\\left|#x#\\right|"],
  ["分段函数","f(x)=\\begin{cases} #x# & x\\ge 0 \\\\ -x & x<0 \\end{cases}"],
  ["对齐推导","\\begin{aligned} #a# &= b+c \\\\ &= d \\end{aligned}"],
] as const;

export function putTemplate(value:string,from:number,to:number,pattern:string){
  const [prefix,slot,suffix]=pattern.split("#");
  const content=value.slice(from,to)||slot;
  const start=from+prefix.length;
  return {value:value.slice(0,from)+prefix+content+suffix+value.slice(to),
    start,end:start+content.length};
}
