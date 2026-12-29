// Keep only routing choices in this machine's WebView. The two credentials
// and their connection details stay in their existing native stores.
export type VoiceRoutes = {
  asr?: "local" | "api";
  tts?: "off" | "moss";
  input?: "default" | "local" | "api";
  english?: "default" | "off" | "moss";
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
  const {asr,tts,input,english} = {...voiceRoutes(), ...change};
  const next = {asr,tts,input,english};
  localStorage.setItem(key, JSON.stringify(next));
  return next;
}

// Before these preferences existed, an installed API profile was the route.
export function resolveVoice(routes:VoiceRoutes, hasApi:boolean, hasMoss:boolean) {
  const asr=routes.asr ?? (hasApi?"api":"local");
  const tts=routes.tts ?? (hasMoss?"moss":"off");
  const input=routes.input==="api" || routes.input==="local" ? routes.input : asr;
  const english=routes.english==="moss" || routes.english==="off" ? routes.english : tts;
  return {asr,tts,input,english};
}
