import assert from "node:assert/strict";
import test from "node:test";
import {
  clip, clipStart, defaultSources, lookup, matchesPassageScope, matchesScope, material,
  maxSources, passages, retrieve, scopeLabels,
} from "../../src/knowledgeBase.ts";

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

test("相似题超过上限时，原题和标题中的不同精确条件优先，表格仍可定位", () => {
  const pages = Array.from({length:45}, () => ({
    question: "另一道题", answer: "s=2t。重复写 s=2t。", tags: ["匀速"],
  }));
  const table = "|时刻|路程|\n|---|---|\n|甲|八米|";
  pages.push({question:"第 4 秒经过哪里？", tags:["匀速"], answer:[
    "另行推导", "## s = 2t", "先检查边界", table, "未选内容",
  ].join("\n\n")});
  const note = book("",pages,["匀速"]);
  for (const mode of ["keyword","hybrid"]) {
    const rows = retrieve([note], "第 4 秒 s=2t 路程", {tag:"匀速"}, mode);
    assert.equal(rows.length,40);
    assert.deepEqual(rows.slice(0,3).map(p=>p.ref.page),[45,45,45]);
    assert.deepEqual(new Set(rows.slice(0,3).map(p=>p.text)),new Set([pages[45].question,"## s = 2t",table]));
    assert.ok(rows.slice(0,3).every(p=>p.reason.includes("同页命中 2/2")));
    assert.doesNotMatch(material(rows.slice(0,3)),/同页命中|未选内容|另行推导|先检查边界/);
    assert.equal(lookup([note],rows.find(p=>p.text===table).ref).passage.text,table);
  }
});

test("多条件先按同页覆盖数排序，再按块内命中排序，查证排除当前篇", () => {
  const two = book("s=2t，第 4 秒", [], [], "partial");
  const three = book("## s=2t\n\n第 4 秒\n\n第 6 秒", [], [], "complete");
  const query = "第 4 秒 第 6 秒 s=2t";
  const rows = retrieve([two,three],query);
  assert.deepEqual(rows.map(p=>p.ref.noteId),["complete","complete","complete","partial"]);
  assert.match(rows[0].reason,/同页命中 3\/3/);
  assert.match(rows[3].reason,/同页命中 2\/3/);
  const refs=retrieve([two,three],query,{},"hybrid",{currentId:"complete"});
  assert.deepEqual(refs.map(p=>p.ref.noteId),["partial"]);
});

test("精确条件去重，不跨问答、标签或篇名拼接，单一条件排序不变", () => {
  const note = book("", [
    {question:"第 4 秒",answer:"没有算式",tags:["甲组"]},
    {question:"另一问",answer:"s=2t。",tags:["甲组"]},
    {question:"第 4 秒",answer:"s=2t。",tags:["乙组"]},
  ], ["甲组","乙组"]);
  note.document.title = "第 4 秒 s=2t";
  const rows = retrieve([note],"第 4 秒 s=2t s=2t",{tag:"甲组"});
  assert.ok(rows.length>0 && rows.every(p=>p.ref.page<2 && !p.reason.includes("同页命中")));
  assert.equal(retrieve([note],"第 4 秒 s=2t s=2t")[0].ref.page,2);
  assert.deepEqual(texts(note,"s=2t s=2t"),texts(note,"s=2t"));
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

const hybrid = (notes, q, scope = {}) => retrieve(notes, q, scope, "hybrid");
const evidence = (notes, q) => retrieve(notes, q, {}, "hybrid", { currentId: "sample" });

test("选句查证先排除当前篇、摘录和弱关联，再按篇取首个实证，最多三篇", () => {
  const many = Array.from({ length: 52 }, (_, i) => "LRU 第" + i + "题").join("\n\n");
  const note = book(many);
  const other = book(many, [], [], "other");
  const hidden = book("LRU", [{ question: "", answer: "", excerpt: {} }], [], "hidden");
  const title = book("无关段落", [], ["LRU"], "meta");
  title.document.title = "LRU";
  const synonym = book("最近最少使用。", [], [], "synonym");
  const related = book("换出最久未访问的页。", [], [], "related");
  const notes = [note, hidden, title, other, synonym, related];
  const rows = evidence(notes, "LRU");
  assert.deepEqual(new Set(rows.map(p => p.ref.noteId)), new Set(["other", "synonym", "related"]));
  assert.equal(rows.find(p => p.ref.noteId === "synonym").reason, "同一主题 · LRU");
  assert.equal(evidence([...notes, book("LRU", [], [], "more")], "LRU").length, 3);
  assert.deepEqual(evidence([note, book("石桥下的流水声。", [], [], "weak")], "青石桥边晚风"), []);
  assert.deepEqual(evidence([note, title, hidden], "LRU"), []);
  assert.deepEqual(evidence([hidden, other], "LRU"), []);
  assert.deepEqual(evidence([{...hidden, id: "sample"}, other], "LRU"), []);
  assert.deepEqual(evidence([note, other], ""), []);
});

test("选句可用当前篇释义定位外篇末尾原文和独立问答页，保留公式条件", () => {
  const source = book("星帆又称霜舟。");
  const long = "甲".repeat(950) + "霜舟入港。";
  const target = book("", [{ question: "航行", answer: long }], [], "target");
  const [p] = evidence([source, target], "星帆");
  assert.equal(p.ref.page, 0);
  assert.match(p.reason, /库内别名/);
  assert.equal(p.clipAt, 950);
  assert.ok(p.text.endsWith("霜舟入港。"));
  assert.equal(lookup([target], p.ref).passage.text, long);
  const exact = book("x²+14\n\nx²+4\n\n后续无关内容", [], [], "exact");
  assert.deepEqual(evidence([source, exact], "x^2+4").map(p => p.text), ["x²+4"]);
});
test("本地概念向量覆盖候选截断前的全部段落，具体策略和泛问分开，关联不默认勾选", () => {
  const noise = Array.from({ length: 60 }, (_, i) => book("足球淘汰赛 " + i, [], [], "sport" + i));
  const strategy = ["LRU", "最近最少使用", "换出最久未访问的页", "FIFO 先进先出", "LFU 访问次数最少"];
  const notes = [...noise, ...strategy.map((s, i) => book(s, [], [], "algo" + i))];
  const general = hybrid(notes, "哪一页会先被淘汰");
  assert.deepEqual(new Set(general.map(p => p.text)), new Set(strategy));
  assert.ok(general.every(p => p.match === "related" && p.reason.includes("页面置换")));
  assert.deepEqual(defaultSources(general), []);
  for (const query of strategy.slice(0, 3)) {
    const rows = hybrid(notes, query);
    assert.equal(rows[0].text, query);
    assert.deepEqual(new Set(rows.map(p => p.text)), new Set(strategy.slice(0, 3)));
    assert.deepEqual(defaultSources(rows).map(p => p.text), [query]);
    assert.ok(rows.slice(1).every(p => p.reason.includes("LRU")));
    assert.doesNotMatch(material(rows), /reason|related|keyword|关联命中/);
  }
  assert.deepEqual(retrieve(notes, "LRU").map(p => p.text), ["LRU"]);
});

test("虚构库内释义只在当前范围扩展一跳，隔离摘录、标签与旧定义", () => {
  const target = book("霜舟靠岸。", [], ["北岸"], "target");
  const source = book("", [
    { question: "简介", answer: "星帆又称霜舟。", tags: ["南岸"] },
    { question: "旁注", answer: "其他内容", tags: ["北岸"] },
  ], ["南岸", "北岸"], "source");
  const [result] = hybrid([source, target], "星帆").filter(p => p.ref.noteId === "target");
  assert.equal(result.match, "related");
  assert.match(result.reason, /库内别名.*星帆.*霜舟/);
  for (const scope of [{ tag: "北岸" }, { note: "target" }])
    assert.deepEqual(hybrid([source, target], "星帆", scope), []);
  const privateNote = { ...source, document: { ...source.document, localOnly: true } };
  assert.deepEqual(hybrid([privateNote, target], "星帆"), []);
  assert.deepEqual(hybrid([target], "星帆"), []);
});

test("高数、408 等词形扩展定位原文，混有数值和公式保留精确模式", () => {
  for (const [q, term] of [["切线斜率", "导数"], ["层序遍历", "ＢＦＳ"], ["主动回忆", "提取练习"]]) {
    const note = book("甲".repeat(800) + term);
    const [p] = hybrid([note], q);
    assert.equal(p.match, "related");
    assert.ok(p.text.includes(term));
    assert.equal(p.clipAt, 800);
    assert.equal(lookup([note], p.ref).state, "");
  }
  const notes = [book("最近最少使用 14页框 x²+14")];
  for (const q of ["LRU 4页框", "LRU x²+4"])
    assert.deepEqual(hybrid(notes, q), retrieve(notes, q));
});

test("单一概念的跨学科对照，不靠两个相同的字把易混题带进默认选材", () => {
  const cases = [
    ["广度优先遍历", "BFS", "深度优先遍历", "遍历银河系"],
    ["深度优先搜索", "DFS", "广度优先搜索", "搜索课程笔记"],
    ["定积分", "曲边梯形的面积", "不定积分", "游戏积分"],
    ["不定积分", "原函数", "定积分", "游戏积分"],
    ["切线斜率", "瞬时变化率", "割线斜率", "反求导", "微商团队招募"],
    ["无限趋近", "函数的极限", "极限运动", "SQL LIMIT 约束行数", "speed limit"],
    ["光能转化为化学能", "photosynthesis", "化学能转化为热能"],
    ["检索练习", "主动回忆", "间隔练习", "检索数据库", "练习英语"],
    ["间隔复习", "spaced repetition", "间隔时长", "月底复习"],
  ];
  for (const [query, expected, ...decoys] of cases) {
    const notes = [query, expected, ...decoys].map((s, i) => book(s, [], [], "candidate" + i));
    const hits = hybrid(notes, query);
    assert.deepEqual(hits.map(p => p.text), [query, expected], query);
    assert.deepEqual(defaultSources(hits).map(p => p.text), [query], query);
    assert.equal(hits[1].match, "related");
  }
  const mixed = book("广度优先和深度优先遍历的区别");
  assert.equal(hybrid([mixed], "广度优先遍历").length, 1);
  assert.equal(hybrid([mixed], "深度优先遍历").length, 1);
});

test("协议、算法缩写按词命中，同名注解和无关领域不生成别名", () => {
  for (const [query, exact, other] of [
    ["TCP", "ＴＣＰ/IP", "RTCP"],
    ["LRU", "LRU命中", "PLRU"],
    ["BFS", "图遍历 BFS", "BFSX"],
  ]) {
    const hit = book(other + "。\n\n" + other + " " + exact);
    assert.deepEqual(hybrid([hit], query).map(p => p.text), [other + " " + exact]);
    assert.equal(hybrid([hit], query)[0].clipAt, other.length + 1 + exact.normalize("NFKC").indexOf(query));
  }
  const notes = ["导数（易错）", "函数定义域易错题", "光合作用（photosynthesis）", "photosynthesis"].map(
    (s, i) => book(s, [], [], "annotation" + i));
  assert.deepEqual(hybrid(notes, "导数").map(p => p.text), ["导数（易错）"]);
  assert.equal(hybrid(notes, "光合作用").length, 2);
  const sports = book("最早进入决赛的选手。\n\n食堂按照先进先出管理库存。");
  assert.deepEqual(hybrid([sports], "哪一页会先被淘汰？"), []);
});

test("精确数字和完整公式的近似项不会随同义词扩展", () => {
  const cases = [
    ["4.25 秒", "４．２５ 秒", "4.250 秒", "-4.25 秒", "4.25 毫秒", "14.25 秒"],
    ["第 8 题", "第８题", "第 18 题", "8 题", "第 8 步"],
    ["4 MB/s", "４ ＭＢ/s", "14 MB/s", "4 MB", "4 Mbps"],
    ["x²+4", "x^{2} + 4", "x²+14", "x²-4", "2*x²+4", "n/x²+4", "x²+4/(3-1)"],
    ["n=4", "ｎ＝４", "n=14", "n=4.1", "n=4*(1+2)", "m_n=4"],
  ];
  for (const [query, expected, ...decoys] of cases) {
    const note = book([...decoys, expected].join("\n\n"));
    assert.deepEqual(hybrid([note], query).map(p => p.text), [expected], query);
  }
});
