import {PartialText} from "./localSpeech";
import {voiceRoutes} from "./voiceRoutes";
import {customService} from "./customServices";
import { call } from "./model";
import type { LiveProvider } from "./liveProvider";
import { Utterance } from "./voiceVad";
import { encode, prepareTap, tap } from "./audioTap";

export type VoiceUpdate = {
  stage:
    | "ready"
    | "listening"
    | "decoding"
    | "thinking"
    | "answer"
    | "error"
    | "replay"
    | "paused";
  text: string;
  heard?: string;
  manual?: boolean;
  proactive?: boolean;
  memory?: string;
  speaking?: boolean;
};
type Caption = { order: number; time: number; words: string };
type Snapshot = { image: string; count: number };
const now = () => performance.now();
export class VoiceLoop {
  // Bind both the microphone and media track to one local profile for this session.
  private readonly choice=voiceRoutes().live??"local";
  private readonly transcriber=customService(this.choice,"asr");
  private draft=new PartialText(pcm=>this.recognize(pcm,true),text=>{
    if(!this.ended&&!this.paused&&!this.replay&&!this.working)this.emit({stage:"listening",text:"暂听 · "+text,heard:text});
  });
  private async recognize(pcm:Int16Array,preview=false){
    if(this.choice==="local")return call<string>("voice_input",{pcm:encode(pcm),preview,terms:this.provider.terms?.list()});
    const p=this.transcriber;
    if(!p?.local)throw "请在「功能分配」重新选择本机连续听写服务。";
    return call<string>("transcribe_clip",{id:p.id,rev:p.rev,endpoint:p.endpoint,model:p.model,localOnly:true,pcm:encode(pcm)});
  }
  private ctx: AudioContext;
  private provider: LiveProvider;
  private emit: (event: VoiceUpdate) => void;
  private snapshot: () => Promise<Snapshot>;
  private captions: Caption[] = [];
  private captionOrder = 0;
  private taps: (() => void)[] = [];
  private input?: Utterance;
  private background?: Utterance;
  private pending?: Promise<void>;
  private epoch = 0;
  private ended = false;
  private paused = false;
  private replay = false;
  private working = false;
  private output=false;
  private allowInterrupt=false;
  holdOutput(on:boolean, allowInterrupt=false){
    if(this.output===on)return;
    this.output=on;this.allowInterrupt=allowInterrupt;
    this.background?.reset();
    if(!allowInterrupt){this.draft.clear();this.input?.reset();}
  }
  private request?: AbortController;
  private notify: (text: string) => void;
  constructor(
    ctx: AudioContext,
    provider: LiveProvider,
    emit: (event: VoiceUpdate) => void,
    snapshot: () => Promise<Snapshot>,
    notify: (text: string) => void,
  ) {
    this.ctx = ctx;
    this.provider = provider;
    this.emit = emit;
    this.snapshot = snapshot;
    this.notify = notify;
  }
  async init(mic?: MediaStreamTrack, shared?: MediaStreamTrack) {
    const useWorklet = await prepareTap(this.ctx);
    if (this.ended) return;
    if(this.choice==="local"&&(mic||shared)){try{void call("voice_input",{pcm:"",warm:true}).catch(()=>{});}catch{ /* no native bridge */ }}
    if (shared) {
      this.background = new Utterance(
        this.ctx.sampleRate,
        false,
        () => {},
        (pcm) => this.caption(pcm),
      );
      this.attach(shared, this.background, false, useWorklet);
    }
    if (mic) {
      this.input = new Utterance(
        this.ctx.sampleRate,
        true,
        () => this.emit({ stage: "listening", text: "我在听…" }),
        (pcm) => void this.turn(pcm),
        this.choice==="local"?pcm=>this.draft.push(pcm):undefined,
      );
      this.attach(mic, this.input, true, useWorklet);
      this.emit({ stage: "ready", text: "麦克风已开，直接和我说话吧。" });
    }
  }
  private attach(
    track: MediaStreamTrack,
    detector: Utterance,
    isMic: boolean,
    useWorklet: boolean,
  ) {
    const accept = (pcm: Float32Array) => {
      if (
        this.ended ||
        this.paused ||
        this.replay ||
        (this.output && (!isMic || !this.allowInterrupt)) ||
        (isMic && this.working)
      )
        return;
      detector.feed(pcm);
    };
    this.taps.push(tap(this.ctx, track, isMic, useWorklet, accept));
  }
  private caption(pcm: Int16Array) {
    if (!pcm.length || this.pending) return;
    const time = now(),
      order = ++this.captionOrder,
      id = this.epoch;
    this.pending = this.recognize(pcm)
      .then((words) => {
        if (!this.ended && id === this.epoch && words.trim())
          this.captions.push({ order, time, words: words.trim().slice(0, 240) });
      })
      .catch(() => {
        if (!this.ended && id === this.epoch)
          this.notify("共享声音本地听写不可用，仍可查看和回放画面。");
      })
      .finally(() => {
        if (id === this.epoch) this.pending = undefined;
      });
  }
  recent(start = now() - 30000, end = now(), through = this.captionOrder) {
    this.captions = this.captions.filter((c) => c.time >= now() - 30000);
    return this.captions
      .filter((c) => c.time >= start && c.time <= end && c.order <= through)
      .map((c) => c.words)
      .join("　")
      .slice(-540);
  }
  private async turn(pcm: Int16Array) {
    this.draft.clear();
    if (this.working || this.ended || this.paused || this.replay) return;
    if (!pcm.length) {
      this.emit({ stage: "ready", text: "我在听，刚才那句没听清。" });
      return;
    }
    this.working = true;
    const id = this.epoch;
    const valid = () =>
      id === this.epoch && !this.ended && !this.paused && !this.replay;
    this.emit({ stage: "decoding", text: "正在本机听写…" });
    // Enqueue the microphone before requesting a final media caption on the shared recognizer.
    const recognition=this.recognize(pcm);
    this.background?.flush();
    // 只等本次发言结束时已开始的听写。同一时刻的后续字幕也不带入。
    const ended = now(),
      through = this.captionOrder,
      pending = this.pending;
    const captionsReady = pending && Promise.race([
      pending,
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
    const visual = this.snapshot().catch(() => ({ image: "", count: 0 }));
    try {
      const heard = (await recognition).trim();
      if (!valid()) return;
      if (!heard) {
        this.emit({ stage: "ready", text: "没听清这句，能再说一次吗？" });
        return;
      }
      this.emit({ stage: "thinking", text: "正在想…", heard });
      // 字幕的等待上限从发言结束计时，与听写和截图并行。
      const frame=await visual;
      if(captionsReady)await Promise.race([captionsReady,new Promise(resolve=>setTimeout(resolve,180))]);
      if (!valid()) return;
      const captions = this.recent(ended - 15000, ended, through);
      const request = (this.request = new AbortController());
      const { text: answer, accept } = await this.provider.ask(
        {
          ...frame,
          question: heard,
          captions,
          voice: true,
        },
        request.signal,
      );
      if (!valid()) return;
      accept();
      this.emit({ stage: "answer", text: answer, heard });
    } catch (e) {
      if (valid()) this.emit({ stage: "error", text: String(e).slice(0, 250) });
    } finally {
      if (valid()) {
        this.request = undefined;
        this.working = false;
      }
    }
  }
  skipTurn() {
    if (!this.working || this.ended || this.paused || this.replay) return;
    this.interrupt();
    this.emit({ stage: "ready", text: "已打断这一轮，可以重新说了。" });
  }
  interrupt() {
    this.draft.clear();
    this.epoch++;
    this.pending = undefined;
    this.request?.abort();
    this.request = undefined;
    this.input?.reset();
    this.background?.reset();
    this.working = false;
  }
  setPaused(paused: boolean) {
    if (
      this.ended ||
      (this.replay && !paused) ||
      !this.input ||
      this.paused === paused
    )
      return;
    this.paused = paused;
    if (this.replay) return;
    this.interrupt();
    this.emit(
      paused
        ? { stage: "paused", text: "已暂停听写和自动提问。" }
        : { stage: "ready", text: "麦克风对话已恢复。" },
    );
  }
  duringPlayback(play: boolean) {
    if (this.ended || this.replay === play) return;
    this.replay = play;
    // 回放时取消旧听写、还未发送的问题；用户主动暂停时不自动恢复。
    this.interrupt();
    if (this.input)
      this.emit(
        play
          ? { stage: "replay", text: "正在回放，已暂停听写与自动提问。" }
          : this.paused
            ? { stage: "paused", text: "已暂停听写和自动提问。" }
            : { stage: "ready", text: "已回到实时，可以继续对话。" },
      );
  }
  close() {
    this.ended = true;
    this.interrupt();
    this.taps.forEach((stop) => stop());
    this.taps = [];
    this.captions = [];
  }
}
