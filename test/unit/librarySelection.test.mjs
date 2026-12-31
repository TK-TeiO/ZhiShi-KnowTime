import test from "node:test";
import assert from "node:assert/strict";
import { clip, material, passages, retrieve } from "../../src/knowledgeBase.ts";
import { keyOf, pageMaterials, retainSelection, visibleMatches } from "../../src/librarySelection.ts";

function example() {
  return {
    id: "fiction", kind: "知识笔记", text: "核心页暂不提供",
    document: {
      version: 1, title: "观测记录", section: "练习", tags: ["测量"],
      pages: [{
        question: "三组读数如何换算？",
        picture: "fictional-picture",
        tags: ["温度"],
        answer: [
          "温差定义为终值减去初值。", "实验编号 TULIP",
          "| 组别 | 初值 | 终值 |\n| --- | --- | --- |\n| 甲 | 3 | 9 |",
          "温差定义为终值减去初值。",
        ].join("\n\n"),
      }, { question: "另一页的问题", tags: ["长度"], answer: "其他页的数据" }],
    },
  };
}

test("同页补选按原文排列，原题、定义和表格可单独选取，不扩大命中集合", () => {
  const n = example(), scope = { tag: "温度" };
  const hits = retrieve([n], "TULIP", scope);
  const rows = pageMaterials([n], scope, hits, hits[0]);
  assert.equal(hits.length, 1);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].ref.block, "@question");
  assert.match(rows[1].text, /温差定义/);
  assert.equal(rows[2], hits[0]);
  assert.match(rows[3].text, /甲 \| 3 \| 9/);
  assert.equal(new Set(rows.map(keyOf)).size, 4);
  const sent = material([rows[3], rows[2]]);
  assert.doesNotMatch(sent, /温差定义|读数|核心页|其他页|fictional-picture/);
  assert.deepEqual(JSON.parse(sent).map((p) => [p.编号, p.原文]), [[1, rows[3].text], [2, rows[2].text]]);
});

test("同页补选拒绝非命中页、其他范围、手记和含摘录的整篇笔记", () => {
  const n = example(), hits = retrieve([n], "TULIP");
  const other = passages(n).find((p) => p.ref.page === 1);
  assert.deepEqual(pageMaterials([n], {}, hits, other), []);
  for (const scope of [{ tag: "长度" }, { note: "unrelated" }, { section: "其他" }])
    assert.deepEqual(pageMaterials([n], scope, hits, hits[0]), []);
  assert.deepEqual(pageMaterials([{ ...n, kind: "手记" }], {}, hits, hits[0]), []);
  const privateNote = example();
  privateNote.document.pages[1].excerpt = { text: "不公开" };
  assert.deepEqual(pageMaterials([privateNote], {}, hits, hits[0]), []);
});

test("匹配长块保留命中窗口，补选从开头截取，改关键词不暗中换掉原有选择", () => {
  const n = example();
  const extra = "一".repeat(900);
  const repeated = "TULIP " + "二".repeat(1000) + " ORCHID";
  n.document.pages[0].answer = [repeated, extra, repeated].join("\n\n");
  const hits = retrieve([n], "ORCHID");
  const expand = (p) => pageMaterials([n], {}, hits, p);
  assert.equal(expand(hits[0]).length, 3);
  const [, hit, added] = expand(hits[0]);
  assert.equal(hit, hits[0]);
  assert.ok(hit.clipAt > 640 && hit.text.includes("ORCHID"));
  assert.equal(added.text, clip(extra, 0));
  assert.deepEqual(retainSelection([added, hit], hits, expand), [added, hit]);
  assert.deepEqual(retainSelection([added, hit], hits), [hit]);
  assert.deepEqual(retainSelection([added, hit], retrieve([n], "TULIP")), []);
  assert.deepEqual(retainSelection([hit], [{ ...hit, title: "已改名" }]), []);
  assert.deepEqual(retainSelection([hit], [{ ...hit, part: "已移动" }]), []);
});

test("折叠后续匹配时不隐藏已勾选段，也不重复显示同页补选", () => {
  const [a, b, c, added] = passages(example());
  const hits = [a, b, c];
  assert.deepEqual(visibleMatches(hits, [a, c, added], 1), { rows: [a, c, added], more: true });
  assert.deepEqual(visibleMatches(hits, [a, c, added], 2), { rows: [a, b, c, added], more: false });
  assert.deepEqual(visibleMatches(hits, [a, c], 10), { rows: hits, more: false });
});
