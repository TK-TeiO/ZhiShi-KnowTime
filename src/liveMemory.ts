// 所有时间戳均来自同一个单调时钟，避免系统日期变化扰乱先后顺序。
export const WINDOW_MS = 30000;
export const SEGMENT_MS = 3000;
export const LIMIT_BYTES = 24 * 1024 * 1024;
export type Clip = { start: number; end: number; blob: Blob };
export type Sample = { time: number; jpeg: string };

// Adjacent identical captures need only one panel. Use the most recent
// timestamp of each run and keep transitions, including a return to A.
export function voiceFrames(frames: Sample[]) {
  return frames.filter((frame, i) => frame.jpeg !== frames[i + 1]?.jpeg);
}
export type LiveSummary = {
  source: string;
  audio: string;
  warning: string;
  volume: number;
  clips: Clip[];
  started: number;
  elapsed: number;
  samples: number;
  captions: string;
  voiceOnly: boolean;
  talkStatus: string;
};

export class RecentMedia {
  private clips: Clip[] = [];
  private frames: Sample[] = [];
  appendClip(clip: Clip, now: number) {
    if (
      clip.blob.size &&
      clip.end > clip.start &&
      clip.blob.size <= LIMIT_BYTES
    )
      this.clips.push(clip);
    this.trim(now);
  }
  appendFrame(frame: Sample, now: number) {
    this.frames.push(frame);
    this.trim(now);
  }
  trim(now: number) {
    const cutoff = now - WINDOW_MS;
    // 按片段的开始时间过期，最早的片段也不越过保留边界。
    this.clips = this.clips
      .filter((c) => c.start >= cutoff)
      .sort((a, b) => a.start - b.start);
    this.frames = this.frames.filter((f) => f.time >= cutoff).slice(-64);
    let used = this.clips.reduce((n, c) => n + c.blob.size, 0);
    while (used > LIMIT_BYTES) used -= this.clips.shift()!.blob.size;
  }
  read(now: number) {
    this.trim(now);
    return { clips: this.clips.slice(), samples: this.frames.length };
  }
  select(now: number, seconds: number, clip?: Clip) {
    this.trim(now);
    const frames = this.frames.filter(
      (f) =>
        f.time >= (clip?.start ?? now - seconds * 1000) &&
        f.time <= (clip?.end ?? now),
    );
    // 从窗口起点到最近画面等距取样，只向单次问答提供明确选中的画面。
    if (frames.length <= 6) return frames;
    return Array.from(
      { length: 6 },
      (_, i) => frames[Math.round(((frames.length - 1) * i) / 5)],
    );
  }
  clear() {
    this.clips = [];
    this.frames = [];
  }
}

// 回放片段先于预览过期时，不得再发送该片段的画面和字幕。
export function previewDeadline(at: number, clip?: Clip) {
  return Math.min(at, clip?.start ?? at) + WINDOW_MS;
}

export function timeLabel(ms: number) {
  const sec = Math.floor(Math.max(ms, 0) / 1000);
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}
