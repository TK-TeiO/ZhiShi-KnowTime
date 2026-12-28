import type { Log, Entry } from "./model";

export type Range = { from: string; to: string };
export type Period = "today" | "week" | "month" | "custom";
const daySize = 86400000;
const stamp = (s: string) => Date.parse(s + "T00:00:00Z");
const calendarDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export function periodRange(
  period: Exclude<Period, "custom">,
  today: string,
): Range {
  let from = today;
  if (period === "week")
    from = calendarDay(
      stamp(today) - ((new Date(stamp(today)).getUTCDay() + 6) % 7) * daySize,
    );
  if (period === "month") from = today.slice(0, 8) + "01";
  return { from, to: today };
}
// 日期只在日历上移动，计时片段仍按本地午夜切分。
export function reviewWeek(day: string, today: string, range?: Range) {
  const { from, to } = range ?? { from: "0001-01-01", to: today };
  const clamp = (d: string) => (d < from ? from : d > to ? to : d);
  const anchor = clamp(day);
  const monday = stamp(periodRange("week", anchor).from);
  const dates = Array.from({ length: 7 }, (_, i) =>
    calendarDay(monday + i * daySize),
  );
  return {
    dates,
    from,
    to,
    previous:
      dates[0] > from ? clamp(calendarDay(stamp(anchor) - 7 * daySize)) : null,
    next: dates[6] < to ? clamp(calendarDay(stamp(anchor) + 7 * daySize)) : null,
  };
}

export function rangeIssue({ from, to }: Range, today: string) {
  const valid = (s: string) =>
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    !s.startsWith("0000") &&
    Number.isFinite(stamp(s)) &&
    calendarDay(stamp(s)) === s;
  if (!valid(from) || !valid(to)) return "请填写完整的开始和结束日期。";
  if (from > to) return "开始日期不能晚于结束日期。";
  if (to > today) return "结束日期不能晚于今天。";
  return "";
}
const localDay = (date: Date) =>
  [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

// Most logs already split at midnight. Preserve them (and their IDs) in the common case.
export function calendarLogs(logs: Log[]): Log[] {
  const normalized: Log[] = [];
  for (const log of logs) {
    let start = log.start;
    while (start < log.end) {
      const midnight = new Date(start);
      midnight.setHours(24, 0, 0, 0);
      const end = Math.min(+midnight, log.end);
      normalized.push(
        start === log.start && end === log.end
          ? log
          : { ...log, id: log.id + "-" + start, start, end },
      );
      start = end;
    }
  }
  return normalized;
}
export function taskKey(l: Log) {
  return l.task === "base" ? "base:" + l.title : l.task;
}
type Bucket = Range & { ms: number; hour?: number };
export function summarize(logs: Log[], notes: Entry[], range: Range) {
  const first = stamp(range.from);
  const count = 1 + (stamp(range.to) - first) / daySize;
  const step =
    count <= 31
      ? 1
      : count <= 217
        ? 7
        : count <= 930
          ? 30
          : Math.ceil(count / 31);
  const bins: Bucket[] =
    count === 1
      ? Array.from({ length: 24 }, (_, hour) => ({ ...range, hour, ms: 0 }))
      : Array.from({ length: Math.ceil(count / step) }, (_, i) => ({
          from: calendarDay(first + i * step * daySize),
          to: calendarDay(
            first + Math.min(count - 1, (i + 1) * step - 1) * daySize,
          ),
          ms: 0,
        }));
  let total = 0,
    longest = 0,
    parts = 0;
  const days = new Set<string>();
  const tasks = new Map<string, { log: Log; ms: number }>();
  for (const log of logs) {
    const time = new Date(log.start),
      key = localDay(time);
    if (key < range.from || key > range.to || log.end <= log.start) continue;
    const ms = log.end - log.start;
    total += ms;
    longest = Math.max(longest, ms);
    parts++;
    days.add(key);
    const k = taskKey(log);
    const group = tasks.get(k);
    if (group) group.ms += ms;
    else tasks.set(k, { log, ms });
    if (count === 1) {
      // Walk actual elapsed time, including repeated hours on DST changes.
      let t = log.start;
      while (t < log.end) {
        const cursor = new Date(t);
        const end = Math.min(
          log.end,
          t +
            3600000 -
            cursor.getMinutes() * 60000 -
            cursor.getSeconds() * 1000 -
            cursor.getMilliseconds(),
        );
        bins[cursor.getHours()].ms += end - t;
        t = end;
      }
    } else bins[Math.floor((stamp(key) - first) / daySize / step)].ms += ms;
  }
  return {
    count,
    total,
    mean: total / count,
    active: days.size,
    parts,
    longest,
    notes: notes.filter((n) => n.day >= range.from && n.day <= range.to).length,
    bins,
    step,
    tasks: [...tasks.values()].sort((a, b) => b.ms - a.ms),
  };
}
