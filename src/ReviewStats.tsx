import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  memo,
  type ReactNode,
} from "react";
import type { Slot } from "./schedule";
import { PlanReportCard } from "./PlanReportCard";
import {
  ChartColumn,
  ChartPie,
  Clock3,
  CalendarCheck,
  NotebookPen,
  Timer,
  Layers,
  Gauge,
  UserRound,
  Trophy,
} from "lucide-react";
import {
  pad,
  reviewDuration as format,
  type Entry,
  type Item,
  type Log,
} from "./model";
import { FocusWeek } from "./FocusWeek";
import { PersonalReview } from "./PersonalReview";
import type { ActivitySpan } from "./activityTime";
import {
  calendarLogs,
  periodRange,
  rangeIssue,
  summarize,
  taskKey,
  type Period,
  type Range,
} from "./review";
import "./review.css";

const periods: [Period, string][] = [
  ["today", "本日"],
  ["week", "本周"],
  ["month", "本月"],
  ["custom", "自定义"],
];
const palette = [
  "var(--green)",
  "#5077ba",
  "#b96b32",
  "#8161b8",
  "#238597",
  "#bc506c",
  "#697f3b",
  "#8c6449",
];
const pct = (ms: number, total: number) =>
  ms === 0
    ? "0%"
    : ms / total < 0.005
      ? "<1%"
      : Math.round((ms / total) * 100) + "%";
const short = (s: string) => Number(s.slice(5, 7)) + "/" + Number(s.slice(8));
const display = (range: Range) =>
  range.from === range.to ? range.from : range.from + " 至 " + range.to;
type Stats = ReturnType<typeof summarize>;

function Trend({
  stats,
  day,
  select,
}: {
  stats: Stats;
  day: string;
  select: (r: Range) => void;
}) {
  const [hover, preview] = useState(-1);
  const { bins, count, step } = stats;
  const hours = count === 1;
  const max = Math.max(...bins.map((b) => b.ms));
  const current = bins[hover];
  const peak = bins.find((b) => b.ms === max);
  const label = (b: Stats["bins"][number]) =>
    b.hour !== undefined
      ? pad(b.hour) + ":00–" + pad(b.hour + 1) + ":00"
      : display(b);
  const gap = Math.ceil(bins.length / 8);
  const scale = max > 3600000 ? 3600000 : max > 60000 ? 60000 : 1000;
  const top = Math.max(2, Math.ceil(max / (2 * scale)) * 2);
  const units = scale === 3600000 ? "小时" : scale === 60000 ? "分" : "秒";
  const exact = (b: Stats["bins"][number]) => label(b) + " · " + format(b.ms);
  return (
    <section className="rv-trend">
      <header>
        <h2>
          <ChartColumn />
          专注趋势
        </h2>
        <small>
          {hours ? "按小时" : step === 1 ? "按天" : "每 " + step + " 天一组"}
        </small>
      </header>
      <div className="rv-readout" aria-live="polite">
        {current
          ? exact(current)
          : peak && max
            ? "峰值　" + exact(peak)
            : "所选日期还没有计时记录"}
      </div>
      <div className="rv-plot" onMouseLeave={() => preview(-1)}>
        {[top, top / 2, 0].map((v) => (
          <div
            className="rv-rule"
            key={v}
            style={{ bottom: (v / top) * 100 + "%" }}
          >
            <small>
              {v}
              {v === top ? units : ""}
            </small>
          </div>
        ))}
        {bins.map((b, i) => {
          const selected = !hours && day >= b.from && day <= b.to;
          return (
            <button
              key={i}
              className="rv-bar"
              data-active={selected}
              title={exact(b)}
              aria-label={exact(b)}
              onMouseEnter={() => preview(i)}
              onFocus={() => preview(i)}
              onBlur={() => preview(-1)}
              onClick={() => select({ from: b.from, to: b.to })}
            >
              <span
                style={{
                  height: (b.ms / (top * scale)) * 100 + "%",
                  minHeight: b.ms ? 3 : 0,
                }}
              />
              {i % gap === 0 && (
                <small>
                  {b.hour !== undefined ? pad(b.hour) + "时" : short(b.from)}
                </small>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Breakdown({
  stats,
  items,
  colorFor,
}: {
  stats: Stats;
  items: Item[];
  colorFor: (l: Log) => string;
}) {
  const [active, highlight] = useState(-1);
  const names = new Map(items.map((i) => [i.id, i]));
  const title = (l: Log) =>
    l.task === "base" ? l.title : names.get(l.task)?.name || l.title;
  function path(l: Log) {
    const trail = [];
    let task = names.get(l.task);
    while (task) {
      trail.unshift(task.name);
      task = names.get(task.parent);
    }
    return trail.length ? trail.join(" / ") : l.title;
  }
  let angle = 0;
  const pieces = stats.tasks.map(({ log, ms }, i) => {
    const first = angle;
    angle += (ms / stats.total) * 360;
    const color = active === -1 || i === active ? colorFor(log) : "var(--edge)";
    return color + " " + first + "deg " + angle + "deg";
  });
  const focus = stats.tasks[active];
  return (
    <section className="rv-breakdown">
      <header>
        <h2>
          <ChartPie />
          任务分布
        </h2>
        <small>{stats.tasks.length} 项任务</small>
      </header>
      <div className="rv-data" onMouseLeave={() => highlight(-1)}>
        <div
          className="rv-ring"
          style={{
            background: pieces.length
              ? "conic-gradient(" + pieces.join(",") + ")"
              : "var(--edge)",
          }}
        >
          <div>
            <b>{focus ? pct(focus.ms, stats.total) : stats.tasks.length}</b>
            <small>{focus ? title(focus.log) : "专注任务"}</small>
          </div>
        </div>
        <div className="rv-key">
          {!stats.tasks.length && (
            <small>开始计时后，这里会展示各项任务的用时和占比。</small>
          )}
          {stats.tasks.map(({ log, ms }, i) => (
            <div
              tabIndex={0}
              className="rv-line"
              key={taskKey(log)}
              title={path(log) + " · " + format(ms, true)}
              onMouseEnter={() => highlight(i)}
              onFocus={() => highlight(i)}
              onBlur={() => highlight(-1)}
            >
              <i style={{ backgroundColor: colorFor(log) }} />
              <span>{title(log)}</span>
              <b>{format(ms)}</b>
              <small>{pct(ms, stats.total)}</small>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

type Props = {
  activity?: ActivitySpan[];
  bookId: string;
  today: string;
  day: string;
  schedule: Slot[];
  now: number;
  busy: boolean;
  onRangeReview: (range: Range) => void;
  all: Log[];
  notes: Entry[];
  items: Item[];
  onDay: (day: string, scroll?: boolean) => void;
};
function ReviewStatsContent({
  ranking,
  switchView,
  activity,
  bookId,
  today,
  day,
  all,
  notes,
  items,
  onDay,
  schedule,
  now,
  busy,
  onRangeReview,
}: Props & {ranking:boolean;switchView:(ranking:boolean)=>void}) {
  const [mode, change] = useState<Period>("week");
  const [custom, setCustom] = useState<Range>(() => periodRange("week", today));
  const range = mode === "custom" ? custom : periodRange(mode, today);
  const problem = rangeIssue(range, today);
  const logs = ranking ? [] : calendarLogs(all);
  const stats = problem || ranking ? null : summarize(logs, notes, range);
  const colors = new Map<string, string>();
  for (const log of logs) {
    const key = taskKey(log);
    if (!colors.has(key))
      colors.set(key, palette[colors.size % palette.length]);
  }
  const colorFor = (log: Log) => colors.get(taskKey(log)) ?? "var(--green)";
  function choose(next: Period, dates = custom) {
    change(next);
    setCustom(dates);
    const selected = next === "custom" ? dates : periodRange(next, today);
    if (!rangeIssue(selected, today)) onDay(selected.to);
  }
  function drill(r: Range) {
    if (r.from === r.to) onDay(r.to, true);
    else choose("custom", r);
  }
  return (
    <>
      <section className="rv-overview">
        <header>
          <div className="rv-filters rv-switch" role="group" aria-label="回顾视图">
            <button aria-pressed={!ranking} onClick={()=>switchView(false)}><UserRound/>个人</button>
            <button aria-pressed={ranking} onClick={()=>switchView(true)}><Trophy/>排行榜</button>
          </div>
          <div className="rv-filters" role="group" aria-label="统计范围">
            {periods.map(([id, text]) => (
              <button
                key={id}
                aria-pressed={mode === id}
                onClick={() => choose(id)}
              >
                {text}
              </button>
            ))}
          </div>
        </header>
        <div className="rv-caption">
          {mode === "custom" ? (
            <div className="rv-dates">
              <input
                type="date"
                aria-label="开始日期"
                min="0001-01-01"
                max={today}
                value={custom.from}
                onChange={(e) =>
                  choose("custom", { ...custom, from: e.target.value })
                }
              />
              <span>至</span>
              <input
                type="date"
                aria-label="结束日期"
                min="0001-01-01"
                max={today}
                value={custom.to}
                onChange={(e) =>
                  choose("custom", { ...custom, to: e.target.value })
                }
              />
            </div>
          ) : (
            <strong>{display(range)}</strong>
          )}
          {problem ? (
            <span role="alert" className="danger">
              {problem}
            </span>
          ) : (
            ranking ? <span>仅比较同一份计划书、同一日期范围的成绩</span> :
            <span>共 {stats!.count} 天 · 日均含未学习的日期</span>
          )}
        </div>
        {!problem && <PersonalReview ranking={ranking} activity={activity} logs={all} items={items} bookId={bookId} range={range} days={stats?.count??1}/>}
      </section>
      {stats && (
        <section className="rv-overview">
          <header><h2><Timer/>专注概览</h2><small>全部计划书 · 仅统计专注计时</small></header>
          <div className="rv-kpis">
            {[
              {
                name: "累计时长",
                value: format(stats.total),
                tip: format(stats.total, true),
                Icon: Clock3,
              },
              {
                name: "日均时长",
                value: format(stats.mean),
                tip: format(stats.mean, true),
                Icon: Gauge,
              },
              {
                name: "专注天数",
                value: stats.active + " 天",
                tip: "有实际计时的日期",
                Icon: CalendarCheck,
              },
              {
                name: "计时时段",
                value: stats.parts + " 段",
                tip: "暂停后继续、跨午夜分段计数",
                Icon: Layers,
              },
              {
                name: "最长时段",
                value: format(stats.longest),
                tip: format(stats.longest, true),
                Icon: Timer,
              },
              {
                name: "总结与笔记",
                value: stats.notes + " 篇",
                tip: "所选日期内的全部手记",
                Icon: NotebookPen,
              },
            ].map(({ name, value, tip, Icon }) => (
              <div key={name} title={tip}>
                <small>
                  <Icon />
                  {name}
                </small>
                <b>{value}</b>
              </div>
            ))}
          </div>
        </section>
      )}
      {stats && (
        <div className="rv-pair">
          <Trend stats={stats} day={day} select={drill} key={display(range)} />
          <Breakdown
            stats={stats}
            items={items}
            colorFor={colorFor}
            key={"tasks" + display(range)}
          />
        </div>
      )}
      {stats && (
        <PlanReportCard
          key={"plan" + display(range)}
          range={range}
          schedule={schedule}
          items={items}
          all={all}
          now={now}
          busy={busy}
          onRangeReview={onRangeReview}
          onDay={onDay}
        />
      )}
      {stats && (
        <FocusWeek
          today={today}
          day={day}
          range={mode === "week" ? undefined : range}
          all={logs}
          onDay={onDay}
          colorFor={colorFor}
        />
      )}
    </>
  );
}

const StatsPanel = memo(ReviewStatsContent);
const emptySchedule: Slot[] = [];
export function ReviewStats({ schedule, now, onRangeReview, children, ...rest }: Props & {children:ReactNode}) {
  const [ranking,switchView]=useState(false);
  const slots = schedule.length ? schedule : emptySchedule;
  // 没有新计时时按分钟推进，避免主窗口每次刷新都重建统计和周历。
  const minute = Math.floor(now / 60000);
  const stamp = useMemo(() => now, [minute, rest.all, slots]);
  const review = useRef(onRangeReview);
  useLayoutEffect(() => {
    review.current = onRangeReview;
  }, [onRangeReview]);
  const start = useCallback((range: Range) => review.current(range), []);
  return (
    <>
      <StatsPanel {...rest} schedule={slots} now={stamp} onRangeReview={start} ranking={ranking} switchView={switchView}/>
      <div className="rv-personal-extra" hidden={ranking}>{children}</div>
    </>
  );
}
