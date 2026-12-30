import {useEffect,useRef,useState,type ReactNode} from "react";
import {Check,ChevronRight,Copy,ListRestart,Plus,Wallet} from "lucide-react";
import {CustomServiceForm,type EditMode} from "./CustomServiceForm";
import {isCustom,type AccountProfile,type CustomService} from "./customServices";
import {NamedService,type CheckResult} from "./ServiceDirectory";
import {call,native} from "./model";

type Props={
  family:AccountProfile[]; initial:string; current?:string; ready:boolean; locked:boolean; accountChange:number;
  canDefault:boolean; title:(id:string)=>string; usage:(id:string)=>string;
  assign:()=>void; makeDefault:(id:string)=>void; saved:(id:string)=>void; removed:()=>void;
};
type Listing={models?:string[];balances?:{unit:string;amount:number}[]};

export function ModelManager({family,initial,current,ready,locked,canDefault,title,usage,assign,makeDefault,saved,removed,accountChange}:Props){
  const [selected,select]=useState(initial);
  const [mode,edit]=useState<EditMode>("edit");
  const [notice,report]=useState("");
  const [models,list]=useState<string[]>([]);
  const [balance,setBalance]=useState("");
  const [pending,request]=useState("");
  const [error,warn]=useState("");
  const [check,mark]=useState<CheckResult>();
  const generation=useRef(accountChange);
  useEffect(()=>{
    generation.current=accountChange;
    list([]);setBalance("");mark(undefined);warn("");
  },[accountChange]);
  const root=family[0];
  const p=family.find(item=>item.id===selected)??root;
  const owner=p.account??p.id;
  const name=title(p.id);
  const custom=isCustom(p.id);
  const supportsList=!root.official||!root.official.startsWith("glm");
  function switchTo(id:string,mode:EditMode="edit"){
    select(id);edit(mode);report("");warn("");mark(undefined);
  }
  async function query(action:"models"|"balance"){
    if(pending)return;
    request(action);warn("");report("");
    if(action==="balance")setBalance("");
    try{
      const result=await call<Listing>("service_info",{id:p.id,kind:p.kind,rev:p.rev,action});
      if(generation.current!==accountChange)return;
      if(result.models)list(result.models);
      if(result.balances)setBalance(result.balances.map(({unit,amount})=>amount.toLocaleString("zh-CN",{
        minimumFractionDigits:2,maximumFractionDigits:6})+" "+unit).join(" / "));
    }catch(e){if(generation.current===accountChange)warn(typeof e==="string"?e:"无法读取，请稍后重试。");}
    finally{request("");}
  }
  const linked=family.length>1;
  const hasChildren=p.id===root.id&&linked;
  const lockedForm=locked||!!pending;
  let trial:ReactNode;
  if(mode==="edit"){
    const item=custom?p as CustomService:{...p,label:name,detail:p.model,status:ready?"未测试":"待连接",disabled:!ready,
      chatArgs:()=>({scope:"chat",provider:p.id,endpoint:"",key:"",model:""})};
    trial=<NamedService key={p.id+p.rev+accountChange} item={item} usage={usage(p.id)} check={check} mark={mark}
      trialLabel={p.kind==="chat"?"试用模型":undefined} disabled={!ready||lockedForm}/>;
  }
  return <div className="sm-manager">
    <div className="sm-tools">
      <label><span>管理模型 · {family.length}</span>
        <select aria-label="管理模型" value={p.id} disabled={!!pending} onChange={e=>switchTo(e.target.value)}>
          {family.map(m=><option value={m.id} key={m.id}>{title(m.id)}{m.label&&m.label!==m.model?" · "+m.model:""}{m.id===current?"（默认）":""}</option>)}
        </select>
      </label>
      <div className="svc-actions">
        <button disabled={lockedForm||mode==="add"} onClick={()=>switchTo(p.id,"add")}><Plus size={15}/>添加模型</button>
        {!p.official&&<button disabled={lockedForm||mode==="copy"} onClick={()=>switchTo(p.id,"copy")}><Copy size={15}/>复制配置</button>}
      </div>
    </div>
    {native&&ready&&mode!=="copy"&&<div className="sm-query">
      {supportsList&&<button disabled={lockedForm} onClick={()=>void query("models")}><ListRestart size={15}/>{pending==="models"?"正在获取…":models.length?"刷新模型列表":"获取模型列表"}</button>}
      {root.official&&supportsList&&<button disabled={lockedForm} onClick={()=>void query("balance")}><Wallet size={15}/>{pending==="balance"?"正在查询…":"查询余额"}</button>}
      {balance&&<strong role="status">可用余额 {balance}</strong>}
      {!!models.length&&<small role="status">已读取 {models.length} 个模型{mode==="edit"?"，点「添加模型」选择。":"，也可以手动填写。"}</small>}
      {!supportsList&&<small>该账户可手动添加模型。</small>}
    </div>}
    {error&&<small className="svc-error" role="alert">{error}</small>}
    {trial}
    {mode==="edit"&&<div className="sm-use">
      {p.id===current?<strong><Check size={15}/>当前默认</strong>:<button disabled={!ready||!canDefault||lockedForm}
        onClick={()=>makeDefault(p.id)}>设为默认</button>}
      <button onClick={assign}>去分配<ChevronRight size={14}/></button>
      {owner!==p.id&&!root.official&&<button onClick={()=>switchTo(root.id)}>管理共用密钥</button>}
      <small>试用和分配使用已保存的设置。</small>
    </div>}
    {notice&&<small role="status" className="settingOk">{notice}</small>}
    <CustomServiceForm key={p.id+p.rev+mode} existing={p} mode={mode} kind={p.kind}
      localOnly={root.local} locked={lockedForm} models={models} hasChildren={hasChildren}
      cancel={()=>switchTo(p.id)}
      done={(id,independent)=>{
        if(independent){saved(id);return;}
        switchTo(id);setBalance("");list([]);report("已保存。原有分配保持不变。");
      }}
      removed={()=>{
        if(p.id===root.id)removed();
        else{switchTo(root.id);report("已移除模型。使用它的功能需要重新选择。");}
      }}/>
  </div>;
}
