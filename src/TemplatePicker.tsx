import {useLayoutEffect,useMemo,useRef,useState} from "react";
import type {Data,Entry,Item} from "./model";
import {readableNote} from "./noteTree";
import {fullPhoto,photoData,richTree,type CropBox} from "./richBlocks";
import {PhotoView} from "./PhotoCrop";
import {draftText,maxPictures,planTitle,shareableNote,shareNote,sharePlan,type SharedTemplate} from "./sharedTemplates";
import "./templatePicker.css";

type Change=(t:SharedTemplate|undefined)=>void;
type Props={d:Data;kind:SharedTemplate["kind"];onChange:Change};
type Source={src:string;crop?:CropBox;label:string};
function noteImages(note:Entry){
  const result:Source[]=[];
  const assets=note.document?.assets;
  const scan=(text:string,label:string)=>{
    if(!assets||!text.includes("zhishi-image"))return;
    const queue=[...richTree(text).children].reverse();
    while(queue.length){
      const node=queue.pop()!;
      if("children" in node)for(let i=node.children.length-1;i>=0;i--)queue.push(node.children[i]);
      if(node.type==="code"&&node.lang==="zhishi-image"){
        const p=photoData(node.value);
        if(p&&assets[p.id])result.push({label,src:assets[p.id],crop:p.crop});
      }
    }
  };
  scan(note.text,"正文");
  for(const [i,page] of (note.document?.pages??[]).entries()){
    const label="问答 "+(i+1);
    if(page.picture)result.push({label,src:page.picture});
    scan(page.answer,label);
  }
  return result.filter(p=>p.src.startsWith("data:image/png;base64,"));
}

// The notebook stores a crop rectangle over the original. Only export the
// visible pixels. Flatten transparency and do not forward original PNG chunks.
async function publicPicture({src,crop=fullPhoto}:Source){
  const img=new Image();
  img.src=src;
  await img.decode();
  const w=img.naturalWidth,h=img.naturalHeight;
  const x=Math.ceil(crop.x*w/1000),y=Math.ceil(crop.y*h/1000);
  const width=Math.floor((crop.x+crop.w)*w/1000)-x,height=Math.floor((crop.y+crop.h)*h/1000)-y;
  if(width<1||height<1)throw Error("选区过小。");
  // Isolate the crop before resizing so interpolation cannot sample pixels
  // outside the selected rectangle.
  const visible=await createImageBitmap(img,x,y,width,height);
  try{return flatten(visible)}finally{visible.close()}
}
function flatten(img:ImageBitmap){
  const {width,height}=img;
  const c=document.createElement("canvas");
  for(let scale=Math.min(1,2400/Math.max(width,height));scale>0;scale*=.75){
    c.width=Math.max(1,Math.round(width*scale));
    c.height=Math.max(1,Math.round(height*scale));
    const ctx=c.getContext("2d")!;
    ctx.fillStyle="#fff";
    ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(img,0,0,c.width,c.height);
    const url=c.toDataURL("image/png");
    if(url.length<=2_800_000)return url;
    if(Math.max(c.width,c.height)<500)break;
  }
  throw Error("配图过大。");
}

function selectPlans(items:Item[]){
  const branches=new Map<string,Item[]>();
  for(const item of items){
    const list=branches.get(item.parent)??[];
    list.push(item);
    branches.set(item.parent,list);
  }
  const seen=new Set<string>();
  const result:{item:Item;depth:number}[]=[];
  const pending=(branches.get("")??[]).map(item=>({item,depth:0})).reverse();
  while(pending.length){
    const {item,depth}=pending.pop()!;
    if(seen.has(item.id))continue;
    seen.add(item.id);
    result.push({item,depth});
    const children=branches.get(item.id)??[];
    for(let i=children.length-1;i>=0;i--)pending.push({item:children[i],depth:depth+1});
  }
  return result;
}

export function TemplatePicker({d,kind,onChange}:Props){
  const [id,pick]=useState("");
  const plans=useMemo(()=>kind==="plan"?selectPlans(d.items):[],[kind,d.items]);
  const notes=useMemo(()=>kind==="note"?d.notes.filter(shareableNote):[],[kind,d.notes]);
  const plan=plans.find(p=>p.item.id===id)?.item;
  const note=notes.find(n=>n.id===id);
  return <div className="st-picker">
    <label>{kind==="plan"?"我的计划书或任务分支":"我的知识笔记"}
      <select value={plan||note?id:""} onChange={e=>pick(e.target.value)}>
        <option value="">{kind==="plan"?"选择计划书或分支":"选择一篇知识笔记"}</option>
        {plans.map(({item,depth})=><option key={item.id} value={item.id}>
          {depth?"　".repeat(Math.min(depth,8))+"↳ ":""}{item.name}
        </option>)}
        {notes.map(n=><option key={n.id} value={n.id}>
          {readableNote(n).document.title} · {n.day}
        </option>)}
      </select>
    </label>
    {kind==="plan"?<small>分享所选分支及其全部下级任务，只含名称、层级和目标分钟。截止日期、完成状态、日程和专注记录留在本机。</small>
      :<small>只列出普通知识笔记，摘录和仅本机笔记不参与分享。分区、标签、会话来源、画板和学习进度不会附带。</small>}
    <EditCopy key={kind+"/"+id} items={d.items} plan={plan} note={note} onChange={onChange}/>
  </div>;
}
function EditCopy({items,plan,note,onChange}:{items:Item[];plan?:Item;note?:Entry;onChange:Change}){
  const [title,setTitle]=useState(()=>plan?planTitle(plan):note?readableNote(note).document.title:"");
  const [text,write]=useState(()=>note?draftText(note.text):"");
  const pages=note?.document?.pages??[];
  const [page,choose]=useState(0);
  const images=useMemo(()=>note?noteImages(note):[],[note]);
  const [chosen,setChosen]=useState<Map<number,string>>(()=>new Map());
  const [busy,lock]=useState(false),[warning,warn]=useState("");
  const callback=useRef(onChange);
  useLayoutEffect(()=>{callback.current=onChange});
  const result=useMemo(()=>{
    try{
      if(busy)return {};
      const value=plan?sharePlan(items,plan,title):note?shareNote(note,title,text,[...chosen.values()]):undefined;
      return {value};
    }catch(e){return {error:e instanceof Error?e.message:"请检查分享内容。"}}
  },[busy,plan,items,title,note,text,chosen]);
  useLayoutEffect(()=>{callback.current(result.value)},[result]);
  async function toggle(i:number){
    if(busy)return;
    warn("");
    const next=new Map(chosen);
    if(next.delete(i)){setChosen(next);return}
    if(next.size>=maxPictures)return warn("最多选择 "+maxPictures+" 张配图。");
    lock(true);
    try{
      next.set(i,await publicPicture(images[i]));
      setChosen(next);
    }catch{warn("配图无法处理，请在笔记中检查原图。")}
    finally{lock(false)}
  }
  if(!note&&!plan)return null;
  const selected=pages[page];
  return <>
    <label>公开标题<input maxLength={plan?120:240} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    {!!note&&<>
      <label>公开正文<textarea rows={6} value={text} onChange={e=>write(e.target.value)}
        placeholder="填写准备公开的内容，支持 Markdown 和公式。"/></label>
      <small>这里的改写不改变原笔记。已移除图片文件和互动组件，请检查正文中是否还有私人信息或原问答内容。</small>
      {!!selected&&<div className="st-append">
        <select aria-label="附加问答" value={page} onChange={e=>choose(Number(e.target.value))}>
          {pages.map((p,i)=><option value={i} key={i}>问答 {i+1} · {p.question.slice(0,60)}</option>)}
        </select>
        <button type="button" onClick={()=>write([text,draftText(selected.question),draftText(selected.answer)].filter(Boolean).join("\n\n"))}>追加到公开正文</button>
      </div>}
      {!!images.length&&<details>
        <summary>选择文末配图 · 已选 {chosen.size} / {images.length}</summary>
        <small>按选择顺序放在文末，仅保留裁切区域。请确认图中没有私人信息。</small>
        <div className="st-images">{images.map((im,i)=><label key={i}>
          <PhotoView src={im.src} crop={im.crop} alt={im.label+"图片 "+(i+1)}/>
          <span><input type="checkbox" checked={chosen.has(i)} disabled={busy} onChange={()=>void toggle(i)}/>{im.label} · 图 {i+1}</span>
        </label>)}</div>
      </details>}
      {busy&&<small>正在生成公开配图…</small>}
      {warning&&<small role="alert">{warning}</small>}
    </>}
    {result.error&&<small role="alert">{result.error}</small>}
  </>;
}

export function TemplatePreview({value:t}:{value:SharedTemplate}){
  return <div className="st-preview">
    <strong>{t.title}</strong>
    {t.kind==="plan"?<>
      <small>{t.rows.length} 项任务{t.target?" · 总目标 "+t.target+" 分钟":""} · 导入时新建独立计划书</small>
      <div className="st-tree">{t.rows.map((r,i)=><div key={i} style={{paddingLeft:Math.min(r.level,9)*14}}>
        <span>{r.level>9?"第 "+(r.level+1)+" 层 ":r.level?"↳ ":""}{r.name}</span>
        {r.target>0&&<small>{r.target} 分钟</small>}
      </div>)}</div>
    </>:<>
      <small>{t.text.length.toLocaleString()} 字符 · {t.pictures.length} 张配图 · 导入到知识笔记的「共享笔记」分区</small>
      <div className="st-copy">{t.text}
        {t.pictures.map((src,i)=><img key={i} loading="lazy" src={src} alt={"配图 "+(i+1)}/>)}
      </div>
    </>}
  </div>;
}
