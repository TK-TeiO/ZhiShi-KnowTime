import type { Item, Log } from "./model";
import { instances } from "./weekly.ts";
import type { Slot } from "./schedule";
import type { Range } from "./review";

export type PlanPart = {
  day: string;
  start: number;
  end: number;
  kind: "match" | "other" | "gap" | "extra";
  title: string;
  task: string;
  actual?: string;
  slotId?: string;
  missed: boolean;
};

type Window = { slot: Slot; start: number; end: number; matched: boolean };
type Boundary = { time: number; opening: boolean; window?: Window; log?: Log };

function instant(day: string, minutes: number) {
  return new Date(day + "T00:00:00").setHours(0, minutes, 0, 0);
}
function dayAt(time: number) {
  const d = new Date(time);
  return [
    String(d.getFullYear()).padStart(4, "0"),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

// 使用自然日、左闭右开区间。排序后只访问有安排或计时的边界，无需逐分钟或逐日扫描空白年份。
export function planReport(
  schedule: Slot[],
  items: Item[],
  logs: Log[],
  range: Range,
  now: number,
) {
  const left = instant(range.from, 0),
    right = instant(range.to, 1440);
  const names = new Map(items.map((i) => [i.id, i]));
  const events: Boundary[] = [];
  const windows: Window[] = [];
  let first = left,
    last = right;
  for (const slot of instances(schedule,dayAt(left-1),range.to)) {
    const start = instant(slot.day, slot.start),
      end = instant(slot.day, slot.end);
    if (!(end > left && start < right && start < end)) continue;
    const window = { slot, start, end, matched: false };
    windows.push(window);
    events.push(
      { time: start, opening: true, window },
      { time: end, opening: false, window },
    );
    // 超出筛选边界的那一段只用于判断整项是否有匹配，不计入本区间的时长。
    first = Math.min(first, start);
    last = Math.max(last, end);
  }
  last = Math.min(last, now);
  for (const log of logs) {
    const start = Math.max(first, log.start),
      end = Math.min(last, log.end);
    if (start < end)
      events.push(
        { time: start, opening: true, log },
        { time: end, opening: false, log },
      );
  }
  events.sort(
    (a, b) => a.time - b.time || Number(a.opening) - Number(b.opening),
  );

  // 旧库偶有重叠记录，匹配优先。同一毫秒至多属于一个分类。
  const slots = new Set<Window>(),
    running = new Set<Log>();
  const ancestors = new Map<string, Set<string>>();
  function matches(task: string, expected: string) {
    if (task === expected) return true;
    let seen = ancestors.get(task);
    if (!seen) {
      seen = new Set<string>();
      let id: string | undefined = task;
      while (id && !seen.has(id)) {
        seen.add(id);
        id = names.get(id)?.parent;
      }
      ancestors.set(task, seen);
    }
    return seen.has(expected);
  }
  const rows: PlanPart[] = [];
  const totals = { match: 0, other: 0, gap: 0, extra: 0 };
  let plannedMs = 0;
  for (let i = 0; i < events.length - 1; i++) {
    const { time, opening, window, log } = events[i];
    if (window) opening ? slots.add(window) : slots.delete(window);
    if (log) opening ? running.add(log) : running.delete(log);
    const next = events[i + 1].time;
    if (time === next || (!slots.size && !running.size)) continue;
    const plan = slots.values().next().value;
    const chosen = plan?.slot;
    const from = Math.max(left, time),
      to = Math.min(right, next);
    if (plan && from < to) plannedMs += to - from;
    if (time >= now) continue;
    let actual = running.values().next().value;
    let kind: PlanPart["kind"] = !plan ? "extra" : actual ? "other" : "gap";
    if (plan) {
      for (const l of running) {
        if (matches(l.task, plan.slot.task)) {
          actual = l;
          kind = "match";
          plan.matched = true;
          break;
        }
      }
    }
    const until = Math.min(to, now);
    if (!(from < until)) continue;
    const task = chosen?.task ?? actual!.task;
    const title = chosen ? names.get(task)?.name || "历史任务" : actual!.title;
    totals[kind] += until - from;
    let at = from;
    while (at < until) {
      const day = dayAt(at);
      const end = Math.min(until, instant(day, 1440));
      const previous = rows.at(-1);
      if (
        previous &&
        previous.day === day &&
        previous.end === at &&
        previous.slotId === chosen?.id &&
        previous.kind === kind &&
        previous.task === task &&
        previous.actual === actual?.title
      ) {
        previous.end = end;
      } else
        rows.push({
          day,
          start: at,
          end,
          kind,
          task,
          title,
          slotId: chosen?.id,
          actual: actual?.title,
          missed: false,
        });
      at = end;
    }
  }
  const missed = new Set(
    windows.filter((w) => w.end <= now && !w.matched).map((w) => w.slot.id),
  );
  for (const row of rows)
    row.missed = row.slotId !== undefined && missed.has(row.slotId);
  return {
    plannedMs,
    elapsedMs: totals.match + totals.other + totals.gap,
    matchedMs: totals.match,
    otherMs: totals.other,
    gapMs: totals.gap,
    extraMs: totals.extra,
    missedCount: missed.size,
    slotCount: windows.length,
    rows,
  };
}
