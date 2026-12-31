import {useRef,useState} from "react";
import {Eraser,PenLine,Redo2,Undo2,Plus,ChevronLeft,ChevronRight} from "lucide-react";
import {colors,inkSize,maxSheets,maxPoints,maxStrokes,type Stroke} from "./ink";
import {InkPaths,InkSurface} from "./InkSurface";

type Sheets=Stroke[][];
type PadProps={pages?:Sheets;initial?:number;save?:(ink:Sheets,sheet:number)=>void};
const blank:Sheets=[[]];
const tools=["蓝笔","红笔","绿笔","黑笔"];
const ratio=.76;
export function ExercisePad({pages,initial,save}:PadProps){
  const sheets=pages?.length?pages:blank;
  const [at,turn]=useState(initial??0),page=Math.min(at,sheets.length-1);
  const [pen,pick]=useState(0),[message,say]=useState("");
  const undo=useRef<Stroke[][][]>([]),redo=useRef<Stroke[][][]>([]);
  const lines=sheets[page];
  function write(next:Stroke[],mode:"push"|"undo"|"redo"="push"){
    const all=sheets.map((row,i)=>i===page?next:row);
    const size=inkSize(all);
    if(size.strokes>maxStrokes||size.points>maxPoints){
      say("本次手写已达到容量上限，新笔画未保存。可擦除部分笔迹，或用文字继续。");return;
    }
    const stack=((mode==="undo"?redo:undo).current[page]??=[]);
    stack.push(lines);if(stack.length>40)stack.shift();
    if(mode==="push")redo.current[page]=[];
    else (mode==="undo"?undo:redo).current[page].pop();
    say("");save?.(all,page);
  }
  function go(index:number){
    say("");turn(index);
    if(save)save(index===sheets.length?[...sheets,[]]:sheets,index);
  }
  return <div className="ex-pad">
    {save&&<div className="ex-tools">
      {colors.map((color,i)=><button key={color} aria-label={tools[i]} title={tools[i]} aria-pressed={pen===i} onClick={()=>pick(i)}>
        <PenLine style={{color}}/></button>)}
      <button title="按笔擦除" aria-label="擦除笔画" aria-pressed={pen<0} onClick={()=>pick(-1)}><Eraser/></button>
      <button title="撤销" aria-label="撤销手写" disabled={!undo.current[page]?.length} onClick={()=>write(undo.current[page].at(-1)!,"undo")}><Undo2/></button>
      <button title="重做" aria-label="重做手写" disabled={!redo.current[page]?.length} onClick={()=>write(redo.current[page].at(-1)!,"redo")}><Redo2/></button>
      <button disabled={!lines.length} onClick={()=>write([])}>清空本页</button>
    </div>}
    {save?<InkSurface key={page} label="手写演算区" className="ex-paper" lines={lines} ratio={ratio} color={colors[pen]??colors[0]}
      tool={pen<0?"擦":"笔"} commit={write}/>:
      <svg className="ex-paper" aria-label="手写记录" viewBox="0 0 1000 760"><InkPaths lines={lines} ratio={ratio}/></svg>}
    <div className="ex-tools">
      <button aria-label="上一张草稿" disabled={!page} onClick={()=>go(page-1)}><ChevronLeft/></button>
      <small>演算纸 {page+1} / {sheets.length}</small>
      <button aria-label="下一张草稿" disabled={page+1===sheets.length} onClick={()=>go(page+1)}><ChevronRight/></button>
      {save&&<button disabled={sheets.length>=maxSheets} onClick={()=>go(sheets.length)}><Plus/>加一页</button>}
    </div>
    {message&&<p role="alert">{message}</p>}
  </div>;
}
