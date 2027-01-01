import {useRef,useState} from "react";
import type {Intake} from "./noteIntake";
import {addSegment,sceneNote,type Scene,type SegmentAnswer} from "./liveScenes";

export type SaveLiveNote=(items:Intake[],target:string)=>Promise<unknown>;
type Draft={title:string;text:string};
type Props={scene:Scene;answer?:SegmentAnswer;save:SaveLiveNote};
export function LiveNotebook({scene,answer,save}:Props){
  const [drafts,update]=useState<Partial<Record<Scene,Draft>>>({});
  const [status,report]=useState<{scene:Scene;text:string}>();
  const saving=useRef(false);
  const [busy,lock]=useState(false);
  const editor=useRef<HTMLTextAreaElement>(null);
  if(scene==="自由提问")return null;
  const draft=drafts[scene];
  function change(value?:Draft){
    update(old=>({...old,[scene]:value}));
    report(undefined);
  }
  function append(){
    if(!answer||answer.scene!==scene)return;
    try{
      change({title:draft?.title??scene+" · 片段笔记",text:addSegment(draft?.text??"",answer)});
      requestAnimationFrame(()=>{
        const el=editor.current;
        if(el){el.scrollTop=el.scrollHeight;el.scrollIntoView({block:"nearest"})}
      });
    }catch(e){report({scene,text:(e as Error).message})}
  }
  async function commit(){
    if(!draft||saving.current)return;
    saving.current=true;lock(true);
    try{
      const note=sceneNote(scene,draft.title,draft.text);
      await save([note],"");
      update(old=>({...old,[scene]:undefined}));
      report({scene,text:"已保存到「知识笔记 → 实时陪伴」。"});
    }catch(e){report({scene,text:e instanceof Error?e.message:"保存失败，草稿仍在，请重试。"})}
    finally{saving.current=false;lock(false)}
  }
  if(!answer&&!draft&&status?.scene!==scene)return null;
  return <div className="live-notebook">
    {answer&&<button disabled={busy} onClick={append}>{draft?"追加到片段草稿":"整理为笔记"}</button>}
    {draft&&<>
      <b>{scene} · 保存前核对</b>
      <input aria-label="片段笔记标题" disabled={busy} value={draft.title} maxLength={100}
        onChange={e=>change({...draft,title:e.target.value})}/>
      <textarea aria-label="片段笔记正文" disabled={busy} value={draft.text} ref={editor} rows={6} maxLength={20000}
        onChange={e=>change({...draft,text:e.target.value})}/>
      <small>只保存编辑后的文字，时间从共享开始计算。可继续追加，停止采集会清空未保存的草稿。</small>
      <div className="live-send">
        <button disabled={busy} onClick={()=>change()}>放弃草稿</button>
        <button className="primary" disabled={busy||!draft.text.trim()||!draft.title.trim()} onClick={()=>void commit()}>
          {busy?"保存中…":"确认保存笔记"}
        </button>
      </div>
    </>}
    {status?.scene===scene&&<p role="status">{status.text}</p>}
  </div>;
}
