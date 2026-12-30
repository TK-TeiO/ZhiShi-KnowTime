// Only opaque IDs are saved with a conversation. Credentials stay in the native app.
export type CustomId = `svc-${string}`;
export type CustomKind = "chat" | "asr" | "tts";
export type ModelOptions = {
  maxTokens?:number; timeout?:number; historyTurns?:number; temperature?:number;
  stream?:boolean; vision?:boolean; effort?:string; extra?:Record<string,number>;
};
export type AccountProfile = {
  id:string; rev:string; kind:CustomKind; label:string;
  endpoint:string; model:string; local:boolean; voice:string; auto:boolean;
  account?:string; official?:string; builtin?:boolean; options?:ModelOptions;
};
export type CustomService = AccountProfile & {id:CustomId};
const presets:Record<string,[string,string]>={
  deepseek:["https://api.deepseek.com/chat/completions","deepseek-flash"],
  kimi:["https://api.moonshot.cn/v1/chat/completions","kimi-k3.2-flash"],
  glm:["https://open.bigmodel.cn/api/paas/v4/chat/completions","glm-4.7-flash"],
  "glm-vision":["https://open.bigmodel.cn/api/paas/v4/chat/completions","glm-4.6v-flash"],
  openrouter:["https://openrouter.ai/api/v1/chat/completions","z-ai/glm-5.3:free"],
};
const builtin=new Map<string,AccountProfile>();
export function officialProfile(id:string):AccountProfile|undefined {
  if(!Object.hasOwn(presets,id))return;
  const [endpoint,model]=presets[id];
  return builtin.get(id)??{id,rev:"",kind:"chat",label:"",endpoint,model,local:false,
    auto:false,voice:"",account:id,official:id,builtin:true};
}
export function adapter(official?:string,model?:string){
  if(official && (presets[official]?.[1]===model || (official==="deepseek"&&model==="deepseek-pro")))return official;
}
export function getOptions(id:string):ModelOptions{
  return (builtin.get(id)??customService(id,"chat"))?.options??{};
}
export function supportsImage(p:AccountProfile){
  const known=adapter(p.official,p.model);
  return known!=="glm" && known!=="openrouter" && (p.options?.vision??(!p.official||!!known));
}
export const isCustom = (id:unknown):id is CustomId =>
  typeof id==="string" && /^svc-[a-f0-9]{32}$/.test(id);
export const isLoopback = (host:string) => ["localhost","127.0.0.1","[::1]"].includes(host);
export function localAddress(endpoint:string) {
  try { return isLoopback(new URL(endpoint).hostname); } catch { return false; }
}
let services:CustomService[]=[];
const listeners=new Set<()=>void>();
export function subscribeServices(fn:()=>void) {
  listeners.add(fn);
  return ()=>{listeners.delete(fn);};
}
export const getServices=()=>services;
export function setServices(next:AccountProfile[]) {
  builtin.clear();
  for(const item of next)if(item.builtin)builtin.set(item.id,item);
  services=next.filter((p):p is CustomService=>isCustom(p.id));
  listeners.forEach(fn=>fn());
}
export const customService=(id:string,kind:CustomKind)=>services.find(s=>s.id===id&&s.kind===kind);
export const customLabel=(s:CustomService)=>(s.local?"本机 · ":"")+s.label;
