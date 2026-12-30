import assert from "node:assert/strict";
import test from "node:test";
import {
  clip, clipStart, lookup, matchesPassageScope, matchesScope, material,
  maxSources, passages, retrieve, scopeLabels,
} from "./src/knowledgeBase.ts";

function book(text = "", pages = [], tags, id = "sample") {
  return {
    id, day: "2026-02-01", kind: "知识笔记", text,
    document: { version: 1, title: "虚构练习", section: "课程/实验", pages, tags },
  };
}
const texts = (note, query, scope) => retrieve([note], query, scope).map(p => p.text);

test("原题、条件、公式和表格分开时，同题互补命中优先，远处未命中段不随选材带出", () => {
  const pages = Array.from({ length: 45 }, () => ({
    question: "另一道题", answer: "设 4 个页框。",
  }));
  const question = "ＬＲＵ 怎样置换？";
  const table = "|方案|缺页|\n|---|---|\n|甲|6|";
  const formula = "$$\nN = 2^{3}\n$$";
  pages.push({ question, picture: "hidden-picture", answer: [
    "先观察初始状态。", "无关段落甲", "设 ４ 个页框。", "无关段落乙", formula, table,
  ].join("\n\n") });
  const note = book("", pages);
  const top = retrieve([note], "LRU 4个页框 N=2^3 缺页").slice(0, 5);
  assert.ok(top.every(p => p.ref.page === 45));
  for (const text of [question, "设 ４ 个页框。", formula, table])
    assert.ok(top.some(p => p.text === text), text);
  assert.doesNotMatch(material(top), /无关段落|hidden-picture/);
  assert.deepEqual(texts(note, "LRU"), [question, "先观察初始状态。"]);
});

test("标题命中只保留紧邻一段，跨问答页不继承上下文", () => {
  const note = book("## 热交换\n\n热量从高温处传向低温处。\n\n其他练习", [
    { question: "热交换和绝热", answer: "" },
    { question: "另一问", answer: "与上题无关" },
  ]);
  assert.deepEqual(new Set(texts(note, "热交换")), new Set([
    "## 热交换", "热量从高温处传向低温处。", "热交换和绝热",
  ]));
});

test("篇标签、汇总标签和独立页标签分开处理，元数据回退及发送复查都受范围约束", () => {
  const pages = [
    { question: "例一", answer: "公共词甲", tags: ["乙烯"] },
    { question: "例二", answer: "公共词乙", tags: ["ＴＣＰ", "重传"] },
  ];
  const note = book("公共词丙", pages, ["化学", "乙烯", "TCP"]);
  assert.deepEqual(scopeLabels(note), ["化学", "乙烯", "TCP", "重传"]);
  assert.deepEqual(texts(note, "公共词", { tag: "化学" }), ["公共词丙", "公共词甲", "公共词乙"]);
  for (const tag of ["传输控制协议", "重传"]) {
    const scope = { section: "课程", note: note.id, tag };
    assert.deepEqual(texts(note, "公共词", scope), ["公共词乙"]);
    assert.deepEqual(texts(note, "", scope), ["例二", "公共词乙"]);
    assert.deepEqual(texts(note, "公共词", { ...scope, section: "课程表" }), []);
    assert.deepEqual(texts(note, "公共词", { ...scope, note: "other" }), []);
    for (const p of passages(note))
      assert.equal(matchesPassageScope(note, p, scope), p.ref.page === 1);
  }
  assert.deepEqual(texts(note, "重传"), ["例二"]);
  const old = retrieve([note], "公共词", { tag: "TCP" })[0];
  const updated = book("公共词丙", [...pages].reverse(), ["TCP"]);
  assert.equal(matchesPassageScope(updated, old, { tag: "TCP" }), false);
  assert.equal(matchesPassageScope(book("", pages, undefined, "other"), old, {}), false);
  assert.deepEqual(texts(book("公共词丙", pages), "公共词", { tag: "TCP" }), ["公共词乙"]);
  const cleared = book("公共词丙", pages, []);
  assert.deepEqual(scopeLabels(cleared), []);
  assert.deepEqual(texts(cleared, "公共词", { tag: "TCP" }), []);
  assert.deepEqual(texts(cleared, "重传"), []);
});

test("数值、精度、全角、单位和序号各有边界", () => {
  const note = book([
    "１４ 个页框", "4.0个页框", "４个 页框", "4个字节", "第 4 步", "第 14 步",
    "4.25", "14.25", "4.250", "-4.25", "４．２５ 秒", "4.25毫秒",
    "4MB", "4 MB/s", "4MBps", "14MB", "4 Mbps", "４％", "14%", "时间记录",
  ].join("\n\n"));
  assert.deepEqual(texts(note, "4 个页框"), ["４个 页框"]);
  assert.deepEqual(texts(note, "4页框时"), ["４个 页框"]);
  assert.deepEqual(texts(note, "第４步"), ["第 4 步"]);
  assert.deepEqual(texts(note, "4.25"), ["4.25", "４．２５ 秒", "4.25毫秒"]);
  assert.deepEqual(texts(note, "4.25秒"), ["４．２５ 秒"]);
  assert.deepEqual(texts(note, "4 MB"), ["4MB"]);
  assert.deepEqual(texts(note, "4MB/s"), ["4 MB/s"]);
  assert.deepEqual(texts(note, "4%"), ["４％"]);
});

test("含数字的公式按完整表达式命中，区分指数、运算符、数值及末尾单位", () => {
  const note = book([
    "x2+4", "x^2+14", "x^2+4.1", "x^2-4", "x^{2}+4", "Ｘ² ＋ ４",
    "n=4.5", "n=14", "n=4-1", "n=4", "n=4 ms", "n=4MB/s", "n=14MB", "ｎ ＝ ４ ＭＢ",
    "2 \\times 4", "12 × 4", "2 × 40", "\\frac{4}{5}", "14/5", "4/50", "1.4/5", "−4/5",
  ].join("\n\n"));
  assert.deepEqual(texts(note, "x^2 + 4"), ["x^{2}+4", "Ｘ² ＋ ４"]);
  assert.deepEqual(texts(note, "n=4"), ["n=4"]);
  assert.deepEqual(texts(note, "n=4 MB"), ["ｎ ＝ ４ ＭＢ"]);
  assert.deepEqual(texts(note, "2×4"), ["2 \\times 4"]);
  assert.deepEqual(texts(note, "4/5"), ["\\frac{4}{5}"]);
  assert.deepEqual(texts(note, "-4/5"), ["−4/5"]);
});

test("长段保留命中原文，预览、偏移和块版本可复核，截断不拆开代理对", () => {
  const raw = "ﬀ".repeat(900) + "😀".repeat(500) + "３．１４秒" + "😀".repeat(700);
  const note = book(raw);
  const [row] = retrieve([note], "3.14 秒");
  const current = lookup([note], row.ref);
  assert.equal(current.state, "");
  assert.equal(current.passage.text, raw);
  assert.equal(row.clipAt, raw.indexOf("３"));
  assert.equal(clip(raw, row.clipAt), row.text);
  assert.ok(row.text.includes("３．１４秒"));
  const start = clipStart(raw, row.clipAt);
  assert.equal(Array.from(row.text).length, 642);
  assert.ok(row.text.isWellFormed());
  assert.ok(raw.startsWith(row.text.slice(1, -1), start));
  assert.equal(clipStart("😀".repeat(1000), 141), 0);
  assert.equal(clip("😀".repeat(1000), 141), "😀".repeat(640) + "…");
  // 前缀 NFKC 展开、后缀空格压缩，归一化前后总长度恰好相同。
  const mixed = "ﬀ".repeat(900) + "等效电阻" + "  甲".repeat(900);
  assert.equal(retrieve([book(mixed)], "等效电阻")[0].clipAt, 900);
});

test("单轮镜像不重复，含摘录和旧版私有稿整篇隔离，候选及选材上限不变", () => {
  const question = "色散的例子";
  const answer = "色散形成彩虹。";
  const note = book(answer, [{ question, answer, picture: "private-picture" }]);
  note.question = question;
  const rows = retrieve([note], "色散");
  assert.equal(rows.length, 2);
  assert.ok(rows.every(p => p.ref.page === 0));
  assert.doesNotMatch(material(rows), /private-picture|clipAt/);
  for (const doc of [{ localOnly: true }, { pages: [{ question, answer, excerpt: {} }] }]) {
    const privateNote = { ...note, document: { ...note.document, ...doc } };
    assert.equal(matchesScope(privateNote, {}), false);
    assert.equal(matchesPassageScope(privateNote, rows[0], {}), false);
    assert.deepEqual(texts(privateNote, "色散", { note: note.id }), []);
  }
  const many = book(Array.from({ length: 55 }, (_, i) => "色散 " + i).join("\n\n"));
  assert.equal(texts(many, "色散").length, 40);
  assert.equal(maxSources, 8);
});
