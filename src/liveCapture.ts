import {ScreenTerms} from "./localSpeech";
import { VoiceLoop, type VoiceUpdate } from "./liveVoice";
import { RecentMedia, voiceFrames, SEGMENT_MS, WINDOW_MS, LIMIT_BYTES } from "./liveMemory";
import type { Clip, Sample, LiveSummary } from "./liveMemory";

import type { LiveProvider } from "./liveProvider";
import { SessionHistory } from "./liveSession";
import { LiveSpeaker, type VoiceChoice } from "./liveSpeaker";
import { ScreenTalk } from "./screenTalk";
import { probeHeight, probeWidth } from "./sceneChange";

type Sound = { shared: boolean; mic: boolean; voiceOnly?: boolean };
const clock = () => performance.now();

function surface(track: MediaStreamTrack) {
  const kind = track.getSettings().displaySurface;
  const name =
    kind === "window"
      ? "窗口"
      : kind === "browser"
        ? "标签页"
        : kind === "monitor"
          ? "屏幕"
          : "共享画面";
  return kind && track.label ? name + " · " + track.label : name;
}
const release = (s?: MediaStream) => s?.getTracks().forEach((t) => t.stop());
export function captureMessage(e: unknown) {
  if (e instanceof DOMException) {
    if (e.name === "NotAllowedError" || e.name === "AbortError")
      return "共享已取消或未获授权。请检查屏幕或麦克风权限。";
    if (e.name === "NotFoundError")
      return "找不到所选设备。请检查麦克风或重新选择画面。";
  }
  if (e instanceof CaptureError) return e.message;
  return "无法启动采集，请重新选择可共享的窗口，或关闭声音选项后重试。";
}
class CaptureError extends Error {}

// 每次授权对应一个独立实例。关闭后即使权限弹窗、编码或预览迟到，也丢弃其结果。
export class CaptureSession {
  readonly service: LiveProvider;
  readonly talk: ScreenTalk;
  readonly terms=new ScreenTerms();
  readonly history=new SessionHistory();
  readonly speaker:LiveSpeaker;
  private closed = false;
  private voice?: VoiceLoop;
  private voiceOnly = false;
  private manual = new AbortController();
  get signal() {
    return this.manual.signal;
  }
  skipTurn() {
    this.speaker.stop();
    this.voice?.skipTurn();
  }
  private broadcast: (event: VoiceUpdate) => void;
  pauseVoice(paused: boolean) {
    if(paused)this.speaker.stop();
    this.voice?.setPaused(paused);
  }
  playing(value: boolean) {
    if(value)this.speaker.stop();
    this.talk.hold("replay", value);
    this.voice?.duringPlayback(value);
  }
  private screen?: MediaStream;
  private microphone?: MediaStream;
  private output?: MediaStream;
  private context?: AudioContext;
  private analyser?: AnalyserNode;
  private levels = new Float32Array(1024);
  private recorder?: MediaRecorder;
  private segmentTimer?: number;
  private tickTimer?: number;
  private started = 0;
  private media = new RecentMedia();
  private canvas = document.createElement("canvas");
  private probe = document.createElement("canvas");
  private audio = "无声音";
  private warning = "";
  private source = "";
  private video: HTMLVideoElement;
  private show: (state: LiveSummary) => void;
  private fail: (reason: string) => void;
  constructor(
    video: HTMLVideoElement,
    service: LiveProvider,
    show: (state: LiveSummary) => void,
    fail: (reason: string) => void,
    broadcast: (event: VoiceUpdate) => void,
    choice:VoiceChoice | undefined,
    status:(value:string)=>void,
  ) {
    this.video = video;
    this.service = {...service,terms:this.terms,ask:(input,signal)=>service.ask(input.segmentOnly?input:{
      screenTerms:this.terms,
      ...input,turn:input.turn??this.history.begin(input.question),
    },signal)};
    this.show = show;
    this.fail = fail;
    let latest:VoiceUpdate|undefined;
    this.speaker=new LiveSpeaker(choice,(busy,playing,label)=>{
      this.talk.hold("speech",busy);
      this.voice?.holdOutput(playing,choice?.interrupt);
      if(!this.closed){
        status(label);
        if(latest && latest.speaking!==busy)broadcast(latest={...latest,speaking:busy});
      }
    });
    const deliver=(event:VoiceUpdate)=>{
      if(this.closed)return;
      latest=undefined;
      this.speaker.stop();
      broadcast(latest={...event,speaking:false});
      if(event.stage==="answer")this.speaker.say(event.text);
    };
    this.talk = new ScreenTalk(this.service, (text, memory) => {
      deliver({ stage: "answer", text, memory, proactive: true, manual: !this.microphone });
    });
    this.broadcast = event => {
      this.talk.hold("voice", !["ready", "answer", "error"].includes(event.stage));
      deliver(event);
    };
  }
  private exit(reason: string) {
    if (!this.closed) {
      this.close();
      this.fail(reason);
    }
  }
  private observe(stream: MediaStream) {
    if (this.closed) {
      release(stream);
      return false;
    }
    for (const t of stream.getTracks()) {
      if (t.readyState === "ended") {
        release(stream);
        throw new CaptureError("共享已结束。");
      }
      t.onended = () => this.exit("共享来源已关闭，已停止采集并清空临时缓存。已存的桌宠记忆会保留。");
    }
    return true;
  }
  async start(sound: Sound) {
    this.voiceOnly = !!sound.voiceOnly;
    if (sound.voiceOnly && !sound.mic)
      throw new CaptureError("请先开启麦克风对话。");
    if (
      !sound.voiceOnly &&
      (!navigator.mediaDevices?.getDisplayMedia ||
        typeof MediaRecorder === "undefined")
    )
      throw new CaptureError(
        "此运行环境不支持屏幕采集，请更新 WebView2 后重试。",
      );
    const options: DisplayMediaStreamOptions & {
      systemAudio: string;
      windowAudio: string;
    } = {
      video: {
        width: { ideal: 1280, max: 1280 },
        height: { ideal: 720, max: 720 },
        frameRate: { ideal: 15, max: 20 },
      },
      audio: sound.shared,
      systemAudio: sound.shared ? "include" : "exclude",
      windowAudio: sound.shared ? "window" : "exclude",
    };
    const screen = sound.voiceOnly
      ? new MediaStream()
      : await navigator.mediaDevices.getDisplayMedia(options);
    if (!this.observe(screen)) return;
    this.screen = screen;
    const track = screen.getVideoTracks()[0];
    if (!track && !sound.voiceOnly)
      throw new CaptureError("未取得画面，已取消本次采集。");
    if (track) track.onmute = () => this.talk.hold("source", true);
    this.source = sound.voiceOnly ? "仅语音 · 未共享屏幕" : surface(track);
    const audioTracks = sound.shared ? screen.getAudioTracks() : [];
    if (!sound.shared) screen.getAudioTracks().forEach((t) => t.stop());
    if (sound.shared && !audioTracks.length)
      this.warning =
        "共享源没有提供音轨。请在系统选择器中勾选共享音频，或选择支持音频的来源。";
    if (sound.mic) {
      const mic = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!this.observe(mic)) return;
      this.microphone = mic;
      if (!mic.getAudioTracks().length)
        throw new CaptureError("没有取得麦克风音轨。");
    }
    const sources = [
      ...audioTracks,
      ...(this.microphone?.getAudioTracks() ?? []),
    ];
    // 混音轨一创建就归本次会话管理，语音初始化未完成时关闭也能释放。
    const output = (this.output = new MediaStream(track ? [track] : []));
    if (sources.length) {
      this.audio = [
        audioTracks.length ? "共享声音" : "",
        this.microphone ? "麦克风" : "",
      ]
        .filter(Boolean)
        .join(" + ");
      const ctx = (this.context = new AudioContext());
      await ctx.resume();
      if (this.closed) return;
      const mix = ctx.createMediaStreamDestination();
      for (const t of mix.stream.getAudioTracks()) output.addTrack(t);
      const analyser = (this.analyser = ctx.createAnalyser());
      analyser.fftSize = this.levels.length;
      for (const t of sources) {
        const source = ctx.createMediaStreamSource(new MediaStream([t]));
        const gain = ctx.createGain();
        gain.gain.value = 1 / sources.length;
        source.connect(gain);
        gain.connect(analyser);
      }
      // 不接扬声器，避免麦克风回放。只把混音结果接到本地视频编码器。
      analyser.connect(mix);
      this.voice = new VoiceLoop(
        ctx,
        this.service,
        this.broadcast,
        () =>
          this.voiceOnly
            ? Promise.resolve({ image: "", count: 0 })
            : this.sheet(6, undefined, true),
        (warning) => {
          this.warning = warning;
        },
      );
      await this.voice.init(
        this.microphone?.getAudioTracks()[0],
        audioTracks[0],
      );
      if (this.closed) return;
    }
    if (!this.voiceOnly) {
      this.video.srcObject = this.output;
      this.video.muted = true;
      await this.video.play();
      if (this.closed) return;
    }
    this.started = clock();
    this.canvas.width = 640;
    this.canvas.height = 360;
    this.probe.width = probeWidth;
    this.probe.height = probeHeight;
    if (!this.voiceOnly) this.record();
    this.sample();
    this.tickTimer = window.setInterval(() => {
      try {
        this.sample();
      } catch {
        this.exit("采集失败，已停止共享并清空临时缓存。已存的桌宠记忆会保留。");
      }
    }, 500);
  }
  private record() {
    if (this.closed || !this.output) return;
    const start = clock();
    const mimeType = ["video/webm;codecs=vp8,opus", "video/webm"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    if (!mimeType) throw new CaptureError("此设备不能录制 WebM，已停止共享。");
    const recorder = (this.recorder = new MediaRecorder(this.output, {
      mimeType,
      videoBitsPerSecond: 1800000,
      audioBitsPerSecond: 64000,
    }));
    let end = 0,
      bytes = 0;
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (this.closed || !e.data.size) return;
      bytes += e.data.size;
      if (bytes > LIMIT_BYTES || clock() - start > WINDOW_MS) {
        this.exit("编码中断或缓存超过上限，已停止并清空临时缓存。已存的桌宠记忆会保留。");
        return;
      }
      chunks.push(e.data);
    };
    recorder.onerror = () => this.exit("录制中断，已停止共享。");
    recorder.onstop = () => {
      if (this.closed) return;
      if (!end) {
        this.exit("媒体来源中断，已停止共享。");
        return;
      }
      if (bytes)
        this.media.appendClip(
          { start, end, blob: new Blob(chunks, { type: recorder.mimeType }) },
          clock(),
        );
    };
    // WebM 的任意 timeslice 通常没有独立文件头。每段单独封装，便于直接回放和淘汰。
    recorder.start(1000);
    this.segmentTimer = window.setTimeout(() => {
      if (this.closed) return;
      try {
        end = clock();
        if (recorder.state === "inactive") throw new Error();
        recorder.stop();
        this.record();
      } catch {
        this.exit("无法继续录制，已释放画面和声音。");
      }
    }, SEGMENT_MS);
  }
  private sample() {
    if (this.closed) return;
    const now = clock(),
      v = this.video;
    const ctx = this.canvas.getContext("2d");
    const track = this.screen?.getVideoTracks()[0];
    if (
      !this.voiceOnly &&
      this.service.images &&
      v.videoWidth &&
      v.videoHeight &&
      v.readyState >= 2 &&
      ctx &&
      track?.readyState === "live" && track.enabled && !track.muted
    ) {
      const scale = Math.min(640 / v.videoWidth, 360 / v.videoHeight);
      const w = v.videoWidth * scale,
        h = v.videoHeight * scale;
      ctx.fillStyle = "#12231f";
      ctx.fillRect(0, 0, 640, 360);
      ctx.drawImage(v, (640 - w) / 2, (360 - h) / 2, w, h);
      const frame = { time: now, jpeg: this.canvas.toDataURL("image/jpeg", 0.78) };
      this.media.appendFrame(frame, now);
      this.talk.hold("source", false);
      if (this.talk.watching) {
        const probe = this.probe.getContext("2d", { willReadFrequently: true });
        if (probe) {
          probe.drawImage(this.canvas, 0, 0, probeWidth, probeHeight);
          const pixels = probe.getImageData(0, 0, probeWidth, probeHeight).data;
          void this.talk.tick(frame, pixels, contactSheet);
        }
      }
    } else {
      this.talk.hold("source", true);
    }
    let volume = 0;
    if (this.analyser) {
      this.analyser.getFloatTimeDomainData(this.levels);
      const rms = Math.sqrt(
        this.levels.reduce((s, x) => s + x * x, 0) / this.levels.length,
      );
      volume = Math.min(100, Math.round(220 * Math.sqrt(rms)));
    }
    this.show({
      source: this.source,
      audio: this.audio,
      warning: this.warning,
      captions: this.voice?.recent() ?? "",
      voiceOnly: this.voiceOnly,
      talkStatus: this.talk.status(),
      volume,
      started: this.started,
      elapsed: now - this.started,
      ...this.media.read(now),
    });
  }
  async sheet(seconds: number, clip?: Clip, voice = false) {
    const now = clock();
    const captions = this.voice?.recent(
      clip?.start ?? now - seconds * 1000,
      clip?.end ?? now,
    );
    if (this.voiceOnly || !this.service.images)
      return { image: "", count: 0, at: now, captions };
    const selected = this.media.select(now, seconds, clip);
    const frames = voice ? voiceFrames(selected) : selected;
    if (!frames.length)
      throw new CaptureError(
        "暂时没有可用画面。请保持共享窗口可见，稍后重试。",
      );
    const image = await contactSheet(frames, now);
    if (this.closed) throw new CaptureError("共享已停止。");
    return {
      image,
      count: frames.length,
      at: now,
      captions,
    };
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.terms.clear();
    this.speaker.stop();
    this.history.setEnabled(false);
    this.talk.enable(false);
    this.manual.abort();
    this.voice?.close();
    clearTimeout(this.segmentTimer);
    clearInterval(this.tickTimer);
    try {
      if (this.recorder && this.recorder.state !== "inactive")
        this.recorder.stop();
    } catch {
      /* 即使编码器关闭失败，也必须释放所有采集设备。 */
    }
    release(this.output);
    release(this.screen);
    release(this.microphone);
    void this.context?.close().catch(() => {});
    this.video.pause();
    this.video.srcObject = null;
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.probe.width = this.probe.height = 0;
    this.media.clear();
  }
}

async function contactSheet(frames: Sample[], now: number) {
  const canvas = document.createElement("canvas");
  const columns = frames.length === 1 ? 1 : 2;
  canvas.width = 640 * columns;
  canvas.height = 390 * Math.ceil(frames.length / columns);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#12231f";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "white";
  ctx.font = "16px sans-serif";
  for (let i = 0; i < frames.length; i++) {
    const img = new Image();
    img.src = frames[i].jpeg;
    await img.decode();
    const x = (i % columns) * 640,
      y = Math.floor(i / columns) * 390;
    ctx.drawImage(img, x, y);
    ctx.fillText(
      i + 1 + "   ·   " + ((now - frames[i].time) / 1000).toFixed(1) + " 秒前",
      x + 12,
      y + 381,
    );
  }
  const png = canvas.toDataURL("image/png");
  if (png.length >= 8000000)
    throw new CaptureError("画面过大，请尝试较短的时间范围。");
  return png;
}
