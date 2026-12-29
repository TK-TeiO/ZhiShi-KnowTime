// Only opaque IDs are saved with a conversation. Credentials stay in the native app.
export type CustomId = `svc-${string}`;
export type CustomKind = "chat" | "asr" | "tts";
export type CustomService = {
  id:CustomId; rev:string; kind:CustomKind; label:string;
  endpoint:string; model:string; local:boolean; voice:string; auto:boolean;
};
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
export function setServices(next:CustomService[]) {
  services=next;
  listeners.forEach(fn=>fn());
}
export const customService=(id:string,kind:CustomKind)=>services.find(s=>s.id===id&&s.kind===kind);
export const customLabel=(s:CustomService)=>(s.local?"本机 · ":"")+s.label;
