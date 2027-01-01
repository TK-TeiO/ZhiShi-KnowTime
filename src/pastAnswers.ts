type Item={str:string;hasEOL:boolean}|{type:string};
export function readAnswerLines(items:Item[],widths:string){
  let lines="";
  for(const i of items)if("str" in i)lines+=i.str+(i.hasEOL?"\n":"");
  const keys=lines.split("\n").map(line=>line.replace(/\s/g,"")).flatMap(s=>s.match(/^(?:答案)?([A-GT]{3,})$/)?.[1]??[]).join("");
  const letters:string[]=[];
  let offset=0;
  for(const c of widths){
    const n=Number(c);
    if(!n||offset+n>keys.length)return [];
    letters.push(keys.slice(offset,offset+n));offset+=n;
  }
  return offset===keys.length?letters:[];
}
