import { useId, useMemo, useState } from "react";
import {
  CalendarCheck2,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Sparkles,
} from "lucide-react";
import { brief, clock, pad, span, type Item, type Log } from "./model";
import type { Range } from "./review";
import type { Slot } from "./schedule";
import { planReport, type PlanPart } from "./planReport";
import "./planReport.css";

type Props = {
  range: Range;
  schedule: Slot[];
  items: Item[];
  all: Log[];
  now: number;
  busy: boolean;
  onRangeReview: (range: Range) => void;
  onDay: (day: string, scroll?: boolean) => void;
};

const labels = {
  match: "按计划",
  other: "其他任务",
  gap: "未计时",
  extra: "计划外",
};
const filters = { diff: "只看差异", missed: "结束未匹配", all: "全部时段" };
type Filter = keyof typeof filters;
const duration = (ms: number) => (ms > 0 && ms < 1000 ? "不足1秒" : brief(ms));

function stamps(row: PlanPart) {
  const time = (ms: number) =>
    clock(ms) +
    (row.end - row.start < 60000 ? ":" + pad(new Date(ms).getSeconds()) : "");
  const midnight = new Date(row.start).setHours(24, 0, 0, 0);
  return (
    time(row.start) + "–" + (row.end === midnight ? "24:00" : time(row.end))
  );
}

function ratio(match: number, elapsed: number) {
  if (!match) return "0%";
  if (match === elapsed) return "100%";
  const pct = Math.round((match / elapsed) * 100);
  return pct === 100 ? ">99%" : pct === 0 ? "<1%" : pct + "%";
}

function Details({
  rows,
  onDay,
  missed,
}: {
  rows: PlanPart[];
  onDay: Props["onDay"];
  missed: number;
}) {
  const [filter, change] = useState<Filter>(
    rows.some((r) => r.kind !== "match") ? "diff" : "all",
  );
  const [page, jump] = useState(0);
  const shown = useMemo(
    () =>
      rows
        .filter(
          (r) =>
            filter === "all" ||
            (filter === "missed" ? r.missed : r.kind !== "match"),
        )
        .reverse(),
    [filter, rows],
  );
  const count = Math.ceil(shown.length / 8);
  const current = Math.max(0, Math.min(count - 1, page));
  return (
    <div className="pr-details">
      <div className="pr-filters" role="group" aria-label="计划明细筛选">
        {(Object.keys(filters) as Filter[]).map((key) => (
          <button
            key={key}
            aria-pressed={filter === key}
            onClick={() => {
              change(key);
              jump(0);
            }}
          >
            {filters[key]}
            {key === "missed" ? " · " + missed + " 项" : ""}
          </button>
        ))}
        <small>点选时段查看当日明细</small>
      </div>
      <div className="pr-list">
        {shown.slice(current * 8, current * 8 + 8).map((row) => {
          const actual =
            row.actual && row.title !== row.actual
              ? " · 实际 " + row.actual
              : "";
          return (
            <button
              className="pr-row"
              data-kind={row.kind}
              key={row.start}
              onClick={() => onDay(row.day, true)}
              title={
                row.day +
                " " +
                stamps(row) +
                " · " +
                row.title +
                actual +
                " · " +
                span(row.end - row.start)
              }
            >
              <span>{row.day.slice(5)}</span>
              <span>{stamps(row)}</span>
              <span className="pr-kind">
                <i />
                {labels[row.kind]}
              </span>
              <span className="pr-task">
                {row.title}
                {actual && <small>{actual}</small>}
              </span>
              <b>{duration(row.end - row.start)}</b>
              <ChevronRight />
            </button>
          );
        })}
        {!shown.length && (
          <p>
            {filter === "missed"
              ? "没有已结束且完全未匹配的安排。"
              : "已过的计划时段都已匹配。"}
          </p>
        )}
      </div>
      <div className="pr-caption">
        <small>
          {filter === "missed"
            ? "只列整项安排已结束且全程没有匹配的时段。跨午夜安排按日拆分，仍算一项。"
            : "在安排内为该任务或子任务计时才算匹配。重叠计时只计一次，优先计入匹配。"}
        </small>
        {count > 1 && (
          <div className="pr-pages">
            <button
              aria-label="上一页计划时段"
              disabled={current === 0}
              onClick={() => jump(current - 1)}
            >
              <ChevronLeft />
            </button>
            <span>
              {current + 1} / {count}
            </span>
            <button
              aria-label="下一页计划时段"
              disabled={current === count - 1}
              onClick={() => jump(current + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function PlanReportCard({
  range,
  schedule,
  items,
  all,
  now,
  busy,
  onRangeReview,
  onDay,
}: Props) {
  const [expanded, toggle] = useState(false);
  const detailsId = useId();
  const report = useMemo(
    () => planReport(schedule, items, all, range, now),
    [schedule, items, all, range.from, range.to, now],
  );
  const {
    plannedMs,
    elapsedMs,
    matchedMs,
    otherMs,
    gapMs,
    extraMs,
    missedCount,
    slotCount,
    rows,
  } = report;
  const slices = [
    ["match", matchedMs],
    ["other", otherMs],
    ["gap", gapMs],
  ] as const;
  const label = elapsedMs ? ratio(matchedMs, elapsedMs) : "";
  return (
    <section className="pr-report" aria-label="计划执行">
      <header>
        <h2>
          <CalendarCheck2 />
          计划执行
        </h2>
        {slotCount > 0 && (
          <small>
            {slotCount} 项安排 · 共 {duration(plannedMs)}
            {plannedMs !== elapsedMs ? " · 已过 " + duration(elapsedMs) : ""}
          </small>
        )}
        <div className="pr-actions">
          <button
            className="pr-review"
            onClick={() => onRangeReview(range)}
            title="根据所选区间生成可编辑的复盘提问"
            disabled={busy}
          >
            <Sparkles />
            复盘此区间
          </button>
          {rows.length > 0 && (
            <button
              className="pr-toggle"
              aria-expanded={expanded}
              aria-controls={detailsId}
              onClick={() => toggle(!expanded)}
            >
              {expanded ? "收起明细" : "查看明细"}
              <ChevronDown />
            </button>
          )}
        </div>
      </header>
      <div className="pr-grid">
        {elapsedMs > 0 ? (
          <>
            <div className="pr-grade" title="匹配时长 ÷ 已经过去的计划时长">
              <b>{label}</b>
              <small>时间匹配率</small>
            </div>
            <div className="pr-chart">
              <div className="pr-track" aria-hidden="true">
                {slices
                  .filter(([, ms]) => ms)
                  .map(([kind, ms]) => (
                    <i
                      key={kind}
                      data-kind={kind}
                      style={{ flexGrow: (ms / elapsedMs) * 100 }}
                    />
                  ))}
              </div>
              <div className="pr-key">
                {slices.map(([kind, ms]) => (
                  <span
                    key={kind}
                    data-kind={kind}
                    title={labels[kind] + " · " + span(ms)}
                  >
                    <i />
                    {labels[kind]}
                    <b>{duration(ms)}</b>
                  </span>
                ))}
              </div>
            </div>
          </>
        ) : (
          <p>
            {slotCount
              ? "所选安排还没开始，开始后会在这里计算时间匹配率。"
              : "这个区间没有安排。把任务拖进「时间安排」，就能在这里对照实际专注。"}
          </p>
        )}
        {(elapsedMs > 0 || extraMs > 0) && (
          <div className="pr-aside">
            <div title={"计划外专注 · " + span(extraMs)}>
              <span>计划外专注</span>
              <b>{duration(extraMs)}</b>
            </div>
            {elapsedMs > 0 && (
              <div title="整项安排已结束，没有为对应任务或其子任务计时">
                <span>结束未匹配</span>
                <b>{missedCount} 项</b>
              </div>
            )}
          </div>
        )}
      </div>
      <div id={detailsId}>
        {expanded && rows.length > 0 && (
          <Details rows={rows} onDay={onDay} missed={missedCount} />
        )}
      </div>
    </section>
  );
}
