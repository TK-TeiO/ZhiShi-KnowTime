import {
  axisDay,
  onAxis,
  visiblePart,
  newSlot,
  place,
} from "./src/weekAxis.ts";
import { arrange } from "./src/intervalLayout.ts";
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
import {
  compareWeek,
  agendaForDay,
  calendarSlice,
  conflict,
  logsForDay,
  scheduledMs,
  slotTime,
} from "./src/schedule.ts";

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
  assert.equal(result.logs[0].title, "旧计时");
});
test("计时沿用开始时的任务名，不读取旧版草稿或改写历史标题", () => {
  const d = { ...blank(), title: "未使用的草稿" };
  const item = {
    ...d.items[0],
    id: "chapter",
    parent: "base",
    name: "章节练习",
  };
  d.items.push(item);
  assert.equal(startTimer(d, d.items[0], 1000).title, "自由专注");
  d.active = startTimer(d, item, 1000);
  item.name = "更名后的练习";
  const result = finishTimer(d, 5000, false);
  assert.equal(result.logs[0].task, "chapter");
  assert.equal(result.logs[0].title, "章节练习");
  assert.equal(startTimer(d, item, 6000).title, "更名后的练习");
});
test("倒计时暂停重开，过期只保存到截止秒", () => {
  const d = { ...blank(), mode: "down", countdownMinutes: 1 };
  const a = startTimer(d, d.items[0], 10000);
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
  d.active = startTimer(d, d.items[0], t);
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

test("跨午夜安排按实际自然日拆分，跨年和 04:00 都不改变原记录", () => {
  const slot = Object.freeze({
    id: "n",
    task: "a",
    day: "2026-12-31",
    start: 1410,
    end: 1710,
  });
  const day = "2027-01-01";
  assert.deepEqual(calendarSlice(slot, slot.day), { ...slot, end: 1440 });
  assert.deepEqual(calendarSlice(slot, day), {
    ...slot,
    day,
    start: 0,
    end: 270,
  });
  assert.equal(calendarSlice(slot, "2027-01-02"), null);
  assert.equal(calendarSlice(slot, "2026-12-30"), null);
  assert.equal(calendarSlice({ ...slot, end: 1440 }, day), null);
  const early = { ...slot, id: "early", day, start: 15, end: 30 };
  assert.equal(calendarSlice(early, slot.day), null);
  assert.deepEqual(calendarSlice(early, day), early);
  const later = { ...early, start: 300, end: 345 };
  const agenda = agendaForDay([later, slot], day);
  assert.deepEqual(
    agenda.map((x) => x.slice.start),
    [0, 300],
  );
  // 两天只对应一个原始提醒，不能把延续片段当成 00:00 新安排。
  assert.equal(agenda[0].source, agendaForDay([slot], slot.day)[0].source);
});

test("跨日冲突双向判断，忽略自身、前后相接与无交集的时段", () => {
  const a = { id: "a", task: "x", day: "2024-02-29", start: 1420, end: 1500 };
  const b = { id: "b", task: "y", day: "2024-03-01", start: 59, end: 80 };
  assert.equal(conflict(a, [b]), true);
  assert.equal(conflict(b, [a]), true);
  assert.equal(conflict({ ...b, start: 60 }, [a]), false);
  assert.equal(
    conflict(a, [{ ...b, day: a.day, start: 1400, end: a.start }]),
    false,
  );
  assert.equal(conflict(a, [{ ...b, id: a.id }]), false);
  assert.equal(conflict(a, [{ ...b, day: "2024-03-02" }]), false);
  assert.equal(
    conflict({ ...a, end: a.start + 1440 }, [{ ...b, start: 1420, end: 1440 }]),
    false,
  );
});

test("复盘范围仅包含选中自然日，跨午夜安排和计时均在两端裁剪", () => {
  const day = "2027-01-01",
    before = "2026-12-31",
    after = "2027-01-02";
  const at = (m) => slotTime(day, m);
  const items = [
    { id: "course", parent: "" },
    { id: "part", parent: "course" },
  ];
  const slots = [
    { id: "a", task: "course", day: before, start: 1410, end: 1500 },
    { id: "b", task: "course", day, start: 1410, end: 1470 },
    { id: "c", task: "course", day: after, start: 40, end: 90 },
  ];
  const logs = [
    [-30, 20],
    [70, 90],
    [1430, 1460],
    [1440, 1510],
    [-20, 0],
  ].map(([a, b], i) => ({
    id: String(i),
    task: "part",
    title: "示例",
    start: at(a),
    end: at(b),
  }));
  const records = logsForDay(logs, day);
  assert.equal(sum(records), 50 * 60000);
  assert.deepEqual(
    records.map((l) => l.id),
    ["0", "1", "2"],
  );
  const agenda = agendaForDay(slots, day);
  assert.deepEqual(
    agenda.map(({ slice }) => [
      slice.start,
      slice.end,
      scheduledMs(slice, items, records),
    ]),
    [
      [0, 60, 20 * 60000],
      [1410, 1440, 10 * 60000],
    ],
  );
  assert.equal(scheduledMs(slots[0], items, logs), 50 * 60000);
  assert.equal(logs[0].start, at(-30));
});

test("周历从 04:00 起算，跨周的凌晨时段存入真实日期", () => {
  const sun = "2027-01-03",
    mon = "2027-01-04";
  assert.equal(axisDay(mon, 239), sun);
  assert.equal(axisDay(mon, 240), mon);
  const night = newSlot(sun, 1432, "a", 15, []);
  assert.deepEqual(night, {
    id: "",
    task: "a",
    day: sun,
    start: 1425,
    end: 1455,
  });
  const early = newSlot(sun, 1478, "a", 5, []);
  assert.deepEqual(early, { ...night, day: mon, start: 35, end: 65 });
  assert.deepEqual(onAxis(early, sun), { start: 1475, end: 1505 });
  assert.equal(visiblePart(early, mon), null);
  assert.deepEqual(newSlot(sun, 1679, "a", 5, []), {
    ...early,
    start: 235,
    end: 240,
  });
  assert.deepEqual(
    newSlot(sun, 1476, "a", 15, [{ ...early, id: "b", start: 45 }]),
    { ...early, start: 30, end: 45 },
  );
});
test("拖动两端保留未操作的时间，移动主体保留时长和标识", () => {
  const day = "2027-05-01";
  const slot = Object.freeze({ id: "s", task: "a", day, start: 540, end: 600 });
  const gesture = { originDay: day, origin: 550, slot, task: "a" };
  const change = (kind, delta, step = 15, to = day) =>
    place({ ...gesture, kind }, to, 550 + delta, step, [slot]);
  assert.deepEqual(change("start", -14), { ...slot, start: 525 });
  assert.deepEqual(change("end", 36, 5), { ...slot, end: 635 });
  assert.deepEqual(change("end", -100), { ...slot, end: 555 });
  assert.deepEqual(change("start", 100, 5), { ...slot, start: 595 });
  assert.deepEqual(change("move", 31, 15, "2027-05-03"), {
    ...slot,
    day: "2027-05-03",
    start: 570,
    end: 630,
  });
  assert.deepEqual(change("move", 930), {
    ...slot,
    day: "2027-05-02",
    start: 30,
    end: 90,
  });
  assert.deepEqual(change("move", 1450), {
    ...slot,
    day: "2027-05-02",
    start: 180,
    end: 240,
  });
  assert.deepEqual(change("draw", -35), {
    ...slot,
    id: "",
    start: 510,
    end: 540,
  });
  assert.deepEqual(change("draw", 2), { ...slot, id: "", end: 555 });
});
test("跨 04:00 的旧记录分列显示，调整一端不会截断另一列的时长", () => {
  const day = "2027-01-01",
    prev = "2026-12-31";
  const slot = { id: "s", task: "a", day, start: 210, end: 270 };
  assert.deepEqual(visiblePart(slot, prev), {
    start: 1650,
    end: 1680,
    head: true,
    tail: false,
  });
  assert.deepEqual(visiblePart(slot, day), {
    start: 240,
    end: 270,
    head: false,
    tail: true,
  });
  const g = { originDay: prev, origin: 1650, task: "a", slot };
  assert.deepEqual(place({ ...g, kind: "start" }, prev, 1635, 15, []), {
    ...slot,
    start: 195,
  });
  assert.deepEqual(
    place({ ...g, originDay: day, origin: 270, kind: "end" }, day, 300, 5, []),
    { ...slot, end: 300 },
  );
});

test("周历对照将跨计划的计时分段，区分子任务、其他任务和计划外", () => {
  const day = "2027-06-07",
    at = (m) => slotTime(day, m);
  const items = [
    { id: "a", parent: "" },
    { id: "b", parent: "a" },
    { id: "c", parent: "b" },
    { id: "d", parent: "" },
  ];
  const math = { id: "m", day, start: 540, end: 600, task: "a" };
  const reading = { id: "r", day, start: 600, end: 615, task: "d" };
  const log = Object.freeze({
    id: "t",
    task: "c",
    start: at(530),
    end: at(620),
  });
  const { parts, matched, total } = compareWeek(
    [reading, math],
    items,
    [log],
    at(240),
    at(1680),
  );
  assert.deepEqual(
    parts.map((p) => [p.kind, p.start, p.end, p.slot?.id]),
    [
      ["extra", at(530), at(540), undefined],
      ["match", at(540), at(600), "m"],
      ["other", at(600), at(615), "r"],
      ["extra", at(615), at(620), undefined],
    ],
  );
  assert.equal(total, 3600000);
  assert.equal(matched.get("m"), scheduledMs(math, items, [log]));
  assert.equal(matched.get("r"), 0);
  assert.ok(parts.every((p) => p.log === log));
});
test("对照只汇总可见周内的匹配计时，重叠计时不重复累加", () => {
  const day = "2027-06-07",
    at = (m) => slotTime(day, m);
  const slot = { id: "m", day, start: 220, end: 300, task: "a" };
  const logs = [
    [250, 270],
    [205, 255],
    [300, 330],
    [210, 215],
  ].map(([start, end], i) => ({
    id: String(i),
    task: "a",
    start: at(start),
    end: at(end),
  }));
  const result = compareWeek([slot], [], logs, at(240), at(1680));
  assert.equal(result.total, 30 * 60000);
  assert.equal(result.parts.length, 3);
  assert.ok(result.parts.every((p) => p.start >= at(240)));
  assert.equal(compareWeek([], [], logs, at(240), at(1680)).total, 0);
  assert.equal(compareWeek([slot], [], [], at(240), at(1680)).parts.length, 0);
});
test("相邻几秒的实际计时分别占用可见区域，长计时恢复整栏", () => {
  const blocks = [
    { start: 3, end: 3 + 16 / 3600 },
    { start: 3 + 16 / 3600, end: 3 + 20 / 3600 },
    { start: 6, end: 7 },
  ];
  const boxes = arrange(blocks, 0, 24, 80);
  assert.deepEqual(
    boxes.map((b) => [b.count, b.lane]),
    [
      [2, 0],
      [2, 1],
      [1, 0],
    ],
  );
  assert.equal(boxes[2].size, 80);
});

test("新建与划选按半小时或整小时吸附，最后一格截至次日四点", () => {
  const day = "2027-06-07";
  const newTask = { kind: "new", task: "a", origin: 0, originDay: day };
  const draw = { ...newTask, kind: "draw", origin: 548 };
  for (const step of [30, 60]) {
    const slot = place(newTask, day, 549, step, []);
    assert.deepEqual(slot, {
      id: "",
      task: "a",
      day,
      start: 540,
      end: 540 + step,
    });
    assert.deepEqual(place(draw, day, 541, step, []), slot);
    const last = newSlot(day, 1679, "a", step, []);
    assert.deepEqual(last, {
      ...slot,
      day: "2027-06-08",
      start: 240 - step,
      end: 240,
    });
  }
  assert.equal(newSlot(day, 579, "a", 30, []).start, 570);
  assert.equal(newSlot(day, 579, "a", 60, []).start, 540);
  assert.equal(place(draw, day, 631, 30, []).end, 630);
  assert.equal(place(draw, day, 631, 60, []).end, 660);
});
test("半小时和整小时档拖动保留已有时长，拉伸只改变被拖的一端", () => {
  const day = "2027-06-07";
  const slot = Object.freeze({ id: "s", day, task: "a", start: 540, end: 600 });
  const g = { originDay: day, origin: 540, task: slot.task, slot };
  for (const step of [30, 60]) {
    const moved = place(
      { ...g, kind: "move", slot: { ...slot, end: 545 } },
      day,
      540 + step,
      step,
      [],
    );
    assert.equal(moved.start, 540 + step);
    assert.equal(moved.end - moved.start, 5);
    assert.deepEqual(
      place({ ...g, kind: "start" }, day, 540 - step, step, []),
      { ...slot, start: 540 - step },
    );
    assert.deepEqual(
      place({ ...g, kind: "end", origin: 600 }, day, 600 + step, step, []),
      { ...slot, end: 600 + step },
    );
  }
});

import {
  activeChat,
  addChat,
  buildPrompt,
  contextTurns,
  forkChat,
  loadChats,
  matchingMessages,
  newThread,
  promptLimit,
  removeChat,
  removeFolder,
  updateChat,
} from "./src/conversations.ts";

test("旧列表的全部问答按原顺序保留，重载不会复制，新对话不携带其他会话内容", () => {
  const legacy = Array.from({ length: 18 }, (_, i) => [
    { role: "user", text: "题目 " + i },
    { role: "assistant", text: "解法 " + i },
  ]).flat();
  const book = loadChats(undefined, legacy);
  assert.deepEqual(activeChat(book).messages, legacy);
  assert.equal(loadChats(book).threads.length, 1);
  const prompt = buildPrompt(contextTurns(legacy), "继续", "");
  assert.equal(prompt.count, 36);
  assert.deepEqual(JSON.parse(prompt.prompt.split("当前对话：")[1]), [
    ...legacy,
    { role: "user", text: "继续" },
  ]);
  const blankChat = activeChat(addChat(book, newThread()));
  assert.equal(
    buildPrompt(contextTurns(blankChat.messages), "新主题", "").prompt.includes(
      "题目",
    ),
    false,
  );
  assert.deepEqual(matchingMessages(activeChat(book), "解法 0"), [1]);
});

test("长对话按实际 UTF-8 字节保留完整轮次，预留附加资料和当前问题的空间", () => {
  const messages = [
    { role: "user", text: "早先的题目" },
    { role: "assistant", text: "早".repeat(49000) },
    { role: "user", text: "后来的题目", at: 123, imageAttached: true },
    { role: "assistant", text: "解法二" },
  ];
  const turns = contextTurns(messages);
  assert.equal(buildPrompt(turns, "追问", "").count, 4);
  const ref = "附加资料" + "语".repeat(2100);
  const result = buildPrompt(turns, '追问"\\\n😊', ref);
  assert(!result.tooLarge);
  assert.equal(result.count, 2);
  assert(Buffer.byteLength(result.prompt) <= promptLimit);
  assert(result.prompt.includes(ref) && result.prompt.includes("后来的题目"));
  assert(
    !result.prompt.includes("早先") && !result.prompt.includes("imageAttached"),
  );
  assert.equal(messages.length, 4);
  const only = buildPrompt(turns, "本次", "", false);
  assert.equal(only.count, 0);
  assert(!only.prompt.includes("题目"));
  const wide = buildPrompt(turns, "大".repeat(50000), "");
  assert(wide.tooLarge);
  assert.equal(wide.prompt, "");
});
test("分支、置顶、归档、删除文件夹和迟到的答复不会覆盖其他会话", () => {
  const root = activeChat(
    loadChats(undefined, [
      { role: "user", text: "示例" },
      { role: "assistant", text: "原回答" },
      { role: "user", text: "追问" },
    ]),
  );
  root.folder = "g";
  const branch = forkChat(root, 1);
  assert.equal(branch.messages.length, 2);
  assert.notEqual(branch.id, root.id);
  let book = addChat(
    {
      threads: [root],
      selected: root.id,
      folders: [{ id: "g", name: "练习" }],
    },
    branch,
  );
  book = updateChat(book, branch.id, { pinned: true });
  book = updateChat(book, root.id, {
    messages: [...root.messages, { role: "assistant", text: "迟到的回复" }],
  });
  assert.equal(activeChat(book).id, branch.id);
  assert.equal(activeChat(book).messages.length, 2);
  assert(activeChat(book).pinned);
  book = removeFolder(book, "g");
  assert.equal(book.folders.length, 0);
  assert(book.threads.every((t) => !t.folder));
  book = updateChat(book, branch.id, { archived: true });
  assert.equal(activeChat(book).messages.at(-1).text, "迟到的回复");
  book = removeChat(book, root.id);
  assert.equal(activeChat(book).messages.length, 0);
  assert(book.threads.some((t) => t.archived && t.id === branch.id));
});
