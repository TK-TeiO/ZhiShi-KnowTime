import {useMemo,useState} from "react";
import {ArrowLeft} from "lucide-react";
import {bankFile,figures,type Bank} from "./questionBank";
import {volumeList} from "./bankVolumes";
import type {PracticeIndex} from "./bookPractice";
import {BankCompare} from "./BankCompare";
import {ProblemText} from "./ProblemText";

export function BankPreview({bank,old,journal,accept,back,share,rollback,blocked,subjectCount}:{
  bank:Bank;old?:Bank;journal:PracticeIndex["journal"];accept:(next:Bank)=>void;
  back:()=>void;share:(next:Bank)=>void;rollback:boolean;blocked:string;subjectCount?:number;
}){
  const [scope,select]=useState(""),[expanded,expand]=useState(""),[max,more]=useState(30);
  const same=useMemo(()=>old&&bankFile(old)===bankFile(bank),[bank,old]);
  const volumes=useMemo(()=>volumeList(bank),[bank]);
  const selected=scope===""?undefined:volumes[+scope];
  const list=selected?bank.questions.filter(q=>(q.volume??"")===selected.name):bank.questions;
  const multi=volumes.length>1;
  return <div className="qb-panel">
    <div className="qb-line"><button onClick={back}><ArrowLeft/>返回题库</button><strong>{rollback?"切换版本":"安装前预览"}</strong></div>
    <h2>{bank.title}</h2>
    <p>{bank.author||"未署名"} · 第 {bank.edition} 版 {bank.year&&" · "+bank.year} · {volumes.length} 卷 · {bank.questions.length} 题 · {bank.questions.filter(q=>q.answer.trim()).length} 份答案 · {volumes.reduce((n,v)=>n+v.images,0)} 张题图</p>
    {bank.revisionNote&&<p>版本说明　{bank.revisionNote}</p>}
    {old&&<BankCompare before={old} after={bank} journal={journal}/>}
    {blocked&&<p role="alert">{blocked}</p>}
    <div className="qb-line">
      <button className="tb-cta" disabled={!!blocked||!!same} onClick={()=>accept(bank)}>
        {subjectCount?"确认安装 · "+subjectCount+" 个年份":old?same?"相同版本已安装":rollback?"恢复这一版":"确认替换":"安装到我的题库"}</button>
      {old&&!rollback&&<button onClick={()=>accept({...bank,id:crypto.randomUUID(),title:bank.title.slice(0,94)+"（副本）"})}>另存副本</button>}
      {!subjectCount&&<button onClick={()=>share(bank)}>保存题库文件</button>}
    </div>
    <p>{old?"替换时只保留最近一次旧版，另存副本独立计进度。":"安装后可离线练习，无需配置 AI 或解压题图。"}整理者与版本由文件提供，请核对来源。</p>
    {multi&&<label>按卷预览（安装包含全部试卷）
      <select aria-label="按卷预览" value={scope} onChange={e=>{select(e.target.value);expand("");more(30)}}>
        <option value="">全部试卷</option>
        {volumes.map((v,i)=><option value={i} key={v.name}>{v.name||"未分卷"} · {v.total} 题 / {v.answered} 份答案 / {v.images} 张题图</option>)}
      </select>
    </label>}
    <div className="qb-side">{list.slice(0,max).map((q,i)=><details key={q.id} open={expanded===q.id}>
      <summary onClick={e=>{e.preventDefault();expand(expanded===q.id?"":q.id)}}>{q.volume}　{q.number||i+1}　{q.topic}　{q.question.slice(0,65)||"图片题"}</summary>
      {expanded===q.id&&<>
        {q.points&&<b>{q.points} 分</b>}<pre><ProblemText text={q.question}/></pre>{figures(q).map((src,i)=><img key={i} src={src} alt={"预览题图 "+(i+1)}/>)}
        <pre><ProblemText text={(q.hint?"提示　"+q.hint+"\n":"")+"参考答案　"+(q.answer||"缺答案")+(q.ai?" · AI 整理":"")}/></pre>
      </>}
    </details>)}
    {max<list.length&&<button onClick={()=>more(max+30)}>再看 30 题</button>}</div>
  </div>;
}
