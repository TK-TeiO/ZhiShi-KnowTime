import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verify, revise } from "../../community/catalog.mjs";
import { parseCatalog, parseSubmission, validateUrl } from "../../community/schema.ts";
import { bankFile } from "../../src/questionBank.ts";
import { templateFile } from "../../src/sharedTemplates.ts";

const title = "自编示例";
const plan = { format: "zhishi-template", version: 1, kind: "plan", title,
  target: 45, rows: [{ level: 0, name: "整理练习", target: 45 }] };
const note = { format: "zhishi-template", version: 1, kind: "note", title,
  text: "复习前先回想上次的解法。", pictures: [] };
const bank = { id: "example", title, year: "", author: "", edition: 1,
  questions: [{ id: "q", number: "1", topic: "加法", question: "1+2", hint: "", answer: "3", points: 2 }] };
const empty = JSON.stringify({ format: "zhishi-catalog", version: 1, items: [] });
const submission = (kind, ext, raw) => ({
  kind, title, author: "整理组", license: "自编，允许分享", description: "虚构资料", version: "1",
  url: "https://example.org/resource." + ext, bytes: Buffer.byteLength(raw),
  sha256: createHash("sha256").update(raw).digest("hex"),
});
const sample = submission("note", "znote", templateFile(note));

test("只接受符合投稿类型的直链和完整字段", () => {
  validateUrl("https://example.org/目录.json", ".json");
  for (const url of [
    "https://localhost/a.json", "https://127.1/a.json", "https://[::1]/a.json",
    "https://example.org:443/a.json", "https://user:@example.org/a.json",
    "http://example.org/a.json", "https://example.org/a.json?", "https://example.org/a.json#tag",
    "https://example.org/\na.json", "https://example.org/a.html", "https://example.org/a\\b.json",
  ]) assert.throws(() => validateUrl(url, ".json"));
  for (const change of [
    { kind: "plan" }, { private: "extra" }, { license: undefined }, { version: 1 }, { bytes: 0 },
    { bytes: 16 * 1024 * 1024 + 1 }, { sha256: "short" }, { author: "  " }, { title: "1\u202e2" },
  ]) assert.throws(() => parseSubmission(JSON.stringify({ ...sample, ...change })));
  assert.throws(() => parseSubmission(" ".repeat(16384) + JSON.stringify(sample)));
  assert.throws(() => parseCatalog(" ".repeat(2 * 1024 * 1024) + empty));
});

test("三类作者成品均可核验，多个版本按完整摘要下架", async () => {
  let raw = empty;
  for (const [kind, ext, file] of [
    ["bank", "zqb", bankFile(bank)], ["plan", "zplan", templateFile(plan)], ["note", "znote", templateFile(note)],
  ]) {
    const item = parseSubmission(JSON.stringify(submission(kind, ext, file)));
    await verify(item, Buffer.from(file));
    raw = revise(raw, item);
  }
  assert.deepEqual(parseCatalog(raw).map(x => x.kind), ["bank", "plan", "note"]);
  const removed = revise(raw, sample.sha256);
  assert.deepEqual(parseCatalog(removed).map(x => x.kind), ["bank", "plan"]);
  assert.throws(() => revise(removed, sample.sha256));
  assert.throws(() => revise(raw, sample.sha256.slice(0, 8)));
});

test("拒绝重复、私有字段、摘要错配、标题或类型不符", async () => {
  const raw = revise(empty, sample);
  assert.throws(() => revise(raw, { ...sample, url: "https://example.org/duplicate.znote" }));
  assert.throws(() => revise(raw, { ...sample, sha256: "a".repeat(64) }));
  const file = Buffer.from(templateFile(note));
  await assert.rejects(verify({ ...sample, bytes: sample.bytes - 1 }, file));
  await assert.rejects(verify({ ...sample, sha256: "a".repeat(64) }, file));
  await assert.rejects(verify({ ...sample, title: "另一篇" }, file));
  await assert.rejects(verify({ ...sample, kind: "plan" }, file));
  const extra = JSON.stringify({ ...JSON.parse(bankFile(bank)), previous: bank });
  await assert.rejects(verify(submission("bank", "zqb", extra), Buffer.from(extra)));
});
