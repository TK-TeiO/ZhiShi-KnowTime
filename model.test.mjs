import test from "node:test";
import assert from "node:assert/strict";
import { blank, split, elapsed, date, childIds, sum } from "./src/model.ts";

test("暂停期间和跨日分别计时", () => {
  const t = new Date(2026, 6, 7, 23, 50).getTime();
  const timer = {
    task: "base",
    title: "试用",
    parts: [[t, t + 300000]],
    since: t + 480000,
  };
  const end = t + 1200000;
  const logs = split(timer, end);
  assert.equal(elapsed(timer, end), 17 * 60000);
  assert.equal(sum(logs), elapsed(timer, end));
  assert.equal(
    sum(logs.filter((r) => date(new Date(r.start)) === "2026-07-07")),
    420000,
  );
  assert.equal(
    sum(logs.filter((r) => date(new Date(r.start)) === "2026-07-08")),
    600000,
  );
});
test("子树汇总不包括另一份计划书", () => {
  const { items } = blank();
  for (const [id, parent] of [
    ["top", ""],
    ["math", "top"],
    ["limit", "math"],
    ["exercise", "limit"],
  ])
    items.push({ id, parent, target: 0, done: false, name: id, due: "" });
  assert.deepEqual(childIds(items, "math"), ["math", "limit", "exercise"]);
  assert.deepEqual(childIds(items, "base"), ["base"]);
});
test("暂停状态重开不会额外增长", () => {
  const saved = JSON.stringify({ parts: [[1000, 4000]], since: 0 });
  assert.equal(elapsed(JSON.parse(saved), 200000), 3000);
});
import {
  parts,
  displayTime,
  startTimer,
  finishTimer,
  deadline,
} from "./src/model.ts";
import { scheduledMs, slotTime } from "./src/schedule.ts";

test("旧版自由计时兼容，跨计划书浏览不会改写原时段归属", () => {
  const d = blank();
  d.active = { task: "base", title: "旧计时", since: 1000, parts: [] };
  d.items.push({ ...d.items[0], id: "next" });
  d.book = "next";
  assert.equal(displayTime(d, 4000), "00:00:03");
  assert.deepEqual(finishTimer(d, 5000, true), {});
  const result = finishTimer(d, 5000, false);
  assert.equal(result.task, "next");
  assert.equal(result.logs[0].task, "base");
});
test("倒计时暂停重开，过期只保存到截止秒", () => {
  const d = { ...blank(), mode: "down", countdownMinutes: 1 };
  const a = startTimer(d, "base", "倒计时", 10000);
  d.active = { ...a, parts: parts(a, 20000), since: 0 };
  assert.equal(displayTime(d, 100000), "00:00:50");
  d.active.since = 100000;
  assert.equal(deadline(d.active), 150000);
  const result = finishTimer(d, 300000, true);
  assert.equal(sum(result.logs), 60000);
  assert.equal(result.active, null);
});
test("番茄钟跨日、休息、长时间离开和反复刷新都不会增加有效时长", () => {
  const t = slotTime("2026-12-21", 1439);
  const d = { ...blank(), mode: "pomodoro", focusMinutes: 2, restMinutes: 1 };
  d.active = startTimer(d, "base", "番茄钟", t);
  const late = finishTimer(d, t + 900000, true);
  assert.equal(late.active, null);
  assert.equal(sum(late.logs), 120000);
  const rest = { ...d, ...finishTimer(d, t + 122000, true) };
  assert.equal(rest.logs.length, 2);
  assert.equal(rest.active.phase, "rest");
  assert.equal(displayTime(rest, t + 122000), "00:00:58");
  assert.deepEqual(split(rest.active, t + 145000), []);
  const end = { ...rest, ...finishTimer(rest, t + 182000, true) };
  assert.equal(end.active, null);
  assert.equal(sum(end.logs), 120000);
  assert.deepEqual(finishTimer(end, t + 186000, true), {});
});
test("周历只统计安排内本任务和后代的有效计时，重叠去重", () => {
  const day = "2026-12-21",
    at = (m) => slotTime(day, m);
  const items = [
    { id: "course", parent: "" },
    { id: "chapter", parent: "course" },
    { id: "leaf", parent: "chapter" },
  ];
  const log = (task, a, b) => ({ task, start: at(a), end: at(b) });
  const logs = [
    log("course", 530, 550),
    log("leaf", 540, 560),
    log("chapter", 580, 610),
    log("other", 570, 610),
  ];
  assert.equal(
    scheduledMs({ day, task: "course", start: 540, end: 600 }, items, logs),
    40 * 60000,
  );
  assert.equal(
    scheduledMs({ day, task: "chapter", start: 560, end: 580 }, items, logs),
    0,
  );
});

import {
  calendarLogs,
  periodRange,
  summarize,
  rangeIssue,
} from "./src/review.ts";
test("本周从周一算到今天，支持跨年、周日与闰年", () => {
  assert.deepEqual(periodRange("week", "2027-01-03"), {
    from: "2026-12-28",
    to: "2027-01-03",
  });
  assert.equal(periodRange("week", "2027-01-04").from, "2027-01-04");
  assert.equal(periodRange("month", "2024-02-29").from, "2024-02-01");
  assert.equal(periodRange("today", "2024-02-29").from, "2024-02-29");
});
test("区间包含两端、未计时日算入日均，跨午夜计时与小时分布不重不漏", () => {
  const begin = new Date(2026, 11, 20, 23, 45).getTime();
  const logs = calendarLogs([
    {
      id: "a",
      task: "reading",
      title: "阅读",
      start: begin,
      end: begin + 90 * 60000,
    },
  ]);
  const day = "2026-12-21";
  const stats = summarize(logs, [{ day }, { day: "2026-12-23" }], {
    from: day,
    to: "2026-12-22",
  });
  assert.equal(stats.count, 2);
  assert.equal(stats.notes, 1);
  assert.equal(stats.total, 75 * 60000);
  assert.equal(stats.mean, 37.5 * 60000);
  assert.equal(stats.active, 1);
  assert.equal(stats.parts, 1);
  assert.equal(stats.longest, 75 * 60000);
  const one = summarize(logs, [], { from: day, to: day });
  assert.equal(one.bins.length, 24);
  assert.deepEqual(
    one.bins.slice(0, 2).map((b) => b.ms),
    [3600000, 900000],
  );
  assert.equal(
    one.bins.reduce((s, x) => s + x.ms, 0),
    one.total,
  );
  const all = summarize(logs, [], { from: "2026-12-20", to: day });
  assert.equal(all.total, 90 * 60000);
  assert.equal(all.tasks.length, 1);
});
test("自定义区间检测空白、日历无效、逆序和未来日期", () => {
  for (const [from, to] of [
    ["", "2026-12-21"],
    ["2025-02-29", "2025-03-01"],
    ["2026-12-23", "2026-12-21"],
    ["2026-12-20", "2026-12-27"],
  ]) {
    assert.ok(rangeIssue({ from, to }, "2026-12-26"));
  }
  assert.equal(
    rangeIssue({ from: "2026-12-26", to: "2026-12-26" }, "2026-12-26"),
    "",
  );
});
test("长区间按组统计，最后一天不遗漏，多个自由专注事项独立列出", () => {
  const end = +new Date(2026, 11, 31, 19);
  const entries = ["复习", "阅读"].map((title, i) => ({
    task: "base",
    title,
    start: end + i * 3600000,
    end: end + (i + 1) * 3600000,
  }));
  const stats = summarize(entries, [], {
    from: "2026-01-01",
    to: "2026-12-31",
  });
  assert.ok(stats.bins.length <= 31);
  assert.equal(stats.bins.at(-1).ms, 7200000);
  assert.equal(stats.tasks.length, 2);
  assert.equal(stats.count, 365);
  assert.equal(
    summarize([], [], { from: "2026-12-31", to: "2026-12-31" }).mean,
    0,
  );
});
