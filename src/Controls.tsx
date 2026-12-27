import { useState, type CSSProperties, type RefObject } from "react";
import { Check, Mic, Moon, Palette, Sun } from "lucide-react";
import type { Data, TimerMode } from "./model";

type Props = { d: Data; patch: (update: Partial<Data>) => void };
const schemes = [
  ["白天", "day", Sun],
  ["黑夜", "night", Moon],
] as const;
const colors = [
  ["松林", "#226c58"],
  ["海湾", "#275fa3"],
  ["暮紫", "#7052a2"],
  ["琥珀", "#995216"],
  ["莓果", "#a53359"],
];
export function theme(color?: string) {
  if (color === "day" || color === "night") {
    const ink = color === "day" ? "#17181b" : "#f2f3f5";
    return { "--accent": ink, "--green": ink } as CSSProperties;
  }
  const value = color && /^#[0-9a-f]{6}$/i.test(color) ? color : colors[0][1];
  // Light custom colors still need readable white text on primary buttons.
  const [r, g, b] = value
    .slice(1)
    .match(/../g)!
    .map((n) => parseInt(n, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  const lightness = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const weight = Math.min(
    100,
    Math.floor(100 * Math.pow(0.175 / Math.max(0.001, lightness), 1 / 2.4)),
  );
  return {
    "--accent": value,
    "--green": "color-mix(in srgb, var(--accent) " + weight + "%, black)",
  } as CSSProperties;
}
export function Appearance({ d, patch }: Props) {
  const color = d.theme ?? colors[0][1];
  return (
    <section className="appearance">
      <h2>
        <Palette />
        主题色
      </h2>
      <div className="palette">
        {schemes.map(([label, mode, Icon]) => (
          <button
            type="button"
            key={mode}
            aria-pressed={color === mode}
            onClick={() => patch({ theme: mode })}
          >
            <span className={"scheme-" + mode}>
              {color === mode ? <Check aria-hidden /> : <Icon aria-hidden />}
            </span>
            {label}
          </button>
        ))}
        {colors.map(([label, hex]) => (
          <button
            key={hex}
            aria-pressed={color === hex}
            onClick={() => patch({ theme: hex })}
          >
            <span style={{ background: hex }}>
              {color === hex && <Check />}
            </span>
            {label}
          </button>
        ))}
        <label>
          <input
            aria-label="自定义主题色"
            type="color"
            value={/^#[0-9a-f]{6}$/i.test(color) ? color : colors[0][1]}
            onChange={(e) => patch({ theme: e.target.value })}
          />
          自定义
        </label>
      </div>
    </section>
  );
}
function Minutes({
  label,
  value,
  set,
}: {
  label: string;
  value: number;
  set: (n: number) => void;
}) {
  const [draft, change] = useState<string>();
  function commit() {
    const n = Number(draft);
    if (Number.isInteger(n) && n >= 1 && n <= 1440) set(n);
    change(undefined);
  }
  return (
    <label>
      {label}
      <input
        aria-label={label + "分钟"}
        type="number"
        min="1"
        max="1440"
        value={draft ?? value}
        onChange={(e) => change(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      分
    </label>
  );
}
const modes: [TimerMode, string][] = [
  ["up", "正计时"],
  ["down", "倒计时"],
  ["pomodoro", "番茄钟"],
];
export function TimerControls({ d, patch }: Props) {
  const mode = d.active?.mode ?? d.mode ?? "up";
  return (
    <>
      <div className="timerModes" role="group" aria-label="计时模式">
        {modes.map(([id, label]) => (
          <button
            key={id}
            aria-pressed={mode === id}
            disabled={!!d.active && mode !== id}
            title={d.active ? "结束计时后可切换模式" : label}
            onClick={() => !d.active && patch({ mode: id })}
          >
            {label}
          </button>
        ))}
      </div>
      {!d.active && mode !== "up" && (
        <div className="durations">
          {mode === "down" ? (
            <Minutes
              key="down"
              label="倒计时"
              value={d.countdownMinutes ?? 45}
              set={(n) => patch({ countdownMinutes: n })}
            />
          ) : (
            <>
              <Minutes
                label="学习"
                value={d.focusMinutes ?? 25}
                set={(n) => patch({ focusMinutes: n })}
              />
              <Minutes
                label="休息"
                value={d.restMinutes ?? 5}
                set={(n) => patch({ restMinutes: n })}
              />
            </>
          )}
        </div>
      )}
    </>
  );
}
export interface DictationProvider {
  transcribe: (options: { language: "zh-CN" }) => Promise<string>;
}
export function Dictation({
  target,
  provider,
}: {
  target: RefObject<HTMLTextAreaElement | null>;
  provider?: DictationProvider;
}) {
  const [info, explain] = useState(""),
    [busy, setBusy] = useState(false);
  async function dictate() {
    const area = target.current;
    if (!area) return;
    area.focus();
    if (!provider) {
      explain(
        "本功能暂未实现。已预留语音转写接口和文字插入位置，尚未接入本地语音模型或在线转写服务。知时不会开启麦克风。现在可以在输入框按 Win + H 使用 Windows 语音输入。",
      );
      return;
    }
    setBusy(true);
    try {
      const text = await provider.transcribe({ language: "zh-CN" });
      if (area.isConnected)
        area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
    } catch {
      explain("转写失败，原文已保留，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="dictation">
      <button type="button" onClick={dictate} disabled={busy}>
        <Mic />
        语音输入
      </button>
      {info && <p role="status">{info}</p>}
    </div>
  );
}
