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
import { parseHTML } from "linkedom";
import { encodeNote, decodeNote, parseBody } from "./src/noteFormat.ts";
import { collectExcerpts, localOnly, pieceFor, referenceUrl, roundPieces, samePiece } from "./src/excerpts.ts";
import { copyPieces } from "./src/excerptPaste.ts";
import { retrieve } from "./src/knowledgeBase.ts";
import { sharedNotes } from "./src/learning.ts";
import { matchingNotePages } from "./src/studyPages.ts";
import { snapshotQueue } from "./src/snapshotQueue.ts";

const sourceName = "ChatGPT 官网";
const pasted = (html) => copyPieces("", html, sourceName,
  parseHTML("<html><body>" + html + "</body></html>").document.body);
const savedPiece = (pieces, base) => collectExcerpts(pieces, base, "local-only", note.day, "");
const stage = () => {
  const item = pieceFor("## 观察图像\n\n相同间距，振幅不同。", sourceName);
  item.excerpt.comment = "留意起点";
  item.excerpt.url = "https://example.org/demo?test=private#old";
  return item;
};
test("excerpt clipboard keeps tables, formulas and code without loading web images or scripts", () => {
  const [p,after] = pasted('<h2>图表</h2><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>' +
    '<span class="katex"><math><annotation encoding="application/x-tex">x^2</annotation></math><span>repeat</span></span>' +
    '<script>ignored()</script><div hidden>hidden</div><img src="https://example.org/picture">' +
    '<pre><code class="language-js">const n = 2;</code></pre>');
  assert.match(p.answer, /## 图表/);
  assert.match(p.answer, /\| A \| B \|\n\| --- \| --- \|\n\| 1 \| 2 \|/);
  assert.match(p.answer, /\$x\^2\$/);
  assert.match(after.answer, /~~~js\nconst n = 2;/);
  assert.doesNotMatch(p.answer + after.answer, /ignored|hidden|example.org|repeat/);
  assert.equal(p.missing, true);
});
test("web excerpts cannot opt into runnable program fences or save sensitive link parameters", () => {
  const p = copyPieces("~~~zhishi-app\n{}\n~~~\nhttps://example.org/test?omit=private", "",sourceName)[0];
  assert.match(p.answer,/~~~text/);
  assert.equal(parseBody(p.answer).clips.length, 0);
  assert.doesNotMatch(p.answer, /private/);
  for (const link of ["file:///local", "javascript:bad()", "http://example.org", "https://example.org/login", "https://example.org/callback?q=1"])
    assert.equal(referenceUrl(link),"");
  assert.throws(()=>savedPiece([{...p,excerpt:{...p.excerpt,url:"file:///local"}}]));
});
test("same text from Gemini and ChatGPT keeps both sources in a local note", () => {
  const a = pieceFor("观察波形", sourceName);
  const b = copyPieces(a.answer, "", "Gemini 官网")[0];
  assert.ok(!samePiece(a,b));
  assert.ok(samePiece(b, pieceFor(a.answer,"Gemini 官网")));
  const noteWithSources = decodeNote(encodeNote(savedPiece([a,b])), note.day);
  assert.deepEqual(noteWithSources.document.pages.map(p=>p.excerpt.source),[sourceName,"Gemini 官网"]);
  assert.ok(localOnly(noteWithSources));
  assert.throws(() => encodeSync(noteWithSources.id,noteWithSources));
});
test("new excerpts preserve order, annotations, clean URLs, and local-only scope through zsn and backup", () => {
  const item = stage();
  const disabled = {...pieceFor("排除这项", sourceName), checked:false};
  assert.ok(samePiece(item, pieceFor(item.answer, sourceName)));
  const result = savedPiece([item,disabled,pieceFor("第二项","我的理解")]);
  const zsn = encodeNote(result);
  assert.equal(JSON.parse(zsn).version,4);
  assert.doesNotMatch(zsn,/排除这项|private|#old/);
  const decoded = decodeNote(zsn,note.day);
  for(const n of [result,decoded,JSON.parse(JSON.stringify(result))]) {
    assert.ok(localOnly(n));
    assert.equal(n.document.pages.length,2);
    assert.equal(n.document.pages[0].excerpt.url,"https://example.org/demo");
    assert.equal(n.document.pages[1].excerpt.source,"我的理解");
    assert.deepEqual([...matchingNotePages(n,"留意起点")],[0]);
    assert.deepEqual(sharedNotes([n],[note.day]),[]);
    assert.deepEqual(retrieve([n],"振幅",{note:n.id}),[]);
  }
  assert.throws(()=>encodeSync(result.id,result));
  assert.throws(()=>decodeNote(zsn.replace('"version":4','"version":3'),note.day));
});
test("append is immutable and preserves previous note, navigation, self-test and remote state", async () => {
  const value = savedPiece([stage()], {...note,question:"原来的自测"});
  assert.equal(value.question,"原来的自测");
  assert.equal(value.text,note.text);
  assert.equal(value.document.pages[0],note.document.pages[0]);
  assert.equal(value.document.links,note.document.links);
  assert.equal(note.document.pages.length,1);
  const {base}=await first();
  for (const remoteFiles of [{},{"n-1":"old"},{"n-1":"updated"},{"n-1":"deleted"}]) {
    const a=await reconcile([value],base,remoteFiles,never);
    assert.deepEqual(a.base,base);
    assert.equal(a.notes[0],value);
    assert.deepEqual(a.push,[]);
    const b=await reconcile([],base,remoteFiles,never,[note.id]);
    assert.deepEqual(b.push,[]);
    assert.deepEqual(b.notes,[]);
  }
  const other={...note,id:"sync-ok"};
  assert.deepEqual((await reconcile([value,other],{},{},never)).push.map(x=>x.id),["sync-ok"]);
});
test("capture specific answer pairs with pictures and mark unavailable originals", () => {
  const messages = [{role:"user",text:"题一",imageAttached:true},{role:"assistant",text:"解释一"},
    {role:"user",text:"题二",imageAttached:true},{role:"assistant",text:"解释二"}];
  const photo=m=>m===messages[0]?"image":undefined;
  const all=roundPieces(messages,photo);
  assert.equal(all[0].picture,"image");
  assert.equal(all[1].missing,true);
  const single=roundPieces(messages,photo,3);
  assert.equal(single.length,1);
  assert.equal(single[0].question,"题二");
  assert.equal(single[0].answer,"解释二");
});
test("failed snapshot resumes on an explicit retry, once with the latest state", async () => {
  const writes=[];
  const queue=snapshotQueue(async s=>{if(!s.ok)throw Error();writes.push(s)},()=>{},()=>{});
  queue.push({ok:false});
  await queue.pending;
  assert.equal(queue.blocked,true);
  queue.retry({ok:true,count:1});
  queue.retry({ok:true,count:2});
  await queue.pending;
  assert.deepEqual(writes,[{ok:true,count:1}]);
  assert.equal(queue.blocked,false);
});
test("multiple untrusted images retain their positions and external addresses stay out", () => {
  const html="<p>alpha</p><img src='https://example.org/a'><p>beta</p><img src='https://example.org/b'><p>gamma</p>";
  const pieces=copyPieces("",html,sourceName,parseHTML("<html><body>"+html+"</body></html>").document.body);
  assert.deepEqual(pieces.map(x=>x.answer),["alpha","beta","gamma"]);
  assert.deepEqual(pieces.map(x=>!!x.missing),[true,true,false]);
  assert.deepEqual(pieces.map(x=>!!x.excerpt.imageAfter),[true,true,false]);
  assert.doesNotMatch(encodeNote(savedPiece(pieces)),/example.org/);
});
import { digestPlan, digestIssue, readDigest, appendDigest } from "./src/digest.ts";
import { packLayout, unpackLayout } from "./src/noteLayout.ts";
test("digest uses only reviewed text, optional comments and stable local source numbers", () => {
  const hidden = {...pieceFor("未勾选", sourceName), checked:false};
  const source = stage();
  const image = pieceFor("", sourceName, "mock-pixels");
  const items = [hidden, image, source, pieceFor("访谈 https://example.org/outline", sourceName)];
  const plan = digestPlan(items);
  assert.deepEqual(plan.rows.map(x=>x.id),[2,3]);
  assert.deepEqual(JSON.parse(plan.prompt.split("\n").at(-1)), JSON.parse(JSON.stringify(plan.rows)));
  assert.doesNotMatch(plan.prompt,/未勾选|mock-pixels|private|example.org|留意起点/);
  assert.match(digestPlan(items,true).prompt,/留意起点/);
  assert.equal(digestPlan([image]).prompt, "");
  assert.equal(digestPlan([pieceFor("图".repeat(52000),sourceName)]).prompt,"");
});
test("knowledge base question pairs stay local even when collecting a full chat", () => {
  const pieces = roundPieces([
    {role:"user",text:"私有甲",viaNotes:true},{role:"assistant",text:"私有乙"},
    {role:"user",text:"私有丙"},{role:"assistant",text:"私有丁",evidence:{refs:[]}},
    {role:"user",text:"测试问题"},{role:"assistant",text:"普通回答"},
  ],()=>undefined);
  const plan=digestPlan(pieces,true);
  assert.doesNotMatch(plan.prompt,/私有/);
  assert.deepEqual(plan.rows.map(x=>x.id),[3]);
  assert.match(plan.prompt,/普通回答/);
  assert.equal(savedPiece(pieces).document.pages.length,3);
});
test("draft requires verifiable source markers in prose, not in samples or math", () => {
  const original = "# 观察记录\n\n结论【摘录3】。";
  assert.deepEqual(readDigest(original),{title:"观察记录",text:"结论【摘录3】。"});
  assert.equal(digestIssue("结论【摘录3】。数组 [2]。",[3]),"");
  for (const text of ["", "无出处", "结论【摘录1】", "~~~txt\n【摘录3】\n~~~",
      "$x=【摘录3】$", "【摘录3】\n~~~zhishi-app\n{}\n~~~"]) {
    assert.ok(digestIssue(text,[3]));
  }
  assert.throws(()=>readDigest("# 空稿"));
});
test("appended digests preserve columns, note IDs, local files and prior citations", () => {
  const old = [{id:"intro",lane:0,source:"旧稿【摘录1】"},{id:"example",lane:1,source:"例题"}];
  const a = packLayout(old,[1.2,0.8]);
  const b = appendDigest(a.text,a.layout,1,{text:"新结论【摘录2】",refs:[2]});
  const cells = unpackLayout(b.text,b.layout);
  assert.deepEqual(cells.slice(0,2),old);
  assert.equal(cells.at(-1).source,"新结论【摘录3】");
  assert.equal(cells.at(-1).lane,1);
  const n=savedPiece([stage(),pieceFor("示例一",sourceName),pieceFor("示例二",sourceName)],note);
  n.text=b.text;n.document.layout=b.layout;
  const result=decodeNote(encodeNote(n),n.day);
  assert.deepEqual(result.document.layout.widths,[1.2,0.8]);
  assert.equal(result.text,b.text);
  assert.equal(result.document.pages.length,4);
  assert.ok(localOnly(result));
});
test("consecutive frame groups remain separate across saves and .zsn export",()=>{
  const frames=["起点","终点"].map(s=>pieceFor(s,sourceName,"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwC"));
  for(const p of frames)p.excerpt.role="演示";
  const first=savedPiece(frames);
  const second=savedPiece(frames,first);
  const pages=decodeNote(encodeNote(second),second.day).document.pages;
  const groups=pages.map(p=>p.excerpt.series);
  assert.ok(groups[0] && groups[2]);
  assert.equal(groups[0],groups[1]);assert.equal(groups[2],groups[3]);
  assert.notEqual(groups[1],groups[2]);
});
