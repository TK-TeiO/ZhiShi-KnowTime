import {customService, isCustom, type CustomId} from "./customServices";
import {resolveVoice, voiceRoutes} from "./voiceRoutes";
import { useSyncExternalStore } from "react";
import { call, native } from "./model";
import { listening } from "./audioTap";
import { PracticeAudio, type MossState } from "./mossAudio";
import { localSpeech, qwenProfile } from "./qwenAudio";
import { checkSecrets } from "./quickIntake";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const refresh = () => listeners.forEach(fn => fn());

function preference(key: string) {
  try { return localStorage.getItem(key) !== "off"; } catch { return true; }
}
const enabledKey = "zhishi-english-practice";
let settings = { enabled: preference(enabledKey) };
export const usePractice = () => useSyncExternalStore(subscribe, () => settings);
export function changePractice() {
  const value = !settings.enabled;
  settings = { enabled: value };
  try { localStorage.setItem(enabledKey, value ? "on" : "off"); }
  catch { /* 当前窗口仍可使用。 */ }
  if (!value) clearReadings();
  refresh();
}

const recordings = new PracticeAudio();
const localClips = new PracticeAudio();
export function clearReadings() {
  stopReading();
  recordings.clear();
  localClips.clear();
}
export const getMoss = () => call<MossState>("moss_profile", { action:"get" });

// One player per window. Invalidate an unfinished synthesis when navigating or
// starting the microphone. No sound file or practice text goes into preferences.
type Playback = { owner: string; phrase: string; error?: string; preparing?: boolean; stage?: string };
let playback: Playback | undefined;
let dispose: (() => void) | undefined;
export const usePlayback = () => useSyncExternalStore(subscribe, () => playback);
export function stopReading(owner?: string) {
  if (owner && playback?.owner !== owner) return;
  playback = undefined;
  dispose?.();
  dispose = undefined;
  refresh();
}

export async function readAloud(owner: string, phrase: string, speed = 1, automatic = false, preview?:CustomId|"qwen", onTest?:(error?:string)=>void) {
  if (automatic && (!native || !settings.enabled || listening() ||
      document.visibilityState !== "visible" || !document.hasFocus())) return;
  stopReading();
  let ticket:Playback = playback = { owner, phrase, preparing: native };
  refresh();
  const done = (error?: string) => {
    if (playback !== ticket) return;
    stopReading();
    if (error) { onTest?.(error); playback = { owner, phrase, error }; refresh(); }
  };
  const fail = "未能播放音频，请检查输出设备后再试。";
  try {
    if (listening()) return done("麦克风正在录音，请先停止采集再试听。");
    if (!native) return done("请在知时桌面版配置语音合成。");
    const routes=voiceRoutes();
    const id=preview??(owner==="moss-settings"?"moss":resolveVoice(routes,false,true).english);
    const local=id==="qwen"?qwenProfile():null;
    const profile=local??(isCustom(id)?customService(id,"tts"):id==="moss"?(await getMoss()).profile:null);
    const interrupted = () => playback !== ticket || listening() || document.hidden ||
      (automatic && (!settings.enabled || !document.hasFocus()));
    if (interrupted() || (automatic && !profile?.auto)) return done();
    if (!profile) return done("请在「AI 服务中心 → 功能分配」为英语朗读选择可用的语音合成服务。");
    try { checkSecrets(phrase); }
    catch { return done("可能含有密钥或密码，已暂停朗读。"); }
    let speech:ReturnType<typeof localSpeech>|undefined;
    // A service test must exercise the saved endpoint, even if this sentence is cached.
    const fetchClip=()=>call<ArrayBuffer>(isCustom(id)?"synthesize_custom":"read_english", {
      ...(isCustom(id)?{id}:{}),text:phrase,rev:profile.rev,automatic
    });
    const wav = local ? await localClips.get(local.rev,phrase,()=>{
      speech=localSpeech(phrase,local.rev,speed===1,stage=>{
        if(interrupted())return;
        ticket=playback={owner,phrase,preparing:!!stage,stage};
        refresh();
      },()=>done(),interrupted);
      dispose=()=>{
        localClips.abandonPending();
        speech?.stop();
      };
      return speech.wav;
    }) : onTest ? await fetchClip() : await recordings.get(id+":"+profile.rev,phrase,fetchClip);
    if (interrupted()) return done();
    if(speech?.started())return;
    speech?.stop();
    const url = URL.createObjectURL(new Blob([wav], {type:new Uint8Array(wav)[0]===82?"audio/wav":"audio/mpeg"}));
    const player = new Audio(url);
    player.preservesPitch = true;
    player.playbackRate = speed;
    player.onplaying = () => {
      if (playback !== ticket) return;
      onTest?.();
      ticket = playback = { owner, phrase, preparing: false };
      refresh();
    };
    player.onended = () => done();
    player.onerror = () => done(fail);
    dispose = () => {
      player.onplaying = player.onended = player.onerror = null;
      player.pause();
      URL.revokeObjectURL(url);
    };
    await player.play();
  } catch (error) {
    done(typeof error === "string" ? error : fail);
  }
}
document.addEventListener("visibilitychange", () => { if (document.hidden) stopReading(); });
