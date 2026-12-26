import type { Slot } from "./schedule";

export const START = 4 * 60;
export const FINISH = START + 1440;
export const STEPS = [5, 15, 30, 60] as const;
export type Step = (typeof STEPS)[number];
export const HOUR_HEIGHT: Record<Step, number> = {
  5: 192,
  15: 80,
  30: 64,
  60: 40,
};
export type Action = "new" | "draw" | "move" | "start" | "end";
export type Gesture = {
  kind: Action;
  task: string;
  originDay: string;
  origin: number;
  slot?: Slot;
};

const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));
// 日历上的分钟只表示钟面位置。实际计时仍由 slotTime 使用本地时区处理。
const dayNumber = (day: string) => Date.parse(day + "T00:00:00Z") / 86400000;
const shiftDay = (day: string, days: number) =>
  new Date((dayNumber(day) + days) * 86400000).toISOString().slice(0, 10);
export function axisDay(day: string, minute: number) {
  return minute < START ? shiftDay(day, -1) : day;
}
export function onAxis(s: Slot, column: string) {
  const offset = (dayNumber(s.day) - dayNumber(column)) * 1440;
  return { start: s.start + offset, end: s.end + offset };
}
export function visiblePart(slot: Slot, column: string) {
  const raw = onAxis(slot, column);
  const start = Math.max(START, raw.start),
    end = Math.min(FINISH, raw.end);
  return end > start
    ? { start, end, head: raw.start === start, tail: raw.end === end }
    : null;
}
function normalize(
  slot: Slot,
  column: string,
  start: number,
  end: number,
): Slot {
  const offset = start >= 1440 ? 1440 : 0;
  return {
    ...slot,
    day: offset ? shiftDay(column, 1) : column,
    start: start - offset,
    end: end - offset,
  };
}
export function newSlot(
  column: string,
  minute: number,
  task: string,
  step: Step,
  slots: Slot[],
): Slot {
  const start = clamp(Math.floor(minute / step) * step, START, FINISH - step);
  // 默认排半小时，整小时视图至少占一格。
  let end = Math.min(FINISH, start + Math.max(30, step));
  for (const existing of slots) {
    const edge = onAxis(existing, column).start;
    if (edge > start && edge < end)
      end = Math.max(start + step, Math.floor(edge / step) * step);
  }
  return normalize(
    { id: "", task, day: column, start, end },
    column,
    start,
    end,
  );
}
export function place(
  g: Gesture,
  column: string,
  minute: number,
  step: Step,
  slots: Slot[],
): Slot {
  const snap = (m: number) => Math.round(m / step) * step;
  if (g.kind === "new") return newSlot(column, minute, g.task, step, slots);
  if (g.kind === "draw") {
    const a = clamp(Math.floor(g.origin / step) * step, START, FINISH - step),
      b = clamp(snap(minute), START, FINISH);
    const start = Math.min(a, b),
      end = Math.max(a, b, start + step);
    return normalize(
      { id: "", task: g.task, day: g.originDay, start, end },
      g.originDay,
      start,
      end,
    );
  }
  const s = g.slot!;
  const { start, end } = onAxis(s, g.originDay);
  const delta = minute - g.origin;
  if (g.kind === "move") {
    // 横拖只平移自然日。被抓住的可能是跨 04:00 安排的任一片段。
    if (Math.abs(delta) < step / 2) {
      const days = dayNumber(column) - dayNumber(g.originDay);
      return days ? { ...s, day: shiftDay(s.day, days) } : s;
    }
    const duration = end - start;
    const at = clamp(snap(start + delta), START, FINISH - duration);
    return normalize(s, column, at, at + duration);
  }
  // 只移动被抓住的边缘，另一端可能在相邻列，或是手填的非整格时间。
  if (g.kind === "start") {
    const at = clamp(
      snap(start + delta),
      Math.max(START, end - 1440),
      Math.min(FINISH - step, end - step),
    );
    return normalize(s, g.originDay, at, end);
  }
  const at = clamp(
    snap(end + delta),
    Math.max(START + step, start + step),
    Math.min(FINISH, start + 1440),
  );
  return { ...s, end: s.end + at - end };
}
