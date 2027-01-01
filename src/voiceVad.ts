// 在音频时钟上判断开口和停顿，避免窗口最小化后计时器节流截断句子。
export class Utterance {
  private samples: Float32Array[] = [];
  private active = false;
  private silent = 0;
  private count = 0;
  private voiced = 0;
  private rate: number;
  private mic: boolean;
  private start: () => void;
  private final: (pcm: Int16Array) => void;
  private preview?: (pcm:Int16Array)=>void;
  private nextDraft=1.3;
  private floor = 0.0015;
  constructor(
    rate: number,
    mic: boolean,
    start: () => void,
    final: (pcm: Int16Array) => void,
    preview?: (pcm:Int16Array)=>void,
  ) {
    this.rate = rate;
    this.mic = mic;
    this.start = start;
    this.final = final;
    this.preview=preview;
  }
  reset() {
    this.samples = [];
    this.active = false;
    this.nextDraft=1.3;
    this.silent = this.count = this.voiced = 0;
  }
  feed(input: Float32Array) {
    if (!input.length) return;
    let power = 0;
    for (const n of input) power += n * n;
    const rms = Math.sqrt(power / input.length);
    const talking =
      rms >
      Math.max(this.mic ? 0.006 : 0.003, Math.min(0.035, this.floor * 2.8));
    this.samples.push(input);
    this.count += input.length;
    if (!this.active && !talking) {
      this.floor = this.floor * 0.95 + rms * 0.05;
      while (this.count > this.rate * 0.22 && this.samples.length > 1)
        this.count -= this.samples.shift()!.length;
      return;
    }
    if (talking) {
      this.silent = 0;
      this.voiced += input.length;
      if (!this.active) {
        this.active = true;
        this.start();
      }
      if(this.preview && this.count>=this.rate*this.nextDraft && this.count<13*this.rate){
        this.nextDraft=this.count/this.rate+.8;
        this.preview(downsample(this.samples,this.count,this.rate));
      }
    } else this.silent += input.length;
    if (
      this.silent >= this.rate * (this.mic ? 0.72 : 0.46) ||
      this.count > this.rate * (this.mic ? 13 : 4.5)
    )
      this.flush();
  }
  flush() {
    if (!this.active) return;
    const pcm =
      this.voiced > this.rate * 0.09
        ? downsample(this.samples, this.count, this.rate)
        : new Int16Array();
    this.reset();
    this.final(pcm);
  }
}

const lead = 3200, padding = lead + 4800;
export function downsample(chunks: Float32Array[], count: number, rate: number, pad = true) {
  const data = new Float32Array(count);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  const scale = rate / 16000,
    size = Math.floor(count / scale);
  // 首尾补短静音，减少短句在识别起点和终点的截断。
  const pcm = new Int16Array(size + (pad ? padding : 0));
  const startAt = pad ? lead : 0;
  for (let i = 0; i < size; i++) {
    const start = Math.floor(i * scale),
      end = Math.max(start + 1, Math.floor((i + 1) * scale));
    let sum = 0;
    for (let j = start; j < end; j++) sum += data[j];
    pcm[i + startAt] = Math.round(
      Math.max(-1, Math.min(1, sum / (end - start))) * 32767,
    );
  }
  return pcm;
}

export const uploadSeconds = 5 * 60;

// Keep the local recognizer's short input bound independent of the microphone session.
// A pause only ends a part. No chunk is sent to an external service here.
export class DictationAudio {
  private rate: number;
  private local?: (pcm: Int16Array) => void;
  private chunks: Float32Array[] = [];
  private count = 0;
  private elapsed = 0;
  private quiet = 0;
  private voiced = false;
  private parts: Int16Array[] = [];

  private preview?: (pcm:Int16Array)=>void;
  private nextDraft=1.3;
  constructor(rate: number, local?: (pcm: Int16Array) => void, preview?:(pcm:Int16Array)=>void) {
    this.preview=preview;
    this.rate = rate;
    this.local = local;
  }
  feed(input: Float32Array) {
    const rate = this.rate;
    let level = 0;
    let pos = 0;
    while (pos < input.length) {
      const left = this.local ? Infinity : uploadSeconds * rate - this.elapsed;
      if (left <= 0) break;
      const piece = input.subarray(pos, pos + Math.min(left, 15 * rate - this.count));
      pos += piece.length;
      let power = 0;
      for (const value of piece) power += value * value;
      level = Math.sqrt(power / piece.length);
      this.voiced ||= level > .001;
      this.quiet = level < .004 ? this.quiet + piece.length : 0;
      this.chunks.push(piece);
      this.count += piece.length;
      this.elapsed += piece.length;
      // Near the hard boundary even a brief gap is better than splitting a word.
      const pause = this.count >= 12 * rate ? .08 : .32;
      if (this.count >= 15 * rate || (this.local && this.count >= 7 * rate && this.quiet >= pause * rate))
        this.flush();
      else if(this.preview && this.local && this.voiced && this.count>=rate*this.nextDraft){
        this.nextDraft=this.count/rate+.8;
        this.preview(downsample(this.chunks,this.count,rate));
      }
    }
    return { time: this.elapsed / rate, level: Math.min(1, level * 12),
      full: !this.local && this.elapsed >= uploadSeconds * rate };
  }
  private flush() {
    if (!this.count) return;
    if (!this.local) {
      // Keep only PCM16 between parts. Add the lead-in and tail once for the whole WAV.
      this.parts.push(downsample(this.chunks, this.count, this.rate, false));
    } else if (this.voiced && (this.elapsed > this.count || this.count > this.rate * .18)) {
      this.local(downsample(this.chunks, this.count, this.rate));
    }
    this.chunks = [];
    this.count = this.quiet = 0;
    this.nextDraft=1.3;
    if (this.local) this.voiced = false;
  }
  finish() {
    this.flush();
    if (this.local || !this.voiced || this.elapsed <= this.rate * .18) return;
    const pcm = new Int16Array(this.parts.reduce((size, part) => size + part.length, padding));
    let offset = lead;
    for (const part of this.parts) {
      pcm.set(part, offset);
      offset += part.length;
    }
    return pcm;
  }
}
