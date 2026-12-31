import {useState,type ReactNode} from "react";
import {BookOpen,CalendarDays,Download,FileText,FolderOpen,RefreshCw,Search,Share2} from "lucide-react";
import {call,type Data} from "./model";
import {parseCatalog,parseSubmission,type CatalogEntry} from "../community/schema";
import {byPath,checkedAddress,ext,fileText,kinds,names,official,readAsset,reason,size,type Asset,type Kind} from "./resourceFiles";
import {TemplatePreview} from "./TemplatePicker";
import {templatePatch} from "./sharedTemplates";
import type {Bank} from "./questionBank";
import {PublishResource} from "./PublishResource";
import "./resources.css";

type Props={d:Data;patch:(p:Partial<Data>)=>void;active:boolean;locked:boolean;preview:(bank:Bank)=>void};
const cacheKey="zhishi.resource.catalog.v1";
type Directory={source:string;time:string;items:CatalogEntry[]};
function cached():Directory|undefined{
  try{
    const cache=JSON.parse(localStorage.getItem(cacheKey)||"null");
    if(cache&&typeof cache.time==="string"&&typeof cache.source==="string")
      return {source:checkedAddress(cache.source,"catalog"),time:cache.time,items:parseCatalog(cache.raw)};
  }catch{/* Unavailable or invalid cache. Never contact a server on startup. */}
}
export async function retrieve(url:string,kind:Kind|"catalog"){
  const address=checkedAddress(url,kind);
  return call<string>("download_resource",{address,kind});
}
function ResourceFile({accept,label,onFile}:{accept:string;label:string;onFile:(file:File)=>void}){
  return <label className="rs-file"><FolderOpen/>{label}<input type="file" aria-label={label} accept={accept} onChange={e=>{
    const file=e.target.files?.[0];e.target.value="";if(file)onFile(file);
  }}/></label>;
}
const icon={bank:BookOpen,plan:CalendarDays,note:FileText};
function Item({item,open,local}:{item:CatalogEntry;open:()=>void;local:(file:File)=>void}){
  const Icon=icon[item.kind];
  return <article>
    <div className="rs-line"><b><Icon/>{names[item.kind]}</b><small>{item.version} · {size(item.bytes)}</small></div>
    <h3>{item.title}</h3><small>{item.author}</small><p>{item.description}</p>
    <details><summary>{new URL(item.url).hostname} · 来源与许可</summary>
      <p>{item.license}</p><p>{item.url}</p><small>SHA-256　{item.sha256}</small>
    </details>
    <div className="rs-line"><button onClick={open}><Download/>下载并预览</button>
    <ResourceFile label="核对本地文件" accept={ext[item.kind]} onFile={local}/></div>
  </article>;
}
export function ResourceHub({d,patch,preview,active,locked}:Props){
  const [directory,setDirectory]=useState(cached);
  const [address,url]=useState(directory?.source||official),[direct,link]=useState("");
  const [filter,pick]=useState<Kind|"all">("all"),[query,find]=useState("");
  const [busy,lock]=useState(false),[problem,warn]=useState(""),[notice,say]=useState("");
  const [sharing,share]=useState(false),[incoming,show]=useState<Exclude<Asset,{kind:"bank"}>>();
  const [draft,review]=useState<CatalogEntry>();
  const [count,more]=useState(24);
  const entries=directory?.items.filter(item=>(filter==="all"||item.kind===filter)&&
    [item.title,item.author,item.description].join(" ").toLowerCase().includes(query.trim().toLowerCase()))??[];
  function reset(){warn("");say("");show(undefined)}
  async function work(fn:()=>Promise<void>){
    reset();lock(true);
    try{await fn()}catch(e){warn(reason(e))}finally{lock(false)}
  }
  function load(file?:File){
    void work(async()=>{
      const source=file?"本地目录":checkedAddress(address,"catalog");
      const raw=file?await fileText(file,2097152):await retrieve(source,"catalog");
      const next={items:parseCatalog(raw),source,time:new Date().toLocaleString()};
      setDirectory(next);find("");pick("all");more(24);review(undefined);
      if(!file)try{localStorage.setItem(cacheKey,JSON.stringify({raw,source,time:next.time}))}
      catch{say("目录已打开，本次无法在本机缓存。")}
    });
  }
  function get(file?:File,item?:CatalogEntry){
    void work(async()=>{
      const target=item?.url||direct.trim();
      const kind=item?.kind??byPath(file?.name||target);
      const raw=file?await fileText(file):await retrieve(target,kind);
      const asset=await readAsset(kind,raw,item);
      if(asset.kind==="bank")preview(asset.bank);else show(asset);
    });
  }
  function card(item:CatalogEntry):ReactNode{
    return <Item key={item.sha256} item={item} open={()=>get(undefined,item)} local={f=>get(f,item)}/>;
  }
  function install(){
    if(!incoming)return;
    try{
      const t=incoming.value;
      patch(templatePatch(d,t));
      reset();say("已保存《"+t.title+"》的独立副本。"+(t.kind==="plan"?"在计划书切换列表中查看，当前计划未切换。":"在知识笔记的「共享笔记」分区查看。"));
    }catch(e){warn(reason(e))}
  }
  return <div className="rs">
    <div className="rs-line rs-nav">
      <button disabled={busy} aria-pressed={!sharing} onClick={()=>{share(false);reset()}}><Search/>发现资料</button>
      <button disabled={busy} aria-pressed={sharing} onClick={()=>{share(true);reset()}}><Share2/>分享与投稿</button>
    </div>
    {sharing?<PublishResource d={d} active={active} locked={locked} onBusy={lock}/>:<>
      {problem&&<p role="alert">{problem}</p>}
      {(notice||busy)&&<p role="status">{busy?"正在读取并核对资料…":notice}</p>}
      <fieldset disabled={busy||locked}>
        {incoming?<div className="rs-box">
          <h3>导入前预览</h3><TemplatePreview value={incoming.value}/>
          <p>确认后新建独立副本。若已开启学习库同步，副本也按原有同步设置处理。</p>
          <div className="rs-line"><button className="tb-cta" onClick={install}>导入为新{names[incoming.kind]}</button><button onClick={reset}>取消导入</button></div>
        </div>:<>
          <div className="rs-line">
            <ResourceFile label="打开资料文件" accept=".zqb,.zplan,.znote" onFile={f=>get(f)}/>
            <input aria-label="资料直链" placeholder="作者的 HTTPS 直链 · .zqb / .zplan / .znote" value={direct} onChange={e=>link(e.target.value)}/>
            <button disabled={!direct.trim()} onClick={()=>get()}><Download/>从链接预览</button>
          </div>
          <div className="rs-box">
            <div className="rs-line"><h3>{directory?directory.source===official?"知时精选":"外部目录":"资料目录"}</h3>
              <small>{directory?directory.items.length+" 份 · "+directory.time:"按需联网，下载的资料需确认后才会入库"}</small>
              <button className="tb-cta" onClick={()=>load()}><RefreshCw/>刷新目录</button>
            </div>
            {directory&&<p>当前来源　{directory.source}</p>}
            <details><summary>目录地址与本地审核</summary>
              <div className="rs-line"><input value={address} aria-label="目录地址" onChange={e=>url(e.target.value)}/>
                <button onClick={()=>url(official)}>恢复默认地址</button><button onClick={()=>load()}>载入目录</button></div>
              <div className="rs-line"><ResourceFile label="打开本地目录" accept=".json" onFile={load}/>
                <ResourceFile label="核对投稿单" accept=".json" onFile={f=>void work(async()=>review(parseSubmission(await fileText(f,16384))))}/>
                <button onClick={()=>{try{localStorage.removeItem(cacheKey)}catch{warn("无法清除本机目录缓存。");return}
                  reset();setDirectory(undefined);review(undefined);url(official)}}>清除目录缓存</button>
              </div>
              <p>只向选定地址请求文件。网络目录会缓存在本机，外部目录与投稿单未经知时审核，请核实来源。校验值用于检查文件是否与目录一致。</p>
            </details>
          </div>
          {draft&&<><div className="rs-line"><h3>待审投稿</h3><button onClick={()=>review(undefined)}>关闭投稿单</button></div><div className="rs-grid">{card(draft)}</div></>}
          {directory?.items.length?<><div className="rs-line">
            <button aria-pressed={filter==="all"} onClick={()=>pick("all")}>全部</button>
            {kinds.map(k=><button key={k} aria-pressed={filter===k} onClick={()=>pick(k)}>{directory.source===official&&k==="plan"?"精选计划书":names[k]}</button>)}
            <input type="search" aria-label="搜索共享资料" placeholder="搜索标题、作者或简介" value={query} onChange={e=>find(e.target.value)}/>
          </div><div className="rs-grid">{entries.slice(0,count).map(card)}</div>
          {!entries.length&&<p>没有符合条件的资料。</p>}
          {count<entries.length&&<button onClick={()=>more(count+24)}>再看 24 份</button>}</>:!draft&&
            <div className="rs-empty"><BookOpen/><h3>{directory?"这份目录还没有收录资料":"先从一份分享开始"}</h3>
            <p>点「刷新目录」查看精选计划书、题库与笔记，也可直接打开朋友分享的文件或粘贴直链。</p></div>}
        </>}
      </fieldset>
    </>}
  </div>;
}
