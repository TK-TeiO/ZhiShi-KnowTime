import {openBank} from "./bankStorage";
import {useEffect,useRef,useState} from "react";
import {ArrowLeft,Download,Upload} from "lucide-react";
import {call,type Data} from "./model";
import {ask} from "./PromptHost";
import {figures,type Bank} from "./questionBank";
import {TemplatePicker,TemplatePreview} from "./TemplatePicker";
import {type SharedTemplate} from "./sharedTemplates";
import {checkedAddress,ext,fingerprint,kinds,names,prepare,reason,saveFile,size,submission,submitPage,type Kind,type Package} from "./resourceFiles";

type Props={d:Data;locked:boolean;active:boolean;onBusy:(busy:boolean)=>void};
function ReviewBank({bank}:{bank:Bank}){
  const [index,select]=useState(0);
  const q=bank.questions[index];
  return <div>
    <h3>{bank.title} · 第 {bank.edition} 版</h3>
    <p>{bank.author||"未署名"}　{bank.year}　{bank.revisionNote}</p>
    <p>共 {bank.questions.length} 题。分享全部题目、选项、图片、提示和答案，排除作答、草稿、旧版及本机教材定位。</p>
    <select value={index} onChange={e=>select(Number(e.target.value))} aria-label="逐题检查">
      {bank.questions.map((v,i)=><option key={v.id} value={i}>{v.volume} · {v.number||i+1} {v.topic}　{v.question.slice(0,28)}</option>)}
    </select>
    <pre>{q.question}</pre>{figures(q).map((p,i)=><img key={i} src={p} alt={"题图 "+(i+1)}/>)}
    <pre>{q.hint}{"\n"}参考答案　{q.answer}</pre>
  </div>;
}
export function PublishResource({d,locked,active,onBusy}:Props){
  const [kind,pick]=useState<Kind>("bank"),[id,choose]=useState("");
  const [template,edit]=useState<SharedTemplate>();
  const [pack,set]=useState<Package>(),[busy,lock]=useState(false);
  const [problem,warn]=useState(""),[notice,say]=useState("");
  const bank=d.questionBanks?.find(b=>b.id===id);
  function message(text:string){say(text);warn("")}
  async function work(fn:()=>Promise<void>){
    message("");lock(true);onBusy(true);
    try{await fn()}catch(e){warn(reason(e))}finally{lock(false);onBusy(false)}
  }
  async function ready(){
    if(kind==="bank"&&bank)set(await prepare({kind,bank:await openBank(bank)}));
    if(kind!=="bank"&&template?.kind===kind)set(await prepare({kind,value:template}));
  }
  return <fieldset disabled={busy||locked}>
    <div style={pack?{display:"none"}:undefined}>
      <div className="rs-line">{kinds.map(k=><button key={k} aria-pressed={kind===k}
        onClick={()=>{if(kind!==k){pick(k);edit(undefined);message("")}}}>{names[k]}</button>)}</div>
      <div className="rs-box">{kind==="bank"?<>
        <label>选择已安装的题库
          <select value={bank?.id||""} onChange={e=>choose(e.target.value)}>
            <option value="">请选择题库</option>
            {d.questionBanks?.map(b=><option value={b.id} key={b.id}>{b.title} · {b.questions.length} 题</option>)}
          </select>
        </label>
        {!d.questionBanks?.length&&<p>请先在「题库」中制作并确认入库。</p>}
      </>:<TemplatePicker key={kind} d={d} kind={kind} onChange={edit}/>}</div>
      <p>先在本机制作分享副本，预览后再决定是否上传。原内容不会被修改。</p>
      <button className="tb-cta" disabled={kind==="bank"?!bank:template?.kind!==kind} onClick={()=>void work(ready)}>预览分享内容</button>
    </div>
    {pack&&<>
      <div className="rs-line"><button onClick={()=>{set(undefined);message("")}}><ArrowLeft/>返回修改</button><b>分享预览 · {names[kind]} · {size(pack.bytes)}</b></div>
      <div className="rs-box rs-review">{pack.asset.kind==="bank"?<ReviewBank bank={pack.asset.bank}/>:<TemplatePreview value={pack.asset.value}/>}</div>
      <div className="rs-line"><button className="tb-cta" onClick={()=>{saveFile(pack.fileName,pack.raw);message("已请求保存分享文件。可直接交给朋友，或自行托管。")}}><Download/>保存分享文件</button>
        <small>{pack.fileName}</small></div>
      <PublishForm pack={pack} active={active} work={work} say={message}/>
    </>}
    {problem&&<p role="alert">{problem}</p>}
    {(notice||busy)&&<p role="status">{busy?"正在处理，请稍候…":notice}</p>}
  </fieldset>;
}
function PublishForm({pack,active,work,say}:{pack:Package;active:boolean;work:(fn:()=>Promise<void>)=>Promise<void>;say:(s:string)=>void}){
  const {asset,title,raw,fileName,sha256,bytes}=pack;
  const [repo,target]=useState(""),secret=useRef<HTMLInputElement>(null);
  const [confirmed,allow]=useState(false),[hosted,uploaded]=useState("");
  const [url,link]=useState(""),[author,sign]=useState(asset.kind==="bank"?asset.bank.author:"");
  const [version,tag]=useState(asset.kind==="bank"?String(asset.bank.edition):"1");
  const [description,describe]=useState(""),[license,rights]=useState("");
  const [submitted,finish]=useState(false);
  useEffect(()=>{if(!active&&secret.current)secret.current.value=""},[active]);
  async function upload(){
    const token=secret.current?.value.trim();
    if(secret.current)secret.current.value="";
    if(!token||!repo.trim())throw Error("请输入本人公开仓库和仅供这次上传的令牌。");
    if(!confirmed||!await ask({title:"将这份资料公开到 GitHub？",subject:repo.trim()+"/resources/"+fileName,
      message:"《"+title+"》上传后任何人可读取和复制。GitHub 会记录账号和提交历史。删除文件也可能保留历史副本。此次只新增这一份文件，不会自动进入精选目录。",
      action:"确认公开上传",danger:true}))return;
    const address=await call<string>("publish_resource",{repo:repo.trim(),fileName,token,content:raw});
    checkedAddress(address,asset.kind);
    uploaded(address);link(address);say("文件已公开，直链已填入投稿表，可直接复制分享。");
  }
  async function draft(){
    if(!confirmed)return;
    const item=submission(pack,{author:author.trim(),version:version.trim(),description:description.trim(),license:license.trim(),url:url.trim()});
    const text=JSON.stringify(item,null,2)+"\n";
    if(!await ask({title:"核对公开投稿单",subject:title,
      message:"将从作者直链取回文件，核对成功后保存下面的 JSON。投稿单仅含公开信息，仍需在 GitHub 提交审核。",
      detail:<pre className="qb-proof">{text}</pre>,action:"核对直链并保存"}))return;
    const remote=await call<string>("download_resource",{address:item.url,kind:item.kind});
    const info=await fingerprint(remote);
    if(info.bytes!==bytes||info.sha256!==sha256)throw Error("直链文件与分享预览不一致，请上传刚保存的文件。");
    saveFile(sha256+".json",text);finish(true);
    say("已请求保存投稿单。请只提交 JSON，审核通过后收录。");
  }
  return <>
    <div className="rs-box">
      <h3>公开分享</h3>
      <p>可以自己托管刚保存的文件，也可以在这里上传到本人的公开 GitHub 仓库。公开上传与私人同步相互独立。</p>
      <label className="rs-consent"><input type="checkbox" checked={confirmed} onChange={e=>allow(e.target.checked)}/>
        我有权公开分享，已检查正文、署名和每张图片，不含私人信息。</label>
      {hosted?<label>已公开的固定版本直链<input readOnly value={hosted} onFocus={e=>e.target.select()}/></label>:
        <details onToggle={e=>{if(!e.currentTarget.open&&secret.current)secret.current.value=""}}>
          <summary>上传到我的 GitHub 仓库</summary>
          <p>使用已初始化的个人公开仓库。建议使用仅授予该仓库 Contents 读写权限的细粒度令牌。令牌只用于本次操作，不保存。文件同名时不会覆盖。</p>
          <div className="rs-fields">
            <label>公开仓库<input value={repo} placeholder="用户名/仓库名" autoComplete="off" onChange={e=>target(e.target.value)}/></label>
            <label>本次上传令牌<input type="password" ref={secret} autoComplete="new-password" maxLength={256}/></label>
          </div>
          <button disabled={!confirmed} onClick={()=>void work(upload)}><Upload/>公开上传</button>
        </details>}
    </div>
    <div className="rs-box">
      <h3>投稿到知时目录</h3>
      <p>目录只收录文件信息与链接。填写原作者、来源和允许的用途，维护者核对后决定是否收录。</p>
      {title.length>120&&<p role="alert">投稿标题最多 120 个字符，请返回修改后再制作投稿单。</p>}
      <label>资料下载直链<input value={url} onChange={e=>link(e.target.value)} placeholder={"https://…/文件名"+ext[asset.kind]}/></label>
      <div className="rs-fields">
        <label>公开署名<input maxLength={80} value={author} onChange={e=>sign(e.target.value)}/></label>
        <label>资料版本<input maxLength={40} value={version} onChange={e=>tag(e.target.value)}/></label>
      </div>
      <label>简介与来源<input maxLength={500} value={description} onChange={e=>describe(e.target.value)}/></label>
      <label>授权说明<input maxLength={200} value={license} onChange={e=>rights(e.target.value)}/></label>
      <button className="tb-cta" disabled={!confirmed||title.length>120} onClick={()=>void work(draft)}>生成投稿单</button>
      <details open={submitted}><summary>如何提交审核</summary>
        <p>在浏览器登录 GitHub，打开下方投稿目录，只添加刚生成的 JSON 并发起 Pull Request。若提示权限不足，请先 Fork 后向主仓库提交。审核前文件直链已可分享。</p>
        <input aria-label="GitHub 投稿入口" readOnly value={submitPage} onFocus={e=>e.target.select()}/>
      </details>
    </div>
  </>;
}
