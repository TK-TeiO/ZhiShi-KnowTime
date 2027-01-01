import tapUrl from "./voiceWorklet.ts?worker&url";
import { DictationAudio, uploadSeconds } from "./voiceVad";

export function encode(pcm: Int16Array) {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let b = "";
  for (let i = 0; i < bytes.length; i += 8192)
    b += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(b);
}

export async function prepareTap(ctx: AudioContext) {
  try {
    await ctx.audioWorklet.addModule(tapUrl);
    return true;
  } catch {
    return false; // 旧版 WebView2
  }
}

let microphones = 0;
export const listening = () => microphones > 0;

export function tap(ctx: AudioContext, track: MediaStreamTrack, mic: boolean,
  worklet: boolean, accept: (samples: Float32Array) => void) {
  const source = ctx.createMediaStreamSource(new MediaStream([track]));
  const mute = ctx.createGain();
  mute.gain.value = 0;
  mute.connect(ctx.destination);
  let disconnect: () => void;
  if (worklet) {
    const node = new AudioWorkletNode(ctx, "local-voice-tap");
    node.port.onmessage = (e) => accept(e.data);
    source.connect(node).connect(mute);
    disconnect = () => { node.port.close(); node.disconnect(); };
  } else {
    const node = ctx.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = (e) => accept(e.inputBuffer.getChannelData(0).slice());
    source.connect(node).connect(mute);
    disconnect = () => { node.onaudioprocess = null; node.disconnect(); };
  }
  if (mic) microphones++;
  return () => {
    if (mic) microphones--;
    disconnect();
    source.disconnect();
    mute.disconnect();
  };
}

// A separate push-to-talk clip. Unlike VoiceLoop, a thinking pause never sends a question.
export class ClipRecorder {
  private context?: AudioContext;
  private stream?: MediaStream;
  private disconnect?: () => void;
  private audio?: DictationAudio;
  private closed = false;
  private timeout?: number;

  async start(progress: (seconds: number, level: number) => void, limit: () => void,
    local?: (part: Int16Array) => void,preview?:(part:Int16Array)=>void) {
    if (listening()) throw Error("实时陪伴正在使用麦克风，请先停止采集。");
    const stream = await navigator.mediaDevices.getUserMedia({audio: {
      channelCount: 1, echoCancellation: true, noiseSuppression: true,
    }});
    if (this.closed) { stream.getTracks().forEach(t => t.stop()); return; }
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    const ctx = this.context = new AudioContext();
    await ctx.resume();
    const worklet = await prepareTap(ctx);
    if (this.closed) return;
    if (!track || track.readyState==="ended" || listening()) throw Error("麦克风暂不可用，请检查设备。");
    track.onended = limit;
    const audio = this.audio = new DictationAudio(ctx.sampleRate, local, preview);
    let last = 0;
    this.disconnect = tap(ctx,track,true,worklet,buffer => {
      if (this.closed) return;
      const {time,level,full} = audio.feed(buffer);
      if (time - last >= .09 || full) {
        last = time;
        progress(time,level);
      }
      if (full) limit();
    });
    if (!local) this.timeout = window.setTimeout(limit, uploadSeconds * 1000 + 500);
    progress(0,0);
  }

  stop(keep = false) {
    if (this.closed) return;
    this.closed = true;
    window.clearTimeout(this.timeout);
    this.disconnect?.();
    this.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    const ctx = this.context;
    if (ctx) void ctx.close().catch(()=>{});
    const audio = this.audio;
    this.audio = undefined;
    if (keep) return audio?.finish();
  }
}
