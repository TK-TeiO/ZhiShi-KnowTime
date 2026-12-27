import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcile, encodeSync, decodeSync, repoName } from "./src/noteSync.ts";

const note = {
  id: "n-1", day: "2026-12-12", kind: "知识笔记", text: "笔记原稿",
  source: { threadId: "private-origin", messageIndex: 1 },
  document: {
    version: 1, title: "示例", section: "演示/物理",
    pages: [{question: "速度", answer: "路程与时间", originId: "local-origin"}],
    links: [{from: -1, noteId: "n-1", page: 0}],
  },
};
const journal = { id: "other", kind: "每日总结", text: "excluded" };
const remote = { ...note, text: "另一台电脑" };
const local = { ...note, text: "本机更新" };
const never = () => assert.fail("unexpected read");
const incoming = (n) => async () => encodeSync(note.id, n);
const first = () => reconcile([], {}, { "n-1": "old" }, incoming(note));

test("accept only repository home addresses", () => {
  for (const input of ["a/b", "https://github.com/a/b.git", "https://github.com/a/b/"])
    assert.equal(repoName(input), "a/b");
  for (const input of ["https://example.org/a/b", "a/b?token", "a/..", "a/b/main"])
    assert.throws(() => repoName(input));
});
test("portable notes keep links without private conversation metadata", () => {
  const raw = encodeSync(note.id, note);
  assert.doesNotMatch(raw, /private-origin|local-origin/);
  const n = decodeSync(note.id, raw);
  assert.deepEqual(n.document.links, note.document.links);
  assert.equal(encodeSync(n.id, n), raw);
  assert.equal(decodeSync(note.id, raw, note).source, note.source);
  assert.throws(() => encodeSync(journal.id, journal));
  assert.throws(() => decodeSync("other", raw));
});
test("empty repository only receives saved knowledge notes", async () => {
  const r = await reconcile([journal, note], {}, {}, never);
  assert.deepEqual(r.push.map((job) => job.note), [note]);
  assert.equal(r.push[0].previous, undefined);
  const roundtrip = await first();
  assert.equal(roundtrip.notes[0].text, note.text);
  assert.equal(roundtrip.push.length, 0);
});
test("unchanged versions require no download or upload, retry after lost acknowledgement is idempotent", async () => {
  const r = await first();
  const unchanged = await reconcile(r.notes, r.base, {"n-1":"old"}, never);
  assert.equal(unchanged.notes, r.notes);
  assert.equal(unchanged.push.length, 0);
  const retry = await reconcile([local], r.base, {"n-1":"new"}, incoming(local));
  assert.equal(retry.push.length + retry.conflicts, 0);
});
test("offline and remote edits propagate in both directions", async () => {
  const {base} = await first();
  const up = await reconcile([local], base, {"n-1":"old"}, never);
  assert.equal(up.push[0].previous, "old");
  const down = await reconcile([journal, note], base, {"n-1":"new"}, incoming(remote));
  assert.equal(down.notes[1].text, remote.text);
  assert.equal(down.notes[0], journal);
  assert.equal(down.notes[1].source, note.source);
});
test("concurrent edits preserve both copies and redirect self links", async () => {
  const {base} = await first();
  const r = await reconcile([local], base, {"n-1":"new"}, incoming(remote));
  assert.equal(r.conflicts, 1);
  assert.deepEqual(r.notes.map((n) => n.text), [local.text,remote.text]);
  assert.equal(r.notes[0].document.links[0].noteId, r.notes[0].id);
  assert.notEqual(r.push[0].id, note.id);
  assert.equal(r.push.length, 1);
});
test("explicit deletion propagates, editing wins over concurrent deletion and undo restores", async () => {
  const {base} = await first();
  const down = await reconcile([note], base, {"n-1":"gone"}, incoming());
  assert.equal(down.notes.length, 0);
  const up = await reconcile([], base, {"n-1":"old"}, never);
  assert.equal(up.push[0].digest, "deleted");
  const undo = await reconcile([note], down.base, {"n-1":"gone"}, never);
  assert.equal(undo.push[0].previous, "gone");
  const keep = await reconcile([local], base, {"n-1":"gone"}, incoming());
  assert.equal(keep.notes[0].text, local.text);
  const recover = await reconcile([], base, {"n-1":"changed"}, incoming(remote));
  assert.equal(recover.notes[0].text, remote.text);
});
test("missing files, malformed remote data and identity collisions stop the merge", async () => {
  const {base} = await first();
  await assert.rejects(reconcile([note], base, {}, never));
  await assert.rejects(reconcile([note], base, {"n-1":"bad"}, async () => "{}"));
  await assert.rejects(reconcile([journal], {}, {other:"bad"}, never));
});
