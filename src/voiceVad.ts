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
  private floor = 0.0015;
  constructor(
    rate: number,
    mic: boolean,
    start: () => void,
    final: (pcm: Int16Array) => void,
  ) {
    this.rate = rate;
    this.mic = mic;
    this.start = start;
    this.final = final;
  }
  reset() {
    this.samples = [];
    this.active = false;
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

export function downsample(chunks: Float32Array[], count: number, rate: number) {
  const data = new Float32Array(count);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  const scale = rate / 16000,
    size = Math.floor(count / scale);
  // 首尾补短静音，减少短句在识别起点和终点的截断。
  const pcm = new Int16Array(size + 8000);
  for (let i = 0; i < size; i++) {
    const start = Math.floor(i * scale),
      end = Math.max(start + 1, Math.floor((i + 1) * scale));
    let sum = 0;
    for (let j = start; j < end; j++) sum += data[j];
    pcm[i + 3200] = Math.round(
      Math.max(-1, Math.min(1, sum / (end - start))) * 32767,
    );
  }
  return pcm;
}
