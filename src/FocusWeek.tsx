import { useState } from "react";
import {
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Timer,
} from "lucide-react";
import { brief, clock, pad, shift, type Log } from "./model";
import "./focus-week.css";

type Props = {
  day: string;
  today: string;
  all: Log[];
  onDay: (day: string, scroll?: boolean) => void;
  colorFor: (log: Log) => string;
};

type Block = {
  start: number;
  end: number;
  title: string;
  color: string;
  when: string;
  duration: string;
};

const HOUR = 76;
const hour = (n: number) => pad(n) + ":00";
const midnight = (day: string) => +new Date(day + "T00:00:00");
const monday = (day: string) =>
  shift(day, -((new Date(day + "T12:00").getDay() + 6) % 7));
const shortDate = (day: string) =>
  Number(day.slice(5, 7)) + "月" + Number(day.slice(8)) + "日";
function position(t: number) {
  const d = new Date(t);
  return (
    d.getHours() +
    d.getMinutes() / 60 +
    d.getSeconds() / 3600 +
    d.getMilliseconds() / 3600000
  );
}

function splitDay(day: string, logs: Log[], colorFor: Props["colorFor"]) {
  const left = midnight(day);
  const right = midnight(shift(day, 1));
  const blocks: Block[] = [];
  let total = 0;
  for (const log of logs) {
    const a = Math.max(left, log.start),
      b = Math.min(right, log.end);
    if (!(a < b)) continue;
    const start = position(a);
    const end = b === right ? 24 : position(b);
    const seconds = b - a < 60000;
    const stamp = (t: number) =>
      t === right
        ? "24:00"
        : clock(t) + (seconds ? ":" + pad(new Date(t).getSeconds()) : "");
    blocks.push({
      start,
      end: end > start ? end : Math.min(24, start + (b - a) / 3600000),
      title: log.title?.trim() || "未命名专注",
      when: stamp(a) + "–" + stamp(b),
      duration: b - a < 1000 ? "不足 1 秒" : brief(b - a),
      color: colorFor(log),
    });
    total += b - a;
  }
  return { day, blocks, total };
}

// 连续的有效小时共享一条纵轴，跨整点的计时保持为一个完整的块。
function bandsFor(blocks: Block[], full: boolean) {
  const bands: { from: number; to: number; visible: boolean }[] = [];
  for (let h = 0; h < 24; h++) {
    const visible = full || blocks.some((b) => b.start < h + 1 && b.end > h);
    const previous = bands.at(-1);
    if (previous?.visible === visible) previous.to++;
    else bands.push({ from: h, to: h + 1, visible });
  }
  return bands;
}

// 点击范围至少 16px，实际色条仍沿用原始起止位置。点击范围重合时并排分栏。
function arrange(blocks: Block[], from: number, to: number) {
  const height = (to - from) * HOUR;
  const result = blocks
    .filter((b) => b.start >= from && b.start < to)
    .map((b) => {
      const y = (b.start - from) * HOUR;
      const size = (b.end - b.start) * HOUR;
      const hit = Math.max(16, size);
      const top = Math.max(0, Math.min(height - hit, y - (hit - size) / 2));
      return { b, top, hit, size, offset: y - top, lane: 0, count: 1 };
    })
    .sort((a, b) => a.top - b.top);
  let first = 0;
  let edges: number[] = [];
  function finish(last: number) {
    for (let i = first; i < last; i++) result[i].count = edges.length;
    edges = [];
    first = last;
  }
  result.forEach((box, i) => {
    if (edges.every((edge) => edge <= box.top + 1e-6)) finish(i);
    const open = edges.findIndex((edge) => edge <= box.top + 1e-6);
    box.lane = open === -1 ? edges.length : open;
    edges[box.lane] = box.top + box.hit;
  });
  finish(result.length);
  return result;
}

export function FocusWeek({ day, today, all, onDay, colorFor }: Props) {
  const [full, setFull] = useState(false);
  const first = monday(day);
  const last = shift(first, 6);
  const current = first === monday(today);
  const left = midnight(first),
    right = midnight(shift(last, 1));
  const logs = all
    .filter((l) => l.start < right && l.end > left)
    .sort((a, b) => a.start - b.start);
  const days = Array.from({ length: 7 }, (_, i) =>
    splitDay(shift(first, i), logs, colorFor),
  );
  const blocks = days.flatMap((d) => d.blocks);
  const bands = bandsFor(blocks, full);
  const compact = days.flatMap((d) =>
    d.blocks
      .filter((b) => (b.end - b.start) * HOUR < 36)
      .map((b) => ({ day: d.day, b })),
  );
  const next = shift(day, 7);
  return (
    <section className="fw-panel">
      <header>
        <h2>
          <CalendarRange />
          专注周历 <small>实际计时</small>
        </h2>
        <div className="fw-controls">
          <button
            title="上一周"
            aria-label="上一周"
            onClick={() => onDay(shift(day, -7))}
          >
            <ChevronLeft />
          </button>
          <b>
            {first.slice(0, 4)}年{shortDate(first)} –{" "}
            {last.slice(0, 4) !== first.slice(0, 4) && last.slice(0, 4) + "年"}
            {shortDate(last)}
          </b>
          <button
            title="下一周"
            aria-label="下一周"
            disabled={last >= today}
            onClick={() => onDay(next > today ? today : next)}
          >
            <ChevronRight />
          </button>
          <button
            disabled={current && day === today}
            onClick={() => onDay(today)}
          >
            回本周
          </button>
          <button
            className="fw-toggle"
            aria-pressed={full}
            onClick={() => setFull(!full)}
          >
            <ChevronsUpDown />
            {full ? "收起空闲时段" : "展开 24 小时"}
          </button>
        </div>
      </header>
      <div className="fw-scroll" key={first}>
        <div className="fw-table">
          <div className="fw-row fw-days">
            <span>时间</span>
            {days.map((d, i) => (
              <button
                key={d.day}
                disabled={d.day > today}
                aria-pressed={d.day === day}
                aria-current={d.day === today ? "date" : undefined}
                title={shortDate(d.day) + " · 查看当日明细"}
                onClick={() => onDay(d.day, true)}
              >
                <span>
                  周{"一二三四五六日"[i]}
                  <b>{Number(d.day.slice(8))}</b>
                </span>
                <small>{d.total ? brief(d.total) : "—"}</small>
              </button>
            ))}
          </div>
          {!blocks.length && (
            <div className="fw-empty">
              <Timer /> 这一周还没有专注记录
            </div>
          )}
          {(blocks.length > 0 || full) &&
            bands.map(({ from, to, visible }) => {
              if (!visible)
                return (
                  <button
                    key={from}
                    className="fw-gap"
                    onClick={() => setFull(true)}
                    title="展开完整时间轴"
                  >
                    <span>
                      {hour(from)}–{hour(to)}
                    </span>
                    已收起 {to - from} 个空闲小时
                    <ChevronsUpDown />
                  </button>
                );
              return (
                <div
                  className="fw-row fw-band"
                  key={from}
                  style={{ height: (to - from) * HOUR }}
                >
                  <div className="fw-scale">
                    {Array.from({ length: to - from + 1 }, (_, i) => (
                      <span key={i} style={{ top: i * HOUR }}>
                        {hour(from + i)}
                      </span>
                    ))}
                  </div>
                  {days.map((d) => (
                    <div
                      key={d.day}
                      className={
                        "fw-column" + (d.day === day ? " fw-selected" : "")
                      }
                      style={{ backgroundSize: "100% " + HOUR + "px" }}
                    >
                      {arrange(d.blocks, from, to).map(
                        ({ b, top, hit, size, offset, lane, count }, i) => {
                          const label =
                            b.title + " · " + b.when + " · " + b.duration;
                          return (
                            <button
                              key={i}
                              className="fw-block"
                              title={label}
                              aria-label={shortDate(d.day) + " " + label}
                              style={{
                                top,
                                height: hit,
                                left: (100 * lane) / count + "%",
                                width: 100 / count + "%",
                                color: b.color,
                              }}
                              onClick={() => onDay(d.day, true)}
                            >
                              <span
                                className={
                                  "fw-paint" + (size < 16 ? " fw-tiny" : "")
                                }
                                style={{
                                  top: Math.min(offset, hit - 2),
                                  height: Math.max(2, size),
                                }}
                              >
                                {size >= 16 && <strong>{b.title}</strong>}
                                {size >= 36 && <span>{b.when}</span>}
                                {size >= 60 && <span>{b.duration}</span>}
                              </span>
                            </button>
                          );
                        },
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
        </div>
      </div>
      {!!compact.length && (
        <details key={first + "-short"} className="fw-short">
          <summary>
            短时记录 · {compact.length} 段<span>查看名称与起止时间</span>
          </summary>
          <div>
            {compact.map(({ day: d, b }, i) => (
              <button key={i} onClick={() => onDay(d, true)}>
                <small>{shortDate(d)}</small>
                <span>{b.when}</span>
                <b style={{ color: b.color }}>{b.title}</b>
                <small>{b.duration}</small>
              </button>
            ))}
          </div>
        </details>
      )}
      {!!blocks.length && (
        <small className="fw-hint">
          点击日期或色块查看当天明细。
          {!full && "仅折叠全周都没有计时的整点时段。"}
        </small>
      )}
    </section>
  );
}
