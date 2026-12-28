import {imeKey} from "./noteKeys";
import { useRef, useState } from "react";
import { IndentDecrease, IndentIncrease, WrapText } from "lucide-react";
import { indentSnippet, type Snippet } from "./noteSnippets";

const languages=["python","js","ts","java","cpp","c","csharp","go","rust","sql","html","css","json","bash","powershell","markdown"];
export function SnippetEditor({code,change,blur}:{
  code:Snippet;change:(value:Snippet,typing?:boolean)=>void;blur:()=>void;
}){
  const field=useRef<HTMLTextAreaElement>(null);
  const [wrap,set]=useState(false);
  function indent(remove:boolean){
    const el=field.current!;
    const next=indentSnippet(code.body,el.selectionStart,el.selectionEnd,remove);
    if(next.body===code.body)return;
    change({...code,body:next.body});
    requestAnimationFrame(()=>{
      el.focus({preventScroll:true});
      el.setSelectionRange(next.from,next.to);
    });
  }
  return <div className="ns-edit">
    <div className="nr-actions">
      <select aria-label="代码语言" value={code.language} onChange={e=>change({...code,language:e.target.value})}>
        <option value="">纯文本</option>
        {code.language&&!languages.includes(code.language)&&<option>{code.language}</option>}
        {languages.map(language=><option key={language}>{language}</option>)}
      </select>
      <button title="减少缩进 Ctrl+[" aria-label="减少缩进" onClick={()=>indent(true)}><IndentDecrease/></button>
      <button title="增加缩进 Ctrl+]" aria-label="增加缩进" onClick={()=>indent(false)}><IndentIncrease/></button>
      <button aria-pressed={wrap} onClick={()=>set(!wrap)}><WrapText/>换行</button>
      <span className="spacer"/><small>{code.body.split("\n").length} 行</small>
    </div>
    <textarea ref={field} aria-label="代码内容" spellCheck={false} wrap={wrap?"soft":"off"}
      placeholder="粘贴或输入代码，无需填写 Markdown 围栏" value={code.body}
      onBlur={blur} onChange={e=>change({...code,body:e.target.value},true)}
      onKeyDown={e=>{
        if(imeKey(e.nativeEvent)||e.altKey)return;
        if((e.ctrlKey||e.metaKey)&&(e.key==="["||e.key==="]")){
          e.preventDefault();indent(e.key==="[");
        }
      }}/>
  </div>;
}
