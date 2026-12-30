import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  useId,
} from "react";
import {
  ArrowDownWideNarrow,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Lightbulb,
  Maximize2,
  Minus,
  Monitor,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Server,
  Shuffle,
  X,
} from "lucide-react";
import {
  handshake,
  scaleAmounts,
  sequenceMoves,
  type Diagram,
} from "./diagramSpec";
import type { Sequence } from "./studyPages";
import "./smartUI.css";
import { ProgramCard } from "./ProgramCard";
import { PageReplacement } from "./PageLab";
import { QuizView, FunctionView, SortingView } from "./TeachingDemos.tsx";
import { useDemoState } from "./DemoSession";
import type { ProgramSnapshot } from "./programReplay";
import { maxQuantity, playbackSpeeds, readNativeSnapshot, type NativeSnapshot } from "./nativeDemoState";

const formatValue = new Intl.NumberFormat("zh-CN", {
  maximumFractionDigits: 4,
});
function fmt(n: number) {
  if (n !== 0 && Math.abs(n) < 0.0001) return n.toExponential(3);
  return formatValue.format(n);
}
function axis(v: number, max: number) {
  return { "--fill": (100 * v) / max + "%" } as CSSProperties;
}

export function Frame({
  title,
  summary,
  extra,
  resume,
  persistent,
  children,
}: {
  title: string;
  summary: string;
  extra?: ReactNode;
  resume?: ReactNode;
  persistent?: boolean;
  children: ReactNode | ((collapse: () => void) => ReactNode);
}) {
  const [wide, expand] = useState(false);
  const [copied, status] = useState<"ok" | "manual" | "idle">("idle");
  const [height, setHeight] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const fallback = useRef<HTMLTextAreaElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (!wide) {
      if (persistent) d.setAttribute("open", "");
      return () => d.removeAttribute("open");
    }
    d.showModal();
    return () => {
      d.close();
      trigger.current?.focus({ preventScroll: true });
    };
  }, [wide, persistent]);
  useEffect(() => {
    if (copied === "manual") fallback.current?.select();
    if (copied !== "ok") return;
    const id = setTimeout(() => status("idle"), 1800);
    return () => clearTimeout(id);
  }, [copied]);
  useEffect(() => {
    status("idle");
  }, [summary]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      status("ok");
    } catch {
      status("manual");
    }
  };
  const content = (
    <>
      <div className="si-head">
        <strong id={heading}>{title}</strong>
        {extra && (
          <div data-search-ignore className="si-options">
            {extra}
          </div>
        )}
        {resume}
        <div data-search-ignore className="si-actions">
          <button
            type="button"
            title={copied === "ok" ? "已复制" : "复制当前结果"}
            aria-label={copied === "ok" ? "已复制" : "复制当前结果"}
            onClick={copy}
          >
            {copied === "ok" ? <Check /> : <Copy />}
          </button>
          <button
            type="button"
            ref={trigger}
            title={wide ? "退出放大" : "放大查看"}
            aria-label={wide ? "退出放大" : "放大查看"}
            onClick={(e) => {
              if (!wide)
                setHeight(
                  e.currentTarget.closest("section")?.clientHeight ?? 0,
                );
              expand(!wide);
            }}
          >
            {wide ? <X /> : <Maximize2 />}
            {persistent && !wide && <span className="si-expand-label">放大操作</span>}
          </button>
        </div>
      </div>
      {copied === "manual" && (
        <label className="si-manual" data-search-ignore>
          按 Ctrl+C 复制当前结果
          <textarea readOnly ref={fallback} value={summary} />
        </label>
      )}
      {typeof children === "function" ? children(() => expand(false)) : children}
    </>
  );
  return (
    <section
      className="ks-demo si-card"
      aria-label={title}
      style={wide ? { minHeight: height } : undefined}
    >
      {wide || persistent ? (
        <dialog
          className={wide ? "si-expanded" : "program-inline"}
          ref={dialog}
          aria-labelledby={heading}
          onCancel={(e) => {
            e.preventDefault();
            e.stopPropagation();
            expand(false);
          }}
          onKeyDown={(e) => {
            if (wide) e.stopPropagation();
          }}
        >
          <div className="si-body">{content}</div>
        </dialog>
      ) : (
        <div className="si-body">{content}</div>
      )}
    </section>
  );
}

export function useNativeControls<T extends NativeSnapshot>(
  spec: Diagram,
  defaults: T,
  pause?: () => void,
) {
  const { saved, onSnapshot, inNote } = useDemoState<NativeSnapshot>();
  // Keep the saved point fixed while experimenting, including across changes
  // to the host's draft. Saving a new bookmark remounts this view.
  const [start] = useState(() => readNativeSnapshot(saved, spec) as T | undefined);
  const [view, update] = useState(start ?? defaults);
  const previous = useRef(view);
  useLayoutEffect(() => {
    if (view === previous.current) return;
    previous.current = view;
    onSnapshot?.(view);
  }, [view, onSnapshot]);
  const resume = inNote && start && (
    <button
      className="si-resume"
      type="button"
      data-search-ignore
      onClick={() => { pause?.(); update(start); }}
    >
      <RotateCcw />回到保存处
    </button>
  );
  return [view, update, resume] as const;
}

function ProcessView({
  spec,
}: {
  spec: Extract<Diagram, { kind: "steps" | "tcp" }>;
}) {
  const tcp = spec.kind === "tcp";
  const [playing, play] = useState(false);
  const [view, update, resume] = useNativeControls<Extract<NativeSnapshot, { kind: "steps" | "tcp" }>>(
    spec,
    tcp
      ? { kind: "tcp", client: spec.client, server: spec.server, loss: false, index: 0, speed: 1 }
      : { kind: "steps", index: 0, speed: 1, expanded: false },
    () => play(false),
  );
  const { index, speed } = view;
  const seeds = view.kind === "tcp" ? [view.client, view.server] : [0, 0];
  const loss = view.kind === "tcp" && view.loss;
  const expanded = view.kind === "steps" && view.expanded;
  const s: Sequence = tcp ? handshake(seeds[0], seeds[1], loss) : spec.sequence;
  const step = s.steps[index],
    last = s.steps.length - 1;
  const long = s.steps.length > 8;
  const inRows = !s.left && s.steps.some((x) => x.cells?.length);
  const moves = inRows
    ? s.steps.map((x, i) => sequenceMoves(s.steps[i - 1]?.cells, x.cells))
    : [];
  // 只滚动演示内的长列表，不能让历史消息跟着跳。放大切换时也会重新定位。
  const follow = useCallback(
    (list: HTMLDivElement | null) => {
      if (!list || !long || expanded) return;
      const row = list.querySelector<HTMLElement>('[aria-current="step"]');
      if (!row) return;
      const reveal = () => {
        const area = list.getBoundingClientRect(),
          pos = row.getBoundingClientRect();
        const pad = 10;
        if (index === 0) list.scrollTop = 0;
        else if (
          pos.top < area.top + pad ||
          pos.height >= list.clientHeight - pad * 2
        )
          list.scrollTop += pos.top - area.top - pad;
        else if (pos.bottom > area.bottom - pad)
          list.scrollTop += pos.bottom - area.bottom + pad;
      };
      // 原生对话框在 showModal 之前宽高为零，等到布局完成再测量。
      const observer = new ResizeObserver(reveal);
      observer.observe(list);
      observer.observe(row);
      return () => observer.disconnect();
    },
    [index, long, expanded],
  );

  useEffect(() => {
    if (!playing) return;
    if (index === last) {
      play(false);
      return;
    }
    const stop = () => {
      if (document.hidden) play(false);
    };
    const time = setTimeout(
      () => update((v) => ({ ...v, index: Math.min(last, v.index + 1) })),
      (tcp ? 3900 : 2400) / speed,
    );
    document.addEventListener("visibilitychange", stop);
    return () => {
      clearTimeout(time);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [index, last, playing, speed, tcp, update]);
  function jump(i: number) {
    play(false);
    update({ ...view, index: Math.min(last, Math.max(0, i)) });
  }
  const summary = [
    spec.title,
    index +
      1 +
      " / " +
      (last + 1) +
      " · " +
      step.label +
      (step.lost ? "（丢失）" : ""),
    step.meta,
    step.states?.join(" / "),
    step.status,
    step.cells?.join(" · "),
    step.detail,
  ]
    .filter(Boolean)
    .join("\n");
  const options = view.kind === "tcp" ? (
    <div className="si-switch" role="group" aria-label="握手情形">
      {["正常握手", "最后的 ACK 丢失"].map((name, i) => (
        <button
          type="button"
          key={name}
          aria-pressed={loss === !!i}
          onClick={() => {
            play(false);
            update({ ...view, loss: !!i, index: last });
          }}
        >
          {name}
        </button>
      ))}
    </div>
  ) : last >= 4 ? (
    <div className="si-count">
      <span>共 {last + 1} 步</span>
      {long && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => update({ ...view, expanded: !expanded })}
        >
          {expanded ? "收起" : "展开全部"}
        </button>
      )}
    </div>
  ) : undefined;
  return (
    <Frame title={spec.title} summary={summary} extra={options} resume={resume}>
      <div
        className="si-process"
        onKeyDown={(e) => {
          if (
            e.target instanceof HTMLInputElement ||
            e.target instanceof HTMLSelectElement ||
            e.altKey ||
            e.metaKey ||
            e.ctrlKey
          )
            return;
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.stopPropagation();
            e.preventDefault();
            const next = index + (e.key === "ArrowLeft" ? -1 : 1);
            jump(next);
            if (e.target instanceof Element && e.target.closest(".si-step"))
              e.currentTarget
                .querySelectorAll<HTMLButtonElement>(".si-step")
                [next]?.focus({ preventScroll: true });
          }
        }}
      >
        {s.left && (
          <div className="si-actors">
            {[s.left, s.right].map((v, i) => (
              <div key={i}>
                <b>
                  {tcp && (i ? <Server /> : <Monitor />)}
                  {v}
                </b>
                {step.states && <span>{step.states[i]}</span>}
              </div>
            ))}
          </div>
        )}
        <div
          ref={follow}
          className={long && !expanded ? "si-window" : undefined}
        >
          <div
            className={
              s.left ? "si-wires" : inRows ? "si-steps si-table" : "si-steps"
            }
          >
            {s.steps.map((x, k) => {
              return (
                <button
                  key={k}
                  type="button"
                  className="si-step"
                  aria-current={k === index ? "step" : undefined}
                  data-state={
                    k > index ? "future" : k === index ? "now" : "past"
                  }
                  data-lost={x.lost || undefined}
                  data-reverse={x.from === "right" || undefined}
                  onClick={() => jump(k)}
                  aria-label={[
                    k + 1,
                    x.from &&
                      (x.from === "right"
                        ? s.right + " 发往 " + s.left
                        : s.left + " 发往 " + s.right),
                    x.label,
                    x.meta,
                    inRows && x.cells?.join("，"),
                    x.lost && "丢失",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                >
                  <span className="si-num" aria-hidden>
                    {k + 1}
                  </span>
                  <span className="si-message">
                    <b>
                      {x.label}
                      {x.lost && " · 丢失"}
                    </b>
                    {x.meta && <span>{x.meta}</span>}
                  </span>
                  {inRows && !!x.cells?.length && (
                    <span className="si-snapshot">
                      {moves[k] && (
                        <svg
                          aria-hidden="true"
                          viewBox={"0 0 " + x.cells.length + " 1"}
                          preserveAspectRatio="none"
                        >
                          {moves[k]!.map(
                            (from, to) =>
                              from !== to && (
                                <line
                                  key={to}
                                  x1={from + 0.5}
                                  y1="0"
                                  x2={to + 0.5}
                                  y2="1"
                                  vectorEffect="non-scaling-stroke"
                                  data-direction={
                                    from > to ? "back" : "forward"
                                  }
                                />
                              ),
                          )}
                        </svg>
                      )}
                      {x.cells.map((value, to) => {
                        const from = moves[k]?.[to] ?? to;
                        return (
                          <span
                            key={to}
                            data-direction={
                              from === to
                                ? undefined
                                : from > to
                                  ? "back"
                                  : "forward"
                            }
                          >
                            {value}
                          </span>
                        );
                      })}
                    </span>
                  )}
                  {s.left && (
                    <span className="si-wire" aria-hidden>
                      {k === index && <i key={seeds.join() + String(loss)} />}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        {step.status && <div className="si-status">{step.status}</div>}
        {!inRows && !!step.cells?.length && (
          <div className="ks-cells">
            {step.cells.map((c, i) => (
              <span key={i} data-state={c.split("\n")[1]}>
                {c}
              </span>
            ))}
          </div>
        )}
        <div
          className="si-fact ks-explain"
          data-side={step.lost ? "lost" : step.from}
          aria-live="polite"
          aria-atomic="true"
        >
          <Lightbulb aria-hidden />
          <div>
            <b>{step.why || step.label}</b>
            <div>{step.detail}</div>
          </div>
        </div>
        <div className="ks-buttons si-play" data-search-ignore>
          <div>
            <button
              type="button"
              title="回到第一步并暂停"
              aria-label="重置演示"
              disabled={!index&&!playing}
              onClick={()=>jump(0)}
            >
              <RotateCcw />
            </button>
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
                if (index === last) update({ ...view, index: 0 });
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
          </div>
          <input
            type="range"
            min={1}
            max={last + 1}
            aria-label="演示进度"
            value={index + 1}
            style={axis(index, last)}
            onChange={(e) => jump(+e.target.value - 1)}
          />
          <span>
            {index + 1} / {last + 1}
          </span>
          <select
            aria-label="播放速度"
            value={speed}
            onChange={(e) => update({ ...view, speed: +e.target.value })}
          >
            {playbackSpeeds.map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
          {view.kind === "tcp" && (
            <button
              type="button"
              onClick={() => {
                update({
                  ...view,
                  client: Math.floor(Math.random() * 490) + 10,
                  server: Math.floor(Math.random() * 490) + 500,
                });
                play(false);
              }}
              aria-label="换一组初始序号"
              title="换一组初始序号"
            >
              <Shuffle />
            </button>
          )}
        </div>
      </div>
    </Frame>
  );
}

function ScaleView({ spec }: { spec: Extract<Diagram, { kind: "scale" }> }) {
  const [{ qty }, set, resume] = useNativeControls(spec, { kind: "scale", qty: spec.base });
  const update = (qty: number) => set({ kind: "scale", qty });
  const max = maxQuantity(spec.base);
  const rows = scaleAmounts(spec, qty);
  const summary = [
    spec.title,
    qty + spec.unit,
    ...rows.map(
      (r) =>
        r.name + " · " + fmt(r.amount) + r.unit + (r.fixed ? "（固定）" : ""),
    ),
  ].join("\n");
  return (
    <Frame title={spec.title} summary={summary} resume={resume}>
      <div className="si-quantity">
        <div>
          <small>
            基准 {spec.base} {spec.unit}
          </small>
          <strong>
            {qty} {spec.unit}
          </strong>
        </div>
        <div className="si-adjust" data-search-ignore>
          <button
            type="button"
            aria-label="减少一份"
            disabled={qty <= 1}
            onClick={() => update(qty - 1)}
          >
            <Minus />
          </button>
          <input
            type="range"
            aria-label="调整数量"
            min="1"
            max={max}
            value={qty}
            style={axis(qty - 1, max - 1)}
            onChange={(e) => update(+e.target.value)}
          />
          <button
            type="button"
            aria-label="增加一份"
            disabled={qty >= max}
            onClick={() => update(qty + 1)}
          >
            <Plus />
          </button>
        </div>
        <button
          data-search-ignore
          type="button"
          title="恢复基准"
          aria-label="恢复基准"
          disabled={qty === spec.base}
          onClick={() => update(spec.base)}
        >
          <RotateCcw />
        </button>
      </div>
      <div className="si-amounts" aria-live="polite">
        {rows.map((r, i) => (
          <div key={i}>
            <div>
              {r.name} {r.fixed && <small>固定</small>}
            </div>
            <strong>
              {fmt(r.amount)} <small>{r.unit}</small>
            </strong>
          </div>
        ))}
      </div>
    </Frame>
  );
}

function PlotView({
  spec,
}: {
  spec: Extract<Diagram, { kind: "compare" | "trend" }>;
}) {
  const { values, labels, unit } = spec;
  const trend = spec.kind === "trend";
  const [view, update, resume] = useNativeControls<Extract<NativeSnapshot, { kind: "compare" | "trend" }>>(
    spec,
    trend ? { kind: "trend", selected: values.length - 1 } : { kind: "compare", sorted: false },
  );
  const selected = view.kind === "trend" ? view.selected : values.length - 1;
  const sorted = view.kind === "compare" && view.sorted;
  const pick = (i: number) => {
    if (i !== selected) update({ kind: "trend", selected: i });
  };
  function pointAt(e: React.PointerEvent<HTMLDivElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    if (b.width)
      pick(
        Math.min(
          last,
          Math.max(0, Math.round((last * (e.clientX - b.left)) / b.width)),
        ),
      );
  }
  const lo = Math.min(...values),
    hi = Math.max(...values),
    last = values.length - 1;
  const order = labels.map((_, i) => i);
  if (sorted) order.sort((a, b) => values[b] - values[a]);
  const summary = [
    spec.title,
    ...(trend
      ? [
          "当前 · " +
            labels[selected] +
            " · " +
            fmt(values[selected]) +
            " " +
            unit,
        ]
      : []),
    ...order.map((i) => labels[i] + " · " + fmt(values[i]) + " " + unit),
  ].join("\n");
  const x = (i: number) => (i * 100) / last;
  const y = (i: number) =>
    hi === lo ? 50 : 94 - (88 * (values[i] - lo)) / (hi - lo);
  const diff = values[selected] - values[selected ? selected - 1 : 0];
  const extra = trend ? undefined : (
    <button type="button" aria-pressed={sorted} onClick={() => update({ kind: "compare", sorted: !sorted })}>
      <ArrowDownWideNarrow />
      {sorted ? "原顺序" : "降序"}
    </button>
  );
  return (
    <Frame title={spec.title} summary={summary} extra={extra} resume={resume}>
      {trend ? (
        <div className="si-trend">
          <div className="si-reading" aria-live="polite">
            <div>
              <small>{labels[selected]}</small>
              <strong>
                {fmt(values[selected])} {unit}
              </strong>
            </div>
            <span>
              {selected
                ? "较上个点 " + (diff > 0 ? "+" : "") + fmt(diff) + " " + unit
                : "起点"}
            </span>
          </div>
          <div className="si-extremes">
            <span>
              最低 {fmt(lo)} {unit}
            </span>
            <span>
              最高 {fmt(hi)} {unit}
            </span>
          </div>
          <div
            className="si-chart"
            onPointerMove={(e) => {
              if (e.pointerType === "mouse" || e.buttons === 1) pointAt(e);
            }}
            onPointerDown={pointAt}
          >
            <svg
              className="si-path"
              preserveAspectRatio="none"
              viewBox="0 0 100 100"
              aria-hidden
            >
              <polyline
                points={values.map((_, i) => x(i) + "," + y(i)).join(" ")}
                stroke="currentColor"
                strokeWidth="2.5"
                vectorEffect="non-scaling-stroke"
                fill="none"
                strokeLinejoin="round"
              />
              <line
                x1={x(selected)}
                x2={x(selected)}
                y1={0}
                y2={100}
                stroke="currentColor"
                vectorEffect="non-scaling-stroke"
                strokeDasharray="4 4"
              />
            </svg>
            {values.map((_, i) => (
              <span
                key={i}
                className="si-dot"
                data-on={selected === i}
                style={{ top: y(i) + "%", left: x(i) + "%" }}
              />
            ))}
          </div>
          <div className="si-axis">
            {labels.length <= 8 && labels.every((t) => t.length <= 7) ? (
              labels.map((label, i) => (
                <span data-selected={selected === i} key={i}>
                  {label}
                </span>
              ))
            ) : (
              <>
                <span>{labels[0]}</span>
                <span>{labels[last]}</span>
              </>
            )}
          </div>
          <input
            type="range"
            aria-label="查看数据点"
            aria-valuetext={
              labels[selected] + " " + fmt(values[selected]) + unit
            }
            min={0}
            max={last}
            value={selected}
            style={axis(selected, last)}
            onChange={(e) => pick(+e.target.value)}
          />
        </div>
      ) : (
        <div className="si-compare">
          {order.map((i) => (
            <div key={i}>
              <div>
                <span>{labels[i]}</span>
                <strong>
                  {fmt(values[i])} {unit}
                </strong>
              </div>
              <div className="si-bar">
                <span
                  style={{ width: (hi ? (100 * values[i]) / hi : 0) + "%" }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </Frame>
  );
}
function ProgramView({ spec }: { spec: Extract<Diagram, { kind: "program" }> }) {
  const { saved, onSnapshot } = useDemoState<ProgramSnapshot>();
  return (
    <Frame persistent title={spec.title} summary={spec.html}>
      <ProgramCard key={spec.html} html={spec.html} saved={saved} onSnapshot={onSnapshot} />
    </Frame>
  );
}

export function SmartUI({ spec }: { spec: Diagram }) {
  if (spec.kind === "quiz") return <QuizView spec={spec} Frame={Frame} useControls={useNativeControls} />;
  if (spec.kind === "function-plot") return <FunctionView spec={spec} Frame={Frame} useControls={useNativeControls} />;
  if (spec.kind === "sorting") return <SortingView spec={spec} Frame={Frame} useControls={useNativeControls} />;
  if (spec.kind === "page-replacement") return <PageReplacement spec={spec} Frame={Frame} />;
  if (spec.kind === "program") return <ProgramView spec={spec} />;
  if (spec.kind === "steps" || spec.kind === "tcp")
    return <ProcessView spec={spec} />;
  if (spec.kind === "scale") return <ScaleView spec={spec} />;
  return <PlotView spec={spec} />;
}
