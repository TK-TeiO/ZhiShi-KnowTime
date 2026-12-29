import { useSyncExternalStore } from "react";
import { call, native } from "./model";
import { listening } from "./audioTap";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const refresh = () => listeners.forEach(fn => fn());

function preference(key: string) {
  try { return localStorage.getItem(key) !== "off"; } catch { return true; }
}
const enabledKey = "zhishi-english-practice", audioKey = "zhishi-english-read";
let settings = { enabled: preference(enabledKey), auto: preference(audioKey) };
export const usePractice = () => useSyncExternalStore(subscribe, () => settings);
export function changePractice(key: "enabled" | "auto") {
  const value = !settings[key];
  settings = { ...settings, [key]: value };
  try { localStorage.setItem(key === "enabled" ? enabledKey : audioKey, value ? "on" : "off"); }
  catch { /* 当前窗口仍可使用。 */ }
  if (!value) stopReading();
  refresh();
}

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
  if (automatic && (!settings.enabled || !settings.auto || listening() ||
      document.visibilityState !== "visible" || !document.hasFocus())) return;
  stopReading();
  let ticket = playback = { owner, phrase, preparing: native };
  refresh();
  const done = (error?: string) => {
    if (playback !== ticket) return;
    stopReading();
    if (error) { playback = { owner, phrase, error }; refresh(); }
  };
  const fail = "未能播放，请检查系统的英语语音包和输出设备。";
  try {
    if (listening()) return done("麦克风正在录音，请先停止采集再试听。");
    if (native) {
      const wav = await call<ArrayBuffer>("read_english", { text: phrase });
      if (playback !== ticket) return;
      if (listening() || document.hidden || (automatic && !document.hasFocus())) return done();
      const url = URL.createObjectURL(new Blob([wav], {type:"audio/wav"}));
      const player = new Audio(url);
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
    } else {
      const voices = window.speechSynthesis?.getVoices().filter(v => v.localService && /^en[-_]/i.test(v.lang));
      if (!voices?.length) return done("浏览器没有本地英文声音，请用 Windows 版试听。");
      const speech = new SpeechSynthesisUtterance(phrase);
      speech.voice = voices.find(v => v.lang === "en-US") ?? voices[0];
      speech.lang = speech.voice.lang;
      speech.rate = speed;
      speech.onend = () => done();
      speech.onerror = () => done(fail);
      dispose = () => window.speechSynthesis.cancel();
      window.speechSynthesis.speak(speech);
    }
  } catch (error) {
    done(typeof error === "string" ? error : fail);
  }
}
document.addEventListener("visibilitychange", () => { if (document.hidden) stopReading(); });
