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
