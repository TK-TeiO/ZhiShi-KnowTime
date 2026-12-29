import {resolveVoice, voiceRoutes} from "./voiceRoutes";
import { useSyncExternalStore } from "react";
import { call, native } from "./model";
import { listening } from "./audioTap";
import { PracticeAudio, type MossState } from "./mossAudio";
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
export function clearReadings() {
  stopReading();
  recordings.clear();
}
export const getMoss = () => call<MossState>("moss_profile", { action:"get" });

// One player per window. Invalidate an unfinished synthesis when navigating or
// starting the microphone. No sound file or practice text goes into preferences.
type Playback = { owner: string; phrase: string; error?: string; preparing?: boolean };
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

export async function readAloud(owner: string, phrase: string, speed = 1, automatic = false) {
  if (automatic && (!native || !settings.enabled || listening() ||
      document.visibilityState !== "visible" || !document.hasFocus())) return;
  stopReading();
  let ticket = playback = { owner, phrase, preparing: native };
  refresh();
  const done = (error?: string) => {
    if (playback !== ticket) return;
    stopReading();
    if (error) { playback = { owner, phrase, error }; refresh(); }
  };
  const fail = "未能播放 MOSS 音频，请检查输出设备后再试。";
  try {
    if (listening()) return done("麦克风正在录音，请先停止采集再试听。");
    if (!native) return done("请在知时桌面版配置 MOSS 英语朗读。");
    const {profile} = await getMoss();
    const interrupted = () => playback !== ticket || listening() || document.hidden ||
      (automatic && (!settings.enabled || !document.hasFocus()));
    if (interrupted() || (automatic && !profile?.auto)) return done();
    if (owner!=="moss-settings" && resolveVoice(voiceRoutes(),false,!!profile).english!=="moss")
      return done(automatic?undefined:"请在「AI 服务中心 → 功能分配」为英语朗读选择 MOSS。");
    if (!profile) return done("请先到「AI 服务中心 → 我的服务」连接 MOSS 英语朗读。");
    try { checkSecrets(phrase); }
    catch { return done("可能含有密钥或密码，已暂停云端朗读。"); }
    const wav = await recordings.get(profile.rev,phrase,() =>
      call<ArrayBuffer>("read_english", { text: phrase, rev:profile.rev, automatic }));
    if (interrupted()) return done();
    const url = URL.createObjectURL(new Blob([wav], {type:"audio/wav"}));
    const player = new Audio(url);
    player.preservesPitch = true;
    player.playbackRate = speed;
    player.onplaying = () => {
      if (playback !== ticket) return;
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
