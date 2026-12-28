import { useEffect, useState } from "react";
import { Download, Mic } from "lucide-react";
import { call, native } from "./model";

type Pack = {
  asr: boolean;
  install?: null | { active: false; error: string } |
    { active: true; stage: string; percent: number; bytes: number; total: number };
};

export function VoiceSettings({ compact = false }: { compact?: boolean }) {
  const [pack, setPack] = useState<Pack>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = pack?.install?.active === true;
  useEffect(() => {
    if (!native || busy) return;
    let stopped = false;
    let timer: number;
    async function refresh() {
      try {
        const next = await call<Pack>("voice_status");
        if (stopped) return;
        setPack(next);
        if (next.install?.active) timer = window.setTimeout(refresh, 500);
      } catch {
        if (!stopped) setError("无法检查语音包，请重新打开设置。");
      }
    }
    void refresh();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [busy, active]);

  async function change(cancel: boolean) {
    setBusy(true);
    setError("");
    try {
      await call("install_voice", { cancel });
      setPack(await call<Pack>("voice_status"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  if (compact && (!pack || (pack.asr && !active))) return null;
  const progress = pack?.install;
  const message = error || (!progress?.active && !pack?.asr && progress?.error);
  const controls = native && !pack?.asr && (
    <div className="voice-install">
      {progress?.active && (
        <div role="status">
          <span>{progress.stage} · {progress.percent}%</span>
          <progress max={100} value={progress.percent} aria-label="语音包安装进度" />
          <small>{Math.floor(progress.bytes / 1000000)} / {Math.ceil(progress.total / 1000000)} MB · 可以切换页面，请保持知时运行</small>
        </div>
      )}
      {!active && <small>从 GitHub 下载千问听写模型和运行库，约 887 MB。安装时请预留 2.2 GB 空间。</small>}
      {message && <span role="alert">{message}</span>}
      {pack && <button type="button" className={active ? "" : "primary"} disabled={busy}
        onClick={() => void change(active)}>
        {!active && <Download size={16} />}
        {active ? "取消安装" : message ? "重新下载安装" : "一键下载安装"}
      </button>}
    </div>
  );
  if (compact) return controls;
  return (
    <section className="ai-service" aria-label="本机听写">
      <div className="ai-heading">
        <Mic />
        <h2>本机听写</h2>
        <span role="status">{!native ? "仅桌面版" : active ? "安装中" :
          pack?.asr ? "千问已就绪" : !pack && !error ? "检查中…" : "缺少语音包"}</span>
      </div>
      {controls}
      <p>安装后可在「实时陪伴」打开麦克风，千问在本机将语音转成文字。桌宠以文字回答。安装不会开启麦克风。</p>
    </section>
  );
}
