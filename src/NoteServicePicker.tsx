import {customService,isCustom} from "./customServices";
import {useConnections} from "./Services";
import {createContext, useContext, useEffect, useState} from "react";
import {call, native} from "./model";
import {chatProviders, credentialTab, customReady, defaultAI, defaultService, learningService, serviceName, textOnly,
  type ChatSettings, type LearningTask, type NoteRoute, type ServiceConfig} from "./serviceConfig";
import {filingKey} from "./collectionAI";

export type NoteProvider=NoteRoute;
export type FilingChoice="ai"|"local";
type Routes={current:ServiceConfig; settings:ChatSettings; withKey:boolean};
export const NoteRoutes=createContext<Routes>({current:defaultService(),settings:defaultService(),withKey:false});
const preference="zhishi.filing.provider.v1";
const choices:NoteProvider[]=["default","follow",...chatProviders];

export function pinnedProvider():NoteProvider {
  try {
    const selected=localStorage.getItem(preference) as NoteProvider;
    if(isCustom(selected)||choices.includes(selected))return selected;
  } catch { /* Storage is optional. */ }
  return "follow";
}

export function noteService(routes:Routes,selected:NoteProvider):ServiceConfig {
  return learningService(routes.settings,routes.current,selected);
}

export function destination(service:ServiceConfig) {
  const name=serviceName(service.provider,service);
  if(isCustom(service.provider)){
    const p=customService(service.provider,"chat");
    return p?name+" · "+new URL(p.endpoint).origin:"";
  }
  if(service.provider==="api"){
    try {
      const url=new URL(service.endpoint);
      if(url.username || url.password || !service.model.trim() || !["http:","https:"].includes(url.protocol))return "";
      return name+" · "+url.origin;
    } catch {return "";}
  }
  return chatProviders.some(p=>p===service.provider)?name:"";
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

export function useNoteService(initial?:NoteProvider,task:LearningTask="notes",image=false){
  const routes=useContext(NoteRoutes);
  const [selected,select]=useState(initial ?? routes.settings.aiRoutes?.[task] ?? "follow");
  const [verified,ready]=useState<{id:string;ok:boolean}>();
  const service=noteService(routes,selected);
  const id=credentialTab(service.provider);
  const official=!isCustom(id)&&id!=="api" && id!=="codex" && id!=="none";
  useEffect(()=>{
    if(!official || !native)return;
    let live=true;
    ready(undefined);
    void call<boolean>("provider_status",{scope:"chat",provider:id}).then(ok=>{if(live)ready({id,ok});})
      .catch(()=>{if(live)ready({id,ok:false});});
    return ()=>{live=false;};
  },[id,official]);
  const issue=image && textOnly(service.provider) ? "所选模型只支持文字，请换用看图模型或移除题图。"
    : service.provider==="api" && !customReady(service,routes.withKey?"present":"")
    ? "请在「AI 服务中心 → 我的服务」配置自定义 API。本机接口可免密钥。"
    : official && native && (verified?.id!==id || !verified.ok)
      ? verified?.id!==id?"正在检查配置…":"请先在「AI 服务中心 → 我的服务」连接 "+serviceName(service.provider,service)+"。"
      : !destination(service)?"请先选择模型，或在「AI 服务中心」设置默认 AI。":"";
  return {selected,select,service,issue,withKey:routes.withKey,current:routes.current,settings:routes.settings};
}

export function NoteServicePicker({route,label,disabled=false}:{
  route:ReturnType<typeof useNoteService>; label:string; disabled?:boolean;
}){
  const {ready}=useConnections(route.settings,route.withKey?"present":"");
  return <div className="zs-model">
    <label><span>{label}</span>
      <select aria-label={label} disabled={disabled} value={route.selected}
        onChange={e=>route.select(e.currentTarget.value as NoteProvider)}>
        <option value="default">跟随默认 · {serviceName(defaultAI(route.settings).provider,route.settings)}</option>
        <option value="follow">跟随当前问答 · {serviceName(route.current.provider,route.current)}</option>
        {route.selected!=="default"&&route.selected!=="follow"&&!ready.some(p=>p===route.selected)&&<option disabled value={route.selected}>{serviceName(route.selected,route.settings)} · 未连接</option>}
        {ready.map(p=><option key={p} value={p}>{p==="api"?"自定义 API · ":""}{serviceName(p,route.settings)}</option>)}
      </select>
    </label>
    {route.issue ? <small role="status">{route.issue}</small> :
      (route.service.provider==="api"||isCustom(route.service.provider)) && <small>发送至 {destination(route.service)}</small>}
  </div>;
}
