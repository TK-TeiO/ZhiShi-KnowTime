import {useEffect,useState} from "react";
import {ChevronDown,Download,FileInput,Trophy} from "lucide-react";
import {reviewDuration,type Item} from "./model";
import {ask} from "./PromptHost";
import {fileText,reason,saveFile} from "./resourceFiles";
import {
  boardKey,boardPrefix,ownScore,parseScore,planFingerprint,readBoard,scoreFile,
  scoreLimit,standings,withPeer,type Board,type Contest,type Result,
} from "./planRanking.ts";
import type {Range} from "./review";
import "./planRanking.css";

type Props={items:Item[];bookId:string;range:Range;totalMs:number};
const duration=(seconds:number)=>reviewDuration(seconds*1000,true);
const shortCode=(r:Result)=>r.member.slice(0,6).toUpperCase();
const label=(r:Result)=>r.alias+" · "+shortCode(r);
const dates=(r:Range)=>r.from===r.to?r.from:r.from+" 至 "+r.to;

export function PlanRanking({items,bookId,range,totalMs}:Props){
  const [open,toggle]=useState(false);
  const [current,select]=useState<{items:Item[];bookId:string;plan?:string;error?:string}>();
  const active=current?.items===items&&current.bookId===bookId?current:undefined;
  useEffect(()=>{
    if(!open)return;
    let live=true;
    planFingerprint(items,bookId).then(plan=>{
      if(live)select({items,bookId,plan});
    }).catch(e=>{if(live)select({items,bookId,error:reason(e)})});
    return ()=>{live=false};
  },[items,bookId,open]);
  const root=items.find(i=>i.id===bookId&&!i.parent);
  const contest=active?.plan?{...range,plan:active.plan}:null;
  return <section className="rv-ranking">
    <button className="rank-toggle" aria-expanded={open} onClick={()=>toggle(!open)}>
      <Trophy/>同计划排行榜
      <small>{root?.name} · <span>{dates(range)}</span></small><ChevronDown/>
    </button>
    {open&&(active?.error?<p role="alert">当前计划书暂不能对比。{active.error}</p>:contest?
      <PeriodBoard key={boardKey(bookId,contest)} bookId={bookId} contest={contest} totalMs={totalMs}/>:
      <p role="status">正在核对计划书…</p>)}
  </section>;
}

type Local={raw:string|null;board:Board};
function local(key:string,contest:Contest):Local|undefined{
  try{
    const raw=localStorage.getItem(key);
    return {raw,board:readBoard(raw,contest)};
  }catch{return undefined}
}
function PeriodBoard({bookId,contest,totalMs}:{bookId:string;contest:Contest;totalMs:number}){
  const key=boardKey(bookId,contest);
  const [store,set]=useState(()=>local(key,contest));
  const [alias,edit]=useState(store?.board.alias||"");
  const [error,warn]=useState(""),[notice,say]=useState(""),[busy,lock]=useState(false);
  const board=store?.board;
  const rows=board?standings(board,totalMs):[];

  async function run(task:()=>Promise<void>){
    if(busy)return;
    lock(true);warn("");say("");
    try{await task()}catch(e){warn(reason(e))}finally{lock(false)}
  }
  function commit(next:Board){
    if(!store||localStorage.getItem(key)!==store.raw){
      const latest=local(key,contest);
      set(latest);edit(latest?.board.alias||"");
      throw Error("本机成绩已变化，请核对后重试。");
    }
    const raw=JSON.stringify(next);
    try{localStorage.setItem(key,raw)}catch{throw Error("无法在本机保存成绩，请检查存储空间。")}
    set({raw,board:next});
  }
  async function exportMine(){
    if(!board)return;
    const score=ownScore(contest,board.member,alias,totalMs);
    const raw=scoreFile(score);
    if(!await ask({title:"导出本期成绩？",subject:label(score)+"　"+duration(score.seconds),
      message:dates(score)+"。文件含别名、随机参赛码、计划书摘要、日期和学习总秒数。同一计划同一期使用同一个参赛码，收到文件的人可以识别你更新的成绩。未附任务内容、逐次记录或账号信息。",
      detail:<details><summary>查看成绩单全部字段</summary><pre className="rank-json">{raw}</pre></details>,
      action:"保存成绩单"}))return;
    commit({...board,alias:score.alias});edit(score.alias);
    saveFile("成绩-"+contest.from+"-"+contest.to+"-"+shortCode(score)+".zscore",raw);
    say("已请求保存成绩单。只把文件交给想对比的同伴。");
  }
  async function importPeer(file:File){
    if(!board)return;
    const peer=parseScore(await fileText(file,scoreLimit),contest);
    const next=withPeer(board,peer);
    const prior=board.peers.find(p=>p.member===peer.member);
    if(!await ask({title:prior?"更新这位同伴的成绩？":"加入这位同伴的成绩？",subject:label(peer)+"　"+duration(peer.seconds),
      message:dates(contest)+"。"+(prior?"同一参赛码的原成绩为 "+label(prior)+"　"+duration(prior.seconds)+"，确认后将被替换。":"将保存在本机，只用于本期对比。")+"成绩由同伴提供，请确认来源。",
      action:prior?"更新成绩":"加入排行榜"}))return;
    commit(next);
    say((prior?"已更新 ":"已加入 ")+label(peer)+" 的成绩。");
  }
  async function remove(row:Result){
    if(!board||!await ask({title:"移除这份同伴成绩？",subject:label(row),
      message:"只从本机本期排行榜移除。可重新导入原文件。",action:"确认移除",danger:true}))return;
    commit({...board,peers:board.peers.filter(r=>r.member!==row.member)});
    say("已移除同伴成绩。");
  }
  async function clear(){
    if(!await ask({title:"清除这份计划书的所有对比记录？",
      message:"将删除本机这份计划书各个周期和版本的同伴成绩、别名与参赛码。下次导出会生成新参赛码。已交给他人的文件和个人学习记录不受影响。",
      action:"清除对比记录",danger:true}))return;
    const prefix=boardPrefix(bookId);
    for(let i=localStorage.length-1;i>=0;i--){
      const name=localStorage.key(i);
      if(name?.startsWith(prefix))localStorage.removeItem(name);
    }
    set(local(key,contest));edit("");say("本机对比记录已清除。");
  }
  return <div className="rank-content">
    <p>按当前计划的学习时长排名，重叠时间只算一次，精确到秒。我的成绩随记录更新，同伴成绩取自上次导入的自报文件，未经认证。</p>
    {board?<><div className="rank-list" aria-label="学习时长对比" role="list">
      {rows.map(row=><div role="listitem" key={row.member} className="rank-person" data-self={row.own}>
        <strong>{board.peers.length?row.rank:"—"}</strong>
        <div><b>{row.own?"我"+(row.alias?" · "+row.alias:""):label(row)}</b>
          <div className="rank-track"><div style={{width:(row.seconds/(rows[0].seconds||1)*100)+"%"}}/></div>
        </div>
        <span>{duration(row.seconds)}</span>
        {!row.own&&<><small>{row.difference===0?"与我相同":(row.difference>0?"比我多 ":"比我少 ")+duration(Math.abs(row.difference))}</small>
          <button disabled={busy} title={label(row)} onClick={()=>void run(()=>remove(row))}>移除</button></>}
      </div>)}
    </div>
    {!board.peers.length&&<p>暂无同伴成绩。和同伴使用同一份计划书，选择相同日期，互换 .zscore 文件后即可对比。</p>}
    <div className="rank-actions">
      <input aria-label="我的参赛别名" maxLength={20} value={alias} disabled={busy}
        placeholder="我的参赛别名" onChange={e=>edit(e.target.value)}/>
      <button className="rank-save" disabled={busy} onClick={()=>void run(exportMine)}><Download/>导出我的成绩</button>
      <label className="rank-open"><FileInput/>导入同伴成绩
        <input type="file" accept=".zscore" aria-label="导入同伴成绩" disabled={busy} onChange={e=>{
          const file=e.target.files?.[0];e.target.value="";if(file)void run(()=>importPeer(file));
        }}/>
      </label>
    </div></>:<p role="alert">无法读取本机对比数据。请检查存储权限，或清除本计划的对比记录。</p>}
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    <details>
      <summary>如何核对计划书与管理记录</summary>
      <p>当前版本标识 {contest.plan.slice(0,12)}。按共享标题、任务及顺序、层级和目标时长核对。新导入时自动添加的副本后缀、截止日期和打勾进度不影响版本。</p>
      <p>成绩只保存在本机，不自动联网、同步或随学习库备份。按参赛码区分同名同伴，成绩相同时并列。切换日期或修改计划后，只显示当前版本与日期的成绩。</p>
      <button disabled={busy} onClick={()=>void run(clear)}>清除本计划全部对比记录</button>
    </details>
  </div>;
}
