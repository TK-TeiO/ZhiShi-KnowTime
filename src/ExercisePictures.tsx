import {useState} from "react";
import {Plus,Undo2} from "lucide-react";
import {BookSelection,areaStyle} from "./BookSelection";
import {questionImages,maxImages,maxCovers,type QuestionImage,type QuestionSetup,type QuestionRow} from "./bookPractice";

type Props={row:QuestionRow;photos:string[];setup:QuestionSetup;reveal:boolean;change?:(v:QuestionSetup)=>void};
export function ExercisePictures({row,photos,setup,reveal,change}:Props){
  const images=questionImages(setup);
  const available=photos.filter(id=>!images.some(p=>p.photo===id));
  function commit(list:QuestionImage[]){
    const [first,...more]=list;
    change?.({...setup,photo:first?.photo??"",visible:first?.visible??100,covers:first?.covers,more:more.length?more:undefined});
  }
  return <>
    {change&&!!images.length&&<small>在图上拖框遮住答案，可框多处。滑块可隐藏图片下部。核对答案时显示原图。</small>}
    {images.map((item,i)=>{
      const src=photos.includes(item.photo)?row.note.document?.assets?.[item.photo]:undefined;
      const replace=(delta:Partial<QuestionImage>)=>commit(images.map((p,j)=>j===i?{...p,...delta}:p));
      const covers=item.covers??[];
      return <div className="ex-photo-row" key={item.photo}>
        {change&&<div className="ex-tools"><label>题图 {i+1}
          <select value={item.photo} onChange={e=>replace({photo:e.target.value,visible:100,covers:undefined})}>
            {!src&&<option value={item.photo} disabled>图片已失效</option>}
            {photos.map((id,k)=>id===item.photo||available.includes(id)?<option key={id} value={id}>
              第 {k+1} 张 · {row.refs.find(r=>r.anchor==="photo:"+id)?.label}
            </option>:null)}
          </select></label>
          {i>0&&<button onClick={()=>{const next=[...images];next.splice(i,1);next.splice(i-1,0,item);commit(next)}}>上移</button>}
          <button onClick={()=>commit(images.filter((_,j)=>j!==i))}>移除题图</button>
        </div>}
        {src&&<MaskedPicture src={src} item={item} reveal={reveal} change={change?replace:undefined}/>}
        {src&&change&&<><label>显示上方 {item.visible}%<input type="range" min="1" max="100" value={item.visible} onChange={e=>replace({visible:+e.target.value})}/></label>
          {!!covers.length&&<div className="ex-tools"><small>已遮挡 {covers.length} / {maxCovers} 处</small>
            <button onClick={()=>replace({covers:covers.slice(0,-1)})}><Undo2/>撤销遮挡</button>
            <button onClick={()=>replace({covers:undefined})}>清除遮挡</button>
          </div>}</>}
      </div>;
    })}
    {change&&available.length>0&&images.length<maxImages&&<button onClick={()=>commit([...images,{photo:available[0],visible:100}])}>
      <Plus/>{images.length?"追加题图":"添加题图"}</button>}
  </>;
}
function MaskedPicture({src,item,reveal,change}:{src:string;item:QuestionImage;reveal:boolean;change?:(v:Partial<QuestionImage>)=>void}){
  const [ratio,set]=useState(0);
  const scale=reveal?1:item.visible/100,covers=item.covers??[];
  return <div className="ex-picture" style={{aspectRatio:ratio?String(ratio/scale):undefined,height:ratio?undefined:0}}>
    <img src={src} alt="练习题图" draggable={false} onLoad={e=>set(e.currentTarget.naturalWidth/e.currentTarget.naturalHeight)}/>
    {!reveal&&<div className="ex-masks" style={{height:100/scale+"%"}}>
      {covers.map((a,i)=><span key={i} style={areaStyle(a)} aria-label="答案已遮挡"/>)}
    </div>}
    {change&&covers.length<maxCovers&&<BookSelection label="框选答案遮挡区" choose={box=>change({covers:[...covers,{...box,y:box.y*scale,h:box.h*scale}]})}/>}
  </div>;
}
