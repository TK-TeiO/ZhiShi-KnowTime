import {createContext, useContext, useEffect, useState} from "react";
import {call, native} from "./model";
import {chatOnly, customReady, defaultService, serviceName, type ServiceConfig} from "./serviceConfig";
import {filingKey} from "./collectionAI";

export type NoteProvider="follow"|"codex"|"deepseek"|"api";
export type FilingChoice="ai"|"local";
type Routes={current:ServiceConfig; settings:ServiceConfig; withKey:boolean};
export const NoteRoutes=createContext<Routes>({current:defaultService(),settings:defaultService(),withKey:false});
const preference="zhishi.filing.provider.v1";
const choices:NoteProvider[]=["follow","codex","deepseek","api"];

export function pinnedProvider():NoteProvider {
  try {
    const selected=localStorage.getItem(preference) as NoteProvider;
    if(choices.includes(selected))return selected;
  } catch { /* Storage is optional. */ }
  return "follow";
}

export function noteService(routes:Routes,selected:NoteProvider):ServiceConfig {
  if(selected==="follow")return routes.current;
  return {provider:selected,model:routes.settings.model,endpoint:routes.settings.endpoint};
}

export function destination(service:ServiceConfig) {
  const name=serviceName(service.provider,service);
  if(service.provider==="api"){
    try {
      const url=new URL(service.endpoint);
      if(url.username || url.password || !service.model.trim() || !["http:","https:"].includes(url.protocol))return "";
      return name+" · "+url.origin;
    } catch {return "";}
  }
  return ["codex","deepseek"].includes(service.provider)?name:"";
}

// A pinned provider is independent of the last chat. Keep the previous per-destination
// opt-in and require a fresh choice if a custom model or endpoint has changed.
export async function savedFiling(service:ServiceConfig) {
  try{
    if(localStorage.getItem(preference)==="local")return "local";
    const consent=localStorage.getItem(await filingKey(service));
    if(consent==="ai" || consent==="local")return consent;
  }catch{/* Require an explicit choice when local settings are unavailable. */}
}

export async function rememberFiling(choice:FilingChoice, selected:NoteProvider, service:ServiceConfig) {
  const key=await filingKey(service);
  localStorage.setItem(key,choice);
  localStorage.setItem(preference,choice==="local"?"local":selected);
}

export function useNoteService(initial:NoteProvider="follow"){
  const routes=useContext(NoteRoutes);
  const [selected,select]=useState(initial);
  const [deep,ready]=useState<boolean>();
  const service=noteService(routes,selected);
  useEffect(()=>{
    if(service.provider!=="deepseek" || !native)return;
    let live=true;
    ready(undefined);
    void call<boolean>("provider_status",{scope:"chat",provider:"deepseek"}).then(ok=>{if(live)ready(!!ok);})
      .catch(()=>{if(live)ready(false);});
    return ()=>{live=false;};
  },[service.provider]);
  const issue=service.provider==="api" && !customReady(service,routes.withKey?"present":"")
    ? "请先在「设置 → AI 问答 → 自定义 API」填写地址、模型和本次密钥。本机接口可免密钥。"
    : service.provider==="deepseek" && native && deep!==true
      ? deep===undefined?"正在检查 DeepSeek 配置…":"请先在「设置 → AI 问答 → DeepSeek 官方」配置密钥。"
      : chatOnly(service.provider)?serviceName(service.provider,service)+" 当前仅用于知识问答，请为笔记另选服务。"
      : !destination(service)?"请先配置问答服务。":"";
  return {selected,select,service,issue,current:routes.current,settings:routes.settings};
}

export function NoteServicePicker({route,label,disabled=false}:{
  route:ReturnType<typeof useNoteService>; label:string; disabled?:boolean;
}){
  return <div className="zs-model">
    <label><span>{label}</span>
      <select aria-label={label} disabled={disabled} value={route.selected}
        onChange={e=>route.select(e.currentTarget.value as NoteProvider)}>
        <option value="follow">跟随当前问答 · {serviceName(route.current.provider,route.current)}</option>
        <option value="codex">Codex CLI</option>
        <option value="deepseek">{serviceName("deepseek",route.settings)}</option>
        <option value="api">自定义 API · {route.settings.model.trim() || "待配置"}</option>
      </select>
    </label>
    {route.issue ? <small role="status">{route.issue}</small> :
      route.service.provider==="api" && <small>发送至 {destination(route.service)}</small>}
  </div>;
}
