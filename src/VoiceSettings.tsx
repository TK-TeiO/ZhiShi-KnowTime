import { useEffect, useRef, useState } from "react";
import { AudioLines, Check, ChevronLeft, ChevronRight, Play, Square } from "lucide-react";
import { call, native } from "./model";
import { speakerName, speechBuffer, type SpokenAudio } from "./liveVoice";
import "./voiceSettings.css";

const sample = "我在呢，我们一起看看下一步吧。";
const pageSize = 8;
type Pack = { asr: boolean; tts: boolean };

export function VoiceSettings({ current, busy, choose }: {
  current: number;
  busy: boolean;
  choose: (id: number) => void;
}) {
  const [pack, setPack] = useState<Pack>();
  const [candidate, setCandidate] = useState(current);
  const [male, setMale] = useState(current >= 58);
  const [page, setPage] = useState(Math.floor((current - (current >= 58 ? 58 : 3)) / pageSize));
  const [phase, setPhase] = useState<"idle" | "loading" | "playing">("idle");
  const [error, setError] = useState("");
  const audio = useRef<AudioContext | null>(null);
  const pending = useRef<Promise<SpokenAudio> | null>(null);
  const turn = useRef(0);
  const first = male ? 58 : 3;
  const end = male ? 103 : 58;
  const pages = Math.ceil((end - first) / pageSize);
  const start = first + pageSize * page;

  useEffect(() => {
    let alive = true;
    if (native) void call<Pack>("voice_status").then(
      value => { if (alive) setPack(value); },
      () => { if (alive) setPack({ asr: false, tts: false }); },
    );
    return () => { alive = false; };
  }, []);

  function stop() {
    turn.current++;
    const ctx = audio.current;
    audio.current = null;
    if (ctx && ctx.state !== "closed") void ctx.close();
  }

  useEffect(() => {
    if (busy) { stop(); setPhase("idle"); }
    return stop;
  }, [busy]);

  function browse(nextMale: boolean, nextPage: number) {
    stop();
    setPhase("idle");
    setError("");
    setMale(nextMale);
    setPage(nextPage);
    const offset = (nextMale ? 58 : 3) + pageSize * nextPage;
    setCandidate(current >= offset && current < offset + pageSize && nextMale === (current >= 58) ? current : offset);
  }

  async function preview(id: number) {
    if (busy || !pack?.tts) return;
    stop();
    setError("");
    if (phase !== "idle" && candidate === id) {
      setPhase("idle");
      return;
    }
    const epoch = turn.current;
    setCandidate(id);
    setPhase("loading");
    try {
      const ctx = (audio.current = new AudioContext());
      await ctx.resume();
      // 连点试听时，只为最后一次选择排队，避免逐个合成已跳过的声音。
      if (pending.current) await pending.current.catch(() => {});
      if (epoch !== turn.current) return;
      const job = call<SpokenAudio>("voice_output", { text: sample, speaker: id });
      pending.current = job;
      const result = await job.finally(() => { pending.current = null; });
      if (epoch !== turn.current) return;
      const source = ctx.createBufferSource();
      source.buffer = speechBuffer(ctx, result);
      source.connect(ctx.destination);
      source.onended = () => {
        if (epoch !== turn.current) return;
        stop();
        setPhase("idle");
      };
      source.start();
      setPhase("playing");
    } catch (e) {
      if (epoch !== turn.current) return;
      stop();
      setPhase("idle");
      setError(typeof e === "string" ? e : "未能播放试听，请检查音色包和输出设备。");
    }
  }

  const notice = !native ? "请在知时桌面版中试听本机音色。"
    : !pack ? "正在检查本机语音包…"
    : !pack.asr || !pack.tts ? "未找到完整的" + [!pack.asr && "千问识别", !pack.tts && "Kokoro 朗读"].filter(Boolean).join("、") + "包，请检查程序旁的「语音模型」文件夹。"
    : "";
  return (
    <section className="voice-settings" aria-label="陪伴声音">
      <div className="ai-heading">
        <AudioLines />
        <h2>陪伴声音</h2>
        <span>使用中 · {speakerName(current)}</span>
      </div>
      <p>千问 Qwen3-ASR 在本机听写，Kokoro 在本机朗读。点音色试听，选用后所有桌宠共用。</p>
      {notice && <p role="status">{notice}</p>}
      <div className="vs-nav">
        <div role="group" aria-label="音色分组">
          {[false, true].map(group => (
            <button key={String(group)} aria-pressed={male === group}
              onClick={() => browse(group, (current >= 58) === group ? Math.floor((current - (group ? 58 : 3)) / pageSize) : 0)}>
              {group ? "男声 · 45" : "女声 · 55"}
            </button>
          ))}
        </div>
        <div>
          <button aria-label="上一组音色" disabled={!page} onClick={() => browse(male, page - 1)}><ChevronLeft /></button>
          <small>{page + 1} / {pages}</small>
          <button aria-label="下一组音色" disabled={page + 1 === pages} onClick={() => browse(male, page + 1)}><ChevronRight /></button>
        </div>
      </div>
      <div className="vs-grid">
        {Array.from({ length: Math.min(pageSize, end - start) }, (_, i) => {
          const id = start + i;
          const active = candidate === id && phase !== "idle";
          return (
            <button key={id} disabled={busy || !pack?.tts}
              className={candidate === id ? "vs-candidate" : ""}
              onClick={() => void preview(id)}
              aria-label={(active ? "停止试听" : "试听") + speakerName(id)}
              aria-pressed={active}>
              {active ? <Square /> : <Play />}
              {speakerName(id)}
              {current === id && <Check aria-label="已使用" />}
            </button>
          );
        })}
      </div>
      <div className="vs-actions">
        <small role="status">{busy ? "请先停止实时陪伴，再试听或更换音色。"
          : error || (phase === "loading" ? "正在合成 " + speakerName(candidate) + "，首次加载需要一点时间…"
          : phase === "playing" ? "正在试听 " + speakerName(candidate) + "，再点一次停止。"
          : "「" + sample + "」")}</small>
        <button disabled={busy || !pack?.tts || candidate === current} className="primary"
          onClick={() => choose(candidate)}>
          {candidate === current ? "已选用" : "选用" + speakerName(candidate)}
        </button>
      </div>
    </section>
  );
}
