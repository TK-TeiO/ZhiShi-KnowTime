import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Bookmark, ChevronRight } from "lucide-react";
import type { Thread } from "./conversations";
import { questionPreview } from "./chatReading";

type Props = {
  thread: Thread;
  history: RefObject<HTMLDivElement | null>;
  jump: (index: number) => void;
  toggle: (index: number) => void;
  waiting: boolean;
};

export function QuestionMap({ thread, history, jump, toggle, waiting }: Props) {
  const { messages, bookmarks } = thread;
  const points = useMemo(
    () => messages.flatMap((m, i) => (m.role === "user" ? [i] : [])),
    [messages],
  );
  const rail = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [current, select] = useState(0);
  const [peek, preview] = useState<{ n: number; y: number } | null>(null);
  const marked = useMemo(() => new Set(bookmarks), [bookmarks]);
  useLayoutEffect(() => {
    const el = history.current;
    if (!el || !points.length) return;
    let frame = 0;
    function sync() {
      frame = 0;
      if (!el) return;
      const reference =
        el.getBoundingClientRect().top + Math.min(el.clientHeight * 0.28, 128);
      let lo = 0,
        hi = points.length;
      if (el.scrollHeight - el.clientHeight - el.scrollTop <= 4) lo = hi;
      // 查找视口顶部附近的提问，长会话也只测量少量节点。
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const node = document.getElementById("msg-" + points[mid]);
        if (node && node.getBoundingClientRect().top <= reference) lo = mid + 1;
        else hi = mid;
      }
      select(Math.max(0, lo - 1));
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(sync);
    }
    const resizer = new ResizeObserver(schedule);
    resizer.observe(el);
    el.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      resizer.disconnect();
      el.removeEventListener("scroll", schedule);
    };
  }, [points, history]);
  useLayoutEffect(() => {
    const el = rail.current;
    const button = el?.children[current] as HTMLElement | undefined;
    if (!button || !el || peek || el.matches(":hover")) return;
    if (
      button.offsetTop < el.scrollTop ||
      button.offsetTop + button.offsetHeight > el.scrollTop + el.clientHeight
    )
      el.scrollTop = button.offsetTop - el.clientHeight / 2;
  }, [current, points]);
  if (points.length < 2) return null;
  const index = peek ? points[peek.n] : undefined;
  const info = index === undefined ? null : questionPreview(messages, index);
  function inspect(n: number, button: HTMLElement) {
    const bounds = box.current!.getBoundingClientRect();
    const r = button.getBoundingClientRect();
    preview({ n, y: r.top - bounds.top + r.height / 2 });
  }
  function visit(n: number) {
    preview(null);
    jump(points[n]);
  }
  return (
    <div
      className="qm-wrap"
      ref={box}
      role="navigation"
      aria-label="按问题跳转"
      onMouseLeave={() => preview(null)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) preview(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          preview(null);
          e.stopPropagation();
          return;
        }
        const focus = Array.from(rail.current?.children ?? []).indexOf(
          e.target as Element,
        );
        if (focus < 0) return;
        const n =
          e.key === "ArrowUp"
            ? Math.max(focus - 1, 0)
            : e.key === "ArrowDown"
              ? Math.min(points.length - 1, focus + 1)
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? points.length - 1
                  : -1;
        if (n < 0) return;
        e.preventDefault();
        const target = rail.current!.children[n] as HTMLButtonElement;
        target.scrollIntoView({ block: "nearest" });
        target.focus({ preventScroll: true });
        inspect(n, target);
      }}
    >
      <div
        ref={rail}
        className="question-map"
        onScroll={(e) => {
          const hovered =
            e.currentTarget.querySelector<HTMLButtonElement>("button:hover");
          if (hovered)
            inspect(
              Array.from(e.currentTarget.children).indexOf(hovered),
              hovered,
            );
          else if (!e.currentTarget.contains(document.activeElement))
            preview(null);
        }}
      >
        {points.map((i, n) => (
          <button
            key={i}
            type="button"
            tabIndex={current === n ? 0 : -1}
            aria-current={current === n ? "step" : undefined}
            aria-label={"跳到第 " + (n + 1) + " 个问题"}
            aria-description={
              (marked.has(i) ? "已加书签 · " : "") +
              messages[i].text.slice(0, 110)
            }
            data-marked={marked.has(i) || undefined}
            data-peek={peek?.n === n || undefined}
            onMouseEnter={(e) => inspect(n, e.currentTarget)}
            onFocus={(e) => inspect(n, e.currentTarget)}
            onClick={() => visit(n)}
          >
            <i />
          </button>
        ))}
      </div>
      {peek && index !== undefined && info && (
        <div
          className="qm-preview"
          style={{
            top:
              "clamp(min(82px, 50%), " + peek.y + "px, max(50%, 100% - 82px))",
          }}
        >
          <div className="qm-card">
            <div className="qm-tally">
              <span>
                第 {peek.n + 1} / {points.length} 问
              </span>
              <button
                type="button"
                title={marked.has(index) ? "取消书签" : "添加书签"}
                aria-pressed={marked.has(index)}
                onClick={() => toggle(index)}
              >
                <Bookmark fill={marked.has(index) ? "currentColor" : "none"} />
              </button>
            </div>
            <button
              type="button"
              className="qm-open"
              onClick={() => visit(peek.n)}
            >
              <strong>{info.question}</strong>
              <span>
                {info.answer ||
                  (waiting && index === messages.length - 1
                    ? "正在回答…"
                    : "暂未收到回答")}
              </span>
              <ChevronRight />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
