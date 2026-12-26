import type { Item, Log } from "./model";

export type Slot = {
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

export function scheduledMs(slot: Slot, items: Item[], logs: Log[]): number {
  const start = slotTime(slot.day, slot.start);
  const end = slotTime(slot.day, slot.end);
  const children = new Map<string, string[]>();
  for (const item of items) {
    const list = children.get(item.parent);
    if (list) list.push(item.id);
    else children.set(item.parent, [item.id]);
  }
  // Set 迭代包含新加入的后代，重复节点不会被反复访问。
  const tasks = new Set([slot.task]);
  for (const task of tasks) {
    for (const child of children.get(task) ?? []) tasks.add(child);
  }
  const segments = logs
    .filter((log) => log.end > start && log.start < end && tasks.has(log.task))
    .sort((a, b) => a.start - b.start);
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
