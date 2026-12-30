import {isCustom,type CustomId} from "./customServices.ts";
export type VoiceRoutes = {
  asr?: "local" | "api" | CustomId;
  tts?: "off" | "moss" | "qwen" | CustomId;
  live?: "local" | CustomId;
  input?: "default" | "local" | "api" | CustomId;
  english?: "default" | "off" | "moss" | "qwen" | CustomId;
};
const key = "zhishi.voice.routes.v1";

export function voiceRoutes(): VoiceRoutes {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (value && typeof value==="object" && !Array.isArray(value)) return value;
  } catch { /* Never opt into remote processing after a storage error. */ }
  return {asr:"local",tts:"off"};
}

export function setVoiceRoutes(change: VoiceRoutes) {
  const {asr,tts,input,english,live} = {...voiceRoutes(), ...change};
  const next = {asr,tts,input,english,live};
  localStorage.setItem(key, JSON.stringify(next));
  return next;
}

// Adding or disconnecting a legacy account must not displace a custom profile.
export function withoutLegacy(routes:VoiceRoutes,kind:"asr"|"tts"):VoiceRoutes {
  if(kind==="tts")return {
    tts:isCustom(routes.tts)||routes.tts==="qwen"?routes.tts:"off",
    english:routes.english==="moss"?"off":routes.english,
  };
  return {
    asr:isCustom(routes.asr)?routes.asr:"local",
    input:routes.input==="api"?"local":routes.input,
  };
}

// Before these preferences existed, an installed API profile was the route.
export function resolveVoice(routes:VoiceRoutes, hasApi:boolean, hasMoss:boolean) {
  const asr=routes.asr ?? (hasApi?"api":"local");
  const tts=routes.tts ?? (hasMoss?"moss":"off");
  const input=isCustom(routes.input) || routes.input==="api" || routes.input==="local" ? routes.input : asr;
  const english=isCustom(routes.english) || routes.english==="moss" || routes.english==="off" || routes.english==="qwen" ? routes.english : tts;
  return {asr,tts,input,english};
}
