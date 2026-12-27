import { call } from "./model";
import type { LiveProvider } from "./liveProvider";
import { Utterance } from "./voiceVad";
import tapUrl from "./voiceWorklet.ts?worker&url";

export type VoiceUpdate = {
  stage:
    | "ready"
    | "listening"
    | "decoding"
    | "thinking"
    | "reading"
    | "answer"
    | "error"
    | "replay"
    | "paused";
  text: string;
  heard?: string;
};
type Caption = { order: number; time: number; words: string };
type Snapshot = { image: string; count: number };
const now = () => performance.now();
function encode(pcm: Int16Array) {
  const bytes = new Uint8Array(pcm.buffer);
  let b = "";
  for (let i = 0; i < bytes.length; i += 8192)
    b += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(b);
}
const recognize = (pcm: Int16Array) =>
  call<string>("voice_input", { pcm: encode(pcm) });

// Kokoro v1.1-zh 的 0–2 为英文发音人，3–57 为中文女声，58–102 为中文男声。
export function speakerId(id?: number) {
  return typeof id === "number" && Number.isInteger(id) && id >= 3 && id <= 102 ? id : 3;
}
export function speakerName(id: number) {
  return (id < 58 ? "女声 " : "男声 ") + String(id < 58 ? id - 2 : id - 57).padStart(2, "0");
}

export type SpokenAudio = { pcm: string; sampleRate: number };
export function speechBuffer(ctx: AudioContext, audio: SpokenAudio) {
  if (!audio?.pcm || audio.sampleRate !== 24000)
    throw Error("Kokoro 音频格式异常。");
  const pcm = new Int16Array(Uint8Array.from(atob(audio.pcm), x => x.charCodeAt(0)).buffer);
  const buffer = ctx.createBuffer(1, pcm.length, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) data[i] = pcm[i] / 32768;
  return buffer;
}
function spokenText(answer: string) {
  return Array.from(
    answer
      .replace(/```[\s\S]*?```/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[*#_`>|~]/g, "")
      .replace(/\d+/g, digits => {
        const read = (n: string) => "零一二三四五六七八九"[Number(n)];
        if (digits.length === 2 && digits[0] !== "0")
          return (digits[0] === "1" ? "" : read(digits[0])) + "十" +
            (digits[1] === "0" ? "" : read(digits[1]));
        return Array.from(digits, read).join("");
      })
      .trim(),
  )
    .slice(0, 300)
    .join("");
}

export class VoiceLoop {
  private ctx: AudioContext;
  private provider: LiveProvider;
  private emit: (event: VoiceUpdate) => void;
  private snapshot: () => Promise<Snapshot>;
  private captions: Caption[] = [];
  private captionOrder = 0;
  private player?: AudioBufferSourceNode;
  private taps: (() => void)[] = [];
  private input?: Utterance;
  private background?: Utterance;
  private pending?: Promise<void>;
  private outputUntil = 0;
  private epoch = 0;
  private ended = false;
  private paused = false;
  private replay = false;
  private working = false;
  private request?: AbortController;
  private previous?: { time: number; question: string; answer: string };
  private speaking = false;
  private notify: (text: string) => void;
  constructor(
    ctx: AudioContext,
    provider: LiveProvider,
    emit: (event: VoiceUpdate) => void,
    snapshot: () => Promise<Snapshot>,
    notify: (text: string) => void,
    private speaker = 3,
  ) {
    this.ctx = ctx;
    this.provider = provider;
    this.emit = emit;
    this.snapshot = snapshot;
    this.notify = notify;
  }
  async init(mic?: MediaStreamTrack, shared?: MediaStreamTrack) {
    let useWorklet = false;
    try {
      await this.ctx.audioWorklet.addModule(tapUrl);
      useWorklet = true;
    } catch {
      /* 旧版 WebView2 回退到浏览器的音频处理节点 */
    }
    if (this.ended) return;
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
    const ctx = this.ctx;
    const source = ctx.createMediaStreamSource(new MediaStream([track]));
    const accept = (pcm: Float32Array) => {
      if (
        this.ended ||
        this.paused ||
        this.replay ||
        this.speaking ||
        now() < this.outputUntil ||
        (isMic && this.working)
      )
        return;
      detector.feed(pcm);
    };
    const mute = ctx.createGain();
    mute.gain.value = 0;
    mute.connect(ctx.destination);
    if (useWorklet) {
      const node = new AudioWorkletNode(ctx, "local-voice-tap");
      node.port.onmessage = (e) => accept(e.data);
      source.connect(node).connect(mute);
      this.taps.push(() => {
        node.port.close();
        source.disconnect();
        node.disconnect();
        mute.disconnect();
      });
    } else {
      const node = ctx.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = (e) =>
        accept(e.inputBuffer.getChannelData(0).slice());
      source.connect(node).connect(mute);
      this.taps.push(() => {
        node.onaudioprocess = null;
        source.disconnect();
        node.disconnect();
        mute.disconnect();
      });
    }
  }
  private caption(pcm: Int16Array) {
    if (!pcm.length || this.pending) return;
    const time = now(),
      order = ++this.captionOrder,
      id = this.epoch;
    this.pending = recognize(pcm)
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
    if (this.previous && now() - this.previous.time > 30000)
      this.previous = undefined;
    return this.captions
      .filter((c) => c.time >= start && c.time <= end && c.order <= through)
      .map((c) => c.words)
      .join("　")
      .slice(-540);
  }
  private async turn(pcm: Int16Array) {
    if (this.working || this.ended || this.paused || this.replay) return;
    if (!pcm.length) {
      this.emit({ stage: "ready", text: "我在听，刚才那句没听清。" });
      return;
    }
    this.working = true;
    const id = this.epoch;
    const valid = () =>
      id === this.epoch && !this.ended && !this.paused && !this.replay;
    this.emit({ stage: "decoding", text: "千问正在本机听写…" });
    this.background?.flush();
    // 只等本次发言结束时已开始的听写。同一时刻的后续字幕也不带入。
    const ended = now(),
      through = this.captionOrder,
      pending = this.pending;
    const visual = this.snapshot().catch(() => ({ image: "", count: 0 }));
    try {
      const heard = (await recognize(pcm)).trim();
      if (!valid()) return;
      if (!heard) {
        this.emit({ stage: "ready", text: "没听清这句，能再说一次吗？" });
        return;
      }
      this.emit({ stage: "thinking", text: "正在想…", heard });
      const frame = await visual;
      if (!valid()) return;
      if (pending)
        await Promise.race([
          pending,
          new Promise((r) => setTimeout(r, 1500)),
        ]);
      if (!valid()) return;
      const captions = this.recent(ended - 15000, ended, through);
      const previous = this.previous;
      const request = (this.request = new AbortController());
      const answer = await this.provider.ask(
        {
          ...frame,
          question: heard,
          captions,
          voice: true,
          previous,
        },
        request.signal,
      );
      if (!valid()) return;
      this.previous = {
        time: now(),
        question: heard,
        answer: answer.slice(0, 300),
      };
      this.emit({ stage: "answer", text: answer, heard });
      const words = spokenText(answer);
      if (!words) return;
      try {
        const audio = await call<SpokenAudio>("voice_output", {
          text: words, speaker: this.speaker,
        });
        if (!valid()) return;
        const buffer = speechBuffer(this.ctx, audio);
        if (this.ctx.state === "suspended") await this.ctx.resume();
        if (!valid()) return;
        this.background?.reset();
        this.speaking = true;
        const player = (this.player = this.ctx.createBufferSource());
        player.buffer = buffer;
        player.connect(this.ctx.destination);
        this.emit({ stage: "reading", text: answer, heard });
        await new Promise<void>((resolve) => {
          player.onended = () => resolve();
          player.start();
        });
        player.disconnect();
        if (valid()) this.emit({ stage: "answer", text: answer, heard });
      } catch {
        if (valid())
          this.emit({
            stage: "error",
            heard,
            text: answer + "（Kokoro 朗读失败，请在桌宠与语音中检查音色包）",
          });
      }
    } catch (e) {
      if (valid()) this.emit({ stage: "error", text: String(e).slice(0, 250) });
    } finally {
      if (valid()) {
        this.request = undefined;
        this.working = false;
        this.player = undefined;
        if (this.speaking) this.outputUntil = now() + 650;
        this.speaking = false;
      }
    }
  }
  skipTurn() {
    if (!this.working || this.ended || this.paused || this.replay) return;
    this.interrupt();
    this.emit({ stage: "ready", text: "已打断这一轮，可以重新说了。" });
  }
  interrupt() {
    this.epoch++;
    this.pending = undefined;
    this.request?.abort();
    this.request = undefined;
    this.input?.reset();
    this.background?.reset();
    this.working = false;
    this.speaking = false;
    this.outputUntil = now() + 550;
    if (this.player) {
      this.player.stop();
      this.player = undefined;
    }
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
    // 回放时取消旧听写、还未发送的问题与朗读；用户主动暂停时不自动恢复。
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
  stopReading() {
    if (this.speaking) {
      this.interrupt();
      this.emit({ stage: "ready", text: "已停止朗读，我在听。" });
    }
  }
  close() {
    this.ended = true;
    this.interrupt();
    this.taps.forEach((stop) => stop());
    this.taps = [];
    this.captions = [];
    this.previous = undefined;
  }
}
