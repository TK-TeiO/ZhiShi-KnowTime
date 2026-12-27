import { memo, useEffect, useState } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { sequenceFrom, type Sequence } from "./studyPages";
import { StudyCode } from "./StudyCode";
import "./knowledge.css";

export const sampleSequence = [
  "时间向下，每段数据 100 字节。观察 ACK 何时开始前进。",
  "~~~zhishi-steps",
  JSON.stringify({
    title: "缺失的 100 字节",
    left: "客户端 A",
    right: "服务器 B",
    steps: [
      [
        "right",
        "ACK = 201",
        "服务器已按序收到前 200 字节，下一个期望字节是 201。",
      ],
      ["left", "SEQ = 201 · 100 字节", "第 201 至 300 字节在途中丢失。", true],
      [
        "left",
        "SEQ = 301 · 100 字节",
        "服务器暂存 301 至 400，但中间仍有缺口。",
      ],
      ["right", "ACK = 201 · 第 1 次重复", "累计确认还停在 201。"],
      ["left", "SEQ = 401 · 100 字节", "服务器继续缓存到 500。"],
      ["right", "ACK = 201 · 第 2 次重复", "前面的空缺仍然存在。"],
      ["left", "SEQ = 501 · 100 字节", "服务器又收到了 501 至 600。"],
      [
        "right",
        "ACK = 201 · 第 3 次重复",
        "在这个例子中，发送方触发快速重传。",
      ],
      [
        "left",
        "重传 SEQ = 201",
        "缺失的 201 至 300 已收到，原先缓存的后续数据也连起来了。",
      ],
      [
        "right",
        "ACK = 601",
        "确认号从 201 跳到 601，因为前 600 字节都已连续到达。",
      ],
    ].map(([from, label, detail, lost], i) => ({
      from,
      label,
      detail,
      lost,
      status: "下一个期望字节 " + (i < 8 ? 201 : 601),
      cells: ["101–200", "201–300", "301–400", "401–500", "501–600"].map(
        (name, n) =>
          name +
          "\n" +
          (n === 0 || i >= 8
            ? "连续"
            : n === 1
              ? i
                ? "缺失"
                : "未到"
              : i >= 2 * n - 2
                ? "暂存"
                : "未到"),
      ),
    })),
  }),
  "~~~",
  "**想一想**　如果 401 至 500 也丢了，补发第一段之后，累计确认号是多少？",
].join("\n");

function Stepper({ sequence: s }: { sequence: Sequence }) {
  const [index, setIndex] = useState(0);
  const [playing, play] = useState(false);
  const step = s.steps[index],
    last = s.steps.length - 1;
  const start = Math.max(0, Math.min(index - 2, last - 3));
  useEffect(() => {
    if (!playing) return;
    if (index === last) {
      play(false);
      return;
    }
    const timer = window.setTimeout(
      () => setIndex((i) => Math.min(last, i + 1)),
      2400,
    );
    return () => clearTimeout(timer);
  }, [playing, index, last]);
  function jump(value: number) {
    play(false);
    setIndex(value);
  }
  return (
    <section className="ks-demo" aria-label={s.title}>
      <div className="ks-line">
        <strong>{s.title}</strong>
        <span>
          {index + 1} / {last + 1}
        </span>
      </div>
      {s.left ? (
        <>
          <div className="ks-line ks-actors">
            <b>{s.left}</b>
            <b>{s.right}</b>
          </div>
          <div className="ks-sequence">
            {s.steps.slice(start, start + 4).map((item, offset) => (
              <button
                type="button"
                key={start + offset}
                aria-current={start + offset === index ? "step" : undefined}
                className={
                  (item.from === "right" ? "ks-reverse " : "") +
                  (item.lost ? "ks-lost" : "")
                }
                onClick={() => jump(start + offset)}
                title={item.label}
              >
                <span>{item.label}</span>
                <i aria-hidden="true" />
                {item.lost && <small>丢失</small>}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="ks-list">
          {s.steps.slice(start, start + 4).map((item, offset) => (
            <button
              type="button"
              key={start + offset}
              onClick={() => jump(start + offset)}
              aria-current={start + offset === index ? "step" : undefined}
            >
              <span>{String(start + offset + 1).padStart(2, "0")}</span>
              {item.label}
            </button>
          ))}
        </div>
      )}
      {step.status && (
        <div className="ks-line ks-status">
          <strong>当前状态</strong>
          {step.status}
        </div>
      )}
      {step.cells && (
        <div className="ks-cells">
          {step.cells.map((cell, i) => (
            <span data-state={cell.split("\n")[1]} key={i}>
              {cell}
            </span>
          ))}
        </div>
      )}
      <div className="ks-explain" aria-live="polite">
        <b>{step.label}</b>
        <br />
        {step.detail}
      </div>
      <div className="ks-buttons">
        <button
          type="button"
          title="上一步"
          aria-label="上一步"
          disabled={!index}
          onClick={() => jump(index - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            if (index === last) setIndex(0);
            play(!playing);
          }}
        >
          {playing ? <Pause /> : index === last ? <RotateCcw /> : <Play />}
          {playing ? "暂停" : index === last ? "重播" : "播放"}
        </button>
        <button
          type="button"
          title="下一步"
          aria-label="下一步"
          disabled={index === last}
          onClick={() => jump(index + 1)}
        >
          <ChevronRight />
        </button>
        <input
          type="range"
          aria-label="演示进度"
          min={1}
          max={last + 1}
          value={index + 1}
          onChange={(e) => jump(Number(e.target.value) - 1)}
        />
      </div>
    </section>
  );
}

// 仅将通过结构校验的数据交给本机组件，其他代码块保持原文。
export const StudyContent = memo(function StudyContent({
  text,
}: {
  text: string;
}) {
  return (
    <Markdown
      remarkPlugins={[gfm]}
      components={{
        img: () => null,
        a: ({ children }) => <span>{children}</span>,
        pre: ({ node, children }) => {
          const code = node?.children[0];
          if (code?.type !== "element" || code.tagName !== "code")
            return <pre>{children}</pre>;
          const raw = code.children[0];
          if (raw?.type !== "text") return <pre>{children}</pre>;
          const classes = code.properties.className;
          const language = Array.isArray(classes)
            ? classes.find((name) => String(name).startsWith("language-"))
            : undefined;
          if (language === "language-zhishi-steps") {
            const sequence = sequenceFrom(raw.value);
            if (sequence) return <Stepper key={raw.value} sequence={sequence} />;
          }
          // mdast-util-to-hast 为非空代码补了一个换行，只去掉这一个。
          return (
            <StudyCode
              language={String(language ?? "").slice("language-".length)}
              source={raw.value.replace(/\n$/, "")}
            />
          );
        },
      }}
    >
      {text}
    </Markdown>
  );
});
