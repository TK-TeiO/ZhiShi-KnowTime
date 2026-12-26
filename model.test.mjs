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
