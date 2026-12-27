import { useEffect, useState } from "react";
import { Mic } from "lucide-react";
import { call, native } from "./model";

export function VoiceSettings() {
  const [ready, setReady] = useState<boolean>();
  useEffect(() => {
    if (native) void call<{ asr: boolean }>("voice_status")
      .then(pack => setReady(pack.asr)).catch(() => setReady(false));
  }, []);
  return (
    <section className="ai-service" aria-label="本机听写">
      <div className="ai-heading">
        <Mic />
        <h2>本机听写</h2>
        <span role="status">{!native ? "仅桌面版" : ready === undefined ? "检查中…" : ready ? "千问已就绪" : "缺少语音包"}</span>
      </div>
      <p>{ready === false
        ? "请检查程序旁「语音模型」里的 Qwen3-ASR 和 runtime 文件夹。"
        : "打开实时陪伴的麦克风后，千问在本机听写。回答以文字显示在桌宠上方，气泡会随内容展开。"}</p>
    </section>
  );
}
