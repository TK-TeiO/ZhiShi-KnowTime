import type { Item, Log } from "./model";

import { instances } from "./weekly.ts";
export type Slot = {
  weekly?: boolean;
  until?: string;
  skips?: string[];
  parentId?: string;
  origin?: string;
  id: string;
  task: string;
  day: string;
  start: number;
  end: number;
};

// 用本地日历计算边界，1440 指次日零点，跨夏令时也按当地钟表安排。
export function slotTime(day: string, minute: number) {
  const time = new Date(day + "T00:00:00");
  return time.setHours(0, minute, 0, 0);
}

// 这里只比较公历的日期和钟点，不把夏令时日误算为 23 或 25 个排程小时。
const dayMinute = (day: string) => Date.parse(day + "T00:00:00Z") / 60000;

export function conflict(x: Slot, slots: Slot[]): boolean {
  const origin = dayMinute(x.day);
  return slots.some((s) => {
    if (s.id === x.id) return false;
    const offset = dayMinute(s.day) - origin;
    return x.start < offset + s.end && offset + s.start < x.end;
  });
}

// day 表示实际自然日。跨午夜的 end 可以超过 1440，原安排及其标识保持不变。
export function calendarSlice(slot: Slot, day: string): Slot | null {
  if (slot.day > day || (slot.day < day && slot.end <= 1440)) return null;
  const offset = slot.day === day ? 0 : dayMinute(day) - dayMinute(slot.day);
  const start = Math.max(0, slot.start - offset);
  const end = Math.min(1440, slot.end - offset);
  return start < end ? { ...slot, day, start, end } : null;
}

export function agendaForDay(slots: Slot[], day: string) {
  const prev=new Date((dayMinute(day)-1440)*60000).toISOString().slice(0,10);
  return instances(slots,prev,day)
    .flatMap((source) => {
      const slice = calendarSlice(source, day);
      return slice ? [{ source, slice }] : [];
    })
    .sort((a, b) => a.slice.start - b.slice.start);
}

// 旧记录可能未按午夜拆分。只在读取时裁剪，保留实际记录的 id。
export function logsForDay(logs: Log[], day: string): Log[] {
  const left = slotTime(day, 0);
  const right = slotTime(day, 1440);
  const result: Log[] = [];
  for (const log of logs) {
    if (log.end <= left || log.start >= right || log.end <= log.start) continue;
    result.push(
      log.start >= left && log.end <= right
        ? log
        : {
            ...log,
            start: Math.max(left, log.start),
            end: Math.min(right, log.end),
          },
    );
  }
  return result;
}

function family(root: string, items: Item[]) {
  const children = new Map<string, string[]>();
  for (const item of items) {
    const list = children.get(item.parent);
    if (list) list.push(item.id);
    else children.set(item.parent, [item.id]);
  }
  // Set 迭代包含新加入的后代，重复节点不会被反复访问。
  const tasks = new Set([root]);
  for (const task of tasks) {
    for (const child of children.get(task) ?? []) tasks.add(child);
  }
  return tasks;
}
function coveredMs(
  start: number,
  end: number,
  segments: { start: number; end: number }[],
) {
  // 父任务和子任务的记录可能重叠，每一毫秒只计算一次。
  let cursor = start;
  let total = 0;
  for (const log of segments) {
    const right = Math.min(end, log.end);
    total += Math.max(0, right - Math.max(cursor, log.start));
    cursor = Math.max(cursor, right);
  }
  return total;
}

export function scheduledMs(slot: Slot, items: Item[], logs: Log[]): number {
  const start = slotTime(slot.day, slot.start);
  const end = slotTime(slot.day, slot.end);
  const tasks = family(slot.task, items);
  const segments = logs
    .filter((log) => log.end > start && log.start < end && tasks.has(log.task))
    .sort((a, b) => a.start - b.start);
  return coveredMs(start, end, segments);
}

type ActualPart = {
  log: Log;
  start: number;
  end: number;
  slot?: Slot;
  kind: "match" | "other" | "extra";
};

// 一条计时可以同时跨过多个计划边界。只拆分用于对照的显示区间，不改变计时原件。
export function compareWeek(
  slots: Slot[],
  items: Item[],
  logs: Log[],
  left: number,
  right: number,
) {
  const windows = slots
    .map((slot) => ({
      slot,
      start: Math.max(left, slotTime(slot.day, slot.start)),
      end: Math.min(right, slotTime(slot.day, slot.end)),
      tasks: family(slot.task, items),
    }))
    .filter((w) => w.start < w.end)
    .sort((a, b) => a.start - b.start);
  const parts: ActualPart[] = [];
  const hits = new Map<string, ActualPart[]>();
  for (const log of logs) {
    let at = Math.max(left, log.start);
    const until = Math.min(right, log.end);
    if (at >= until) continue;
    for (const w of windows) {
      if (w.end <= at) continue;
      if (w.start >= until) break;
      if (w.start > at)
        parts.push({ log, start: at, end: w.start, kind: "extra" });
      const part: ActualPart = {
        log,
        slot: w.slot,
        start: Math.max(at, w.start),
        end: Math.min(until, w.end),
        kind: w.tasks.has(log.task) ? "match" : "other",
      };
      parts.push(part);
      if (part.kind === "match") {
        const group = hits.get(w.slot.id) ?? [];
        group.push(part);
        hits.set(w.slot.id, group);
      }
      at = part.end;
      if (at >= until) break;
    }
    if (at < until) parts.push({ log, start: at, end: until, kind: "extra" });
  }
  const matched = new Map<string, number>();
  let total = 0;
  for (const { slot, start, end } of windows) {
    const group = hits.get(slot.id) ?? [];
    const ms = coveredMs(
      start,
      end,
      group.sort((a, b) => a.start - b.start),
    );
    matched.set(slot.id, ms);
    total += ms;
  }
  return { parts, matched, total };
}
