import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcile, encodeSync, decodeSync, repoName } from "../../src/noteSync.ts";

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
import { encodeNote, decodeNote, parseBody } from "../../src/noteFormat.ts";
import { collectExcerpts, localOnly, pieceFor, referenceUrl, roundPieces, samePiece } from "../../src/excerpts.ts";
import { copyPieces } from "../../src/excerptPaste.ts";
import { retrieve } from "../../src/knowledgeBase.ts";
import { sharedNotes } from "../../src/learning.ts";
import { matchingNotePages } from "../../src/studyPages.ts";
import { snapshotQueue } from "../../src/snapshotQueue.ts";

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
import { digestPlan, digestIssue, readDigest, appendDigest } from "../../src/digest.ts";
import { packLayout, unpackLayout } from "../../src/noteLayout.ts";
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

import { compileNote, readZS, zsPrompt } from "../../src/noteIntake.ts";
import { combine, historyFrom } from "../../src/historyImport.ts";
import { readHistoryFiles } from "../../src/historyFiles.ts";

const envelope={format:"zhishi-note",version:1,title:"月相",category:["自然","天文"],tags:["月球","月球"]};
const markdown={type:"markdown",content:"月球绕地球运动。"};
const intake=(blocks,extra={})=>readZS(JSON.stringify({...envelope,blocks,...extra}),"ChatGPT 官网");
test("官网整理稿可以按层级归档、离线自测、回放步骤并往返本机格式",()=>{
  const input=intake([markdown,{type:"quiz",question:"何时满月？",answer:"望"},
    {type:"steps",title:"观察",steps:[{label:"第一天",detail:"记录"},{label:"第二天",detail:"比较"}]}]);
  const n=compileNote(input,[],[],"moon",note.day);
  const saved=decodeNote(encodeNote(n),note.day);
  assert.equal(saved.document.section,"自然/天文");
  assert.deepEqual(saved.document.tags,["月球"]);
  assert.deepEqual(saved.document.pages.map(p=>p.excerpt.role),["知识","题目","解答","知识"]);
  assert.equal(parseBody(saved.document.pages[3].answer).clips[0].spec.kind,"steps");
  assert.throws(()=>encodeSync(n.id,n),/仅本机/);
  assert.throws(()=>compileNote(input,[n],[],"other",note.day),/已有/);
});
test("追加须选目标，不丢原始正文、不将计划直接变成任务",()=>{
  const input=intake([markdown],{action:"append"});
  assert.throws(()=>compileNote(input,[note],[],"b",note.day),/指定/);
  const out=compileNote(input,[note],[],"b",note.day,note.id);
  assert.equal(out.text,note.text);
  assert.equal(out.document.pages.length,2);
  assert.equal(out.document.section,note.document.section);
  assert.throws(()=>compileNote(input,[out],[],"b",note.day,note.id),/已经/);
  const plan=JSON.parse(zsPrompt.split("改用 ")[1].split("。tasks")[0]);
  assert.match(readZS("~~~json\n"+JSON.stringify(plan)+"\n~~~","Gemini 官网").plan,/^# .+\n- .+\n  - /);
});
test("不执行官网粘贴程序、不接受未知结构或不完整步骤",()=>{
  for(const bad of [{type:"html"},{type:"steps",steps:[]},{type:"qa"},{type:"markdown",content:42}]){
    assert.throws(()=>intake([bad]));
  }
  assert.throws(()=>intake([markdown],{version:2}));
  const encoded=intake([{type:"markdown",content:"~~~zhishi&#45;app\n<html><body>demo</body></html>\n~~~"}]);
  assert.throws(()=>compileNote(encoded,[],[],"n",note.day),/网页程序/);
  const draft=intake([{type:"markdown",content:"~~~zhishi-app\n{}\n~~~\n![图](https://example.org/a?key=test)"}]);
  assert.doesNotMatch(draft.pieces[0].answer,/zhishi-app|example.org|key=test/);
});
test("ChatGPT 只取当前分支，跳过隐藏、工具、推理和图片定位信息",()=>{
  const node=(parent,role,...parts)=>({parent,message:{author:{role},content:{parts}}});
  const c={title:"光学",current_node:"d",mapping:{
    a:node(null,"system","internal"),b:node("a","user","问题",{content_type:"image_asset_pointer",asset_pointer:"file-id"}),
    old:node("b","assistant","旧答案"),t:node("b","tool","result"),h:node("t","assistant","hidden"),
    r:node("h","assistant","internal"),c:node("r","assistant","第一答"),d:node("c","user","新问题")}};
  c.mapping.h.message.metadata={is_visually_hidden_from_conversation:true};
  c.mapping.r.message.channel="analysis";
  const [row]=historyFrom(JSON.stringify([c])).items;
  assert.equal(row.pieces.length,2);
  assert.equal(row.pieces[0].question,"问题");
  assert.equal(row.pieces[0].answer,"第一答");
  assert.equal(row.pieces[0].missing,true);
  assert.equal(row.pieces[1].excerpt.role,"题目");
  assert.doesNotMatch(JSON.stringify(row),/internal|hidden|file-id|旧答案|result/);
  c.mapping.a.parent="d";
  assert.equal(historyFrom(JSON.stringify(c)).skipped,1);
});
test("Gemini 活动未选时不合并，提问缺失回答时不虚构",()=>{
  const {items,skipped}=historyFrom(JSON.stringify([{title:"Prompted 月相",response:"说明"},{title:"提问了 地球"},{header:"unrelated",title:"other"}]));
  assert.equal(items.length,2);assert.equal(skipped,1);
  assert.equal(items[0].pieces[0].question,"月相");
  assert.equal(items[1].pieces[0].excerpt.role,"题目");
  assert.equal(combine(items).pieces.length,2);
});
test("历史导入拒绝损坏包与超限文件",async()=>{
  const read=async file=>{const all=[];for await(const s of readHistoryFiles([file]))all.push(s);return all};
  assert.deepEqual(await read(new File(["[]"],"history.json")),["[]"]);
  await assert.rejects(read(new File(["bad"],"broken.zip")));
  await assert.rejects(read({name:"history.json",size:65*1024*1024}),/64 MB/);
});

import { quickIntake } from "../../src/quickIntake.ts";
const quickHTML = (html, text = "") => quickIntake(text, html, "Gemini 官网",
  parseHTML("<html><body>" + html + "</body></html>").document.body);

test("收藏官网回答保留 Markdown、公式和来源，按标题与正文打标，重复收藏不再新建", () => {
  const text = "简短说明。\n\n## **TCP** 滑动窗口\n\n传输层协议，窗口大小为 $w$。\n\n~~~js\nconst w = 4;\n~~~";
  const input = quickIntake(text, "<p>排版副本</p>", sourceName);
  assert.equal(input.title, "TCP 滑动窗口");
  assert.ok(input.tags.includes("TCP") && input.tags.includes("计算机网络"));
  assert.equal(input.pieces[0].answer, text);
  const saved = compileNote(input, [], [], "test-copy", note.day);
  assert.equal(saved.document.pages[0].excerpt.source, sourceName);
  assert.ok(localOnly(saved));
  assert.throws(() => compileNote(input, [saved], [], "test-again", note.day), /已有/);
  assert.equal(quickIntake("只选中这一句。", "", "Gemini 官网").title, "只选中这一句。");
  const formula = "面积为 \\(a^2\\)。";
  assert.equal(quickHTML("<p>面积为 a2。</p>", formula).pieces[0].answer, formula);
});

test("富文本收藏保留表格、公式和补图位置，忽略脚本、隐藏内容与远程地址", () => {
  const input = quickHTML('<h2>正方形</h2><script>ignored()</script><p hidden>hidden</p>' +
    '<math><annotation encoding="application/x-tex">a^2</annotation></math>' +
    '<img src="https://example.org/pixel"><table><tr><th>边长</th><th>面积</th></tr>' +
    '<tr><td>2</td><td>4</td></tr></table>');
  const [a, b] = input.pieces;
  assert.equal(input.title, "正方形");
  assert.equal(a.excerpt.source, "Gemini 官网");
  assert.match(a.answer, /\$a\^2\$/);
  assert.equal(a.excerpt.imageAfter, true);
  assert.match(b.answer, /\| 边长 \| 面积 \|\n\| --- \| --- \|\n\| 2 \| 4 \|/);
  assert.doesNotMatch(JSON.stringify(input), /ignored|hidden|example.org/);
});

test("收藏识别知时 JSON，保留追加和计划的预览标记，不执行正文中的指令", () => {
  const raw = JSON.stringify({...envelope, blocks:[markdown], action:"append"});
  const input = quickIntake("~~~json\n" + raw + "\n~~~", "<p>省略</p>", sourceName);
  assert.equal(input.append, true);
  assert.equal(input.category, "自然/天文");
  assert.throws(() => compileNote(input, [], [], "test-append", note.day), /指定/);
  const plan = JSON.stringify({format:"zhishi-plan", version:1, title:"观测", tasks:"- 记下月相"});
  assert.equal(quickHTML('<pre><code class="language-json">' + plan + "</code></pre>").plan, "# 观测\n- 记下月相");
  assert.equal(quickIntake("示例\n" + plan, "", sourceName).plan, undefined);
  assert.throws(() => quickIntake(raw.slice(0, -1), "", sourceName), /完整/);
  assert.equal(quickIntake('{"answer":42}', "", sourceName).pieces[0].answer, '{"answer":42}');
});

test("收藏拒绝空白、纯占位符、超长内容和明显凭据，外部程序只保留为文本", () => {
  for (const empty of ["", "\0 \u200b", "![示意](https://example.org/figure)", "~~~js\n\n~~~"])
    assert.throws(() => quickIntake(empty, "", sourceName), /可收藏/);
  assert.throws(() => quickHTML("<script>ignored()</script><img>"), /可收藏/);
  assert.throws(() => quickIntake("长".repeat(350001), "", sourceName), /分段/);
  const example = "~~~python\ntoken = response.json()\napi_key = os.getenv('DEMO')\n~~~";
  assert.equal(quickIntake(example, "", sourceName).pieces[0].answer, example);
  assert.throws(() => quickIntake("api_key=" + "y".repeat(16), "", sourceName), /密钥/);
  const fake = "sk-" + "x".repeat(30);
  assert.throws(() => quickIntake(fake, "", sourceName), /密钥/);
  assert.throws(() => quickHTML("<p>sk-<span>" + "x".repeat(30) + "</span></p>"), /密钥/);
  const draft = JSON.stringify({...envelope, blocks:[{...markdown, content:fake}]});
  assert.throws(() => quickIntake(draft.replace("sk-", "sk\\u002d"), "", sourceName), /密钥/);
  const input = quickIntake("~~~zhishi-app\n{}\n~~~\nhttps://example.org/docs?q=unused", "", sourceName);
  assert.doesNotMatch(input.pieces[0].answer, /zhishi-app|unused/);
  assert.equal(parseBody(input.pieces[0].answer, true).clips.length, 0);
});

import {collectionSample, filingPrompt, withFiling, filingKey} from "../../src/collectionAI.ts";
import {draftCommand, draftPrompt, draftArguments, draftReceipt} from "../../src/chatNoteDraft.ts";

test("收藏忽略参考网址中的学科、协议和参数，同时保留正文中的协议",()=>{
  for(const link of ["[资料](https://example.org/HTTP?query=TCP)","https://example.org/微积分","HTTP://example.org/HTTPS"]){
    const input=quickIntake("透视线与消失点 "+link,"",sourceName);
    const saved=compileNote(input,[],[],"perspective",note.day);
    assert.equal(saved.document.section,"待整理");
    assert.deepEqual(saved.document.tags,[]);
    assert.doesNotMatch(collectionSample(input),/example\.org|\bhttps?\b/i);
  }
  const current=quickHTML("<h2>微积分</h2><p>HTTPS</p>","素描的方法");
  assert.equal(current.title,"素描的方法");
  assert.deepEqual(current.tags,[]);
  const page=quickIntake("HTTPS 为什么要验证证书？ [资料](https://example.org)","",sourceName);
  assert.ok(page.tags.includes("HTTPS"));
});

test("收藏归档创建全新分区，替换错误标签，同一原文更名后仍去重",()=>{
  const raw="## 月相\n\n月球的亮面为何会变化？ [图](https://example.org/space)";
  const item=quickIntake(raw,"",sourceName);
  const wrong={...item,title:"微积分",tags:["HTTPS"],category:"计算机网络/HTTPS"};
  const json=JSON.stringify({title:"月相成因",category:["天文学","月球"],tags:["月相","月球","月相"],content:"不允许替换"});
  const prompt=filingPrompt(collectionSample(wrong));
  assert.doesNotMatch(prompt,/微积分|example\.org|HTTPS|计算机网络/);
  const input=withFiling(wrong,"~~~json\n"+json+"\n~~~");
  const saved=compileNote(input,[],[],"moon",note.day);
  assert.deepEqual(saved.document.tags,["月相","月球"]);
  assert.equal(saved.document.section,"天文学/月球");
  assert.equal(saved.document.pages[0].answer,item.pieces[0].answer);
  assert.equal(saved.document.title,"月相成因");
  assert.throws(()=>compileNote({...input,title:"月亮"},[saved],[],"another",note.day),/已有/);
  for(const bad of ["{}","not json",json.replace("天文学",".."),json.replace("月球","HTTP"),json.replace("天文学","a/b"),json.replace("月相成因","")])
    assert.throws(()=>withFiling(item,bad));
  const long=quickIntake("开头"+"日".repeat(9000)+"中间"+"星".repeat(9000)+"结尾","",sourceName);
  assert.match(collectionSample(long),/^开头[\s\S]*中间[\s\S]*结尾$/);
});

test("自动归档授权按服务和自定义地址、模型隔离，不把地址留在键名",async()=>{
 const route={provider:"api",model:"demo",endpoint:"https://example.org/chat"};
 const key=await filingKey(route);
 assert.doesNotMatch(key,/example|demo/);
 for(const change of [{model:"second"},{endpoint:"https://example.org/chat2"},{provider:"codex"},{provider:"deepseek"}])
   assert.notEqual(key,await filingKey({...route,...change}));
});

test("内置问答只有显式用户命令可提交单份草稿，且必须使用收件箱回执",()=>{
 for (const command of ["/create_note 记录星空","请调用知时（zhishi）的 create_note 工具","使用 zhishi.create_note 保存"])assert.ok(draftCommand(command));
 for (const question of ["解释 create_note","如何调用知时的 create_note","正文\n/create_note test","/create_note_extra a"])assert.ok(!draftCommand(question));
 assert.match(draftPrompt("观察"),/观察/);
 const args={title:"月亮",category:["天文"],tags:["观察"],blocks:[{type:"qa",question:"甲",answer:"乙"},{type:"qa",question:"丙",answer:"丁"}]};
 assert.deepEqual(draftArguments(JSON.stringify({...args,action:"append",tool:"other",draftId:"fake"})),args);
 assert.throws(()=>draftArguments("{}"));
 assert.throws(()=>draftReceipt({status:"queued",draftId:"fake"}));
 assert.match(draftReceipt({status:"queued",draftId:"a".repeat(32)}),/等待确认/);
});

import { filingCatalog, resolveSection } from "../../src/sectionMatch.ts";

function testFolder(id,section,tags=[]){
  return {id,kind:"知识笔记",day:note.day,text:"旧笔记正文",document:{version:1,title:"旧标题",section,tags,pages:[]}};
}
test("收藏把带宽泛前缀的模型路径落到已有的内存管理，不改原笔记或泄露目录",()=>{
 const shelf=[testFolder("one","操作系统/内存管理"),testFolder("two","隐藏分区/独立笔记")];
 const question=quickIntake("查页表和页内偏移量的关系","",sourceName);
 const text=filingPrompt(collectionSample(question));
 assert.doesNotMatch(text,/旧笔记正文|旧标题|隐藏分区|独立笔记|内存管理/);
 const item=withFiling(question,JSON.stringify({title:"页表与偏移量",category:["计算机科学","操作系统","内存管理"],tags:["页表","偏移量"]}));
 const saved=compileNote(item,shelf,[],"new",note.day);
 assert.equal(saved.document.section,"操作系统/内存管理");
 assert.equal(saved.document.pages[0].answer,question.pieces[0].answer);
 assert.equal(item.category,"计算机科学/操作系统/内存管理");
 const folder=filingCatalog([...shelf,testFolder("three",item.category)]);
 assert.equal(resolveSection(folder,item).section,"操作系统/内存管理");
 assert.equal(resolveSection(filingCatalog([testFolder("three",item.category)]),{...item,category:"操作系统/内存管理"}).section,item.category);
 assert.equal(compileNote({...item,collected:undefined},shelf,[],"explicit",note.day).document.section,item.category);
});

test("同名目录优先按上级消歧，支持已有父分区、规则和手工选定路径",()=>{
 const folders=filingCatalog([testFolder("os","复习/操作系统/内存管理/习题"),testFolder("lang","Java/内存管理"),testFolder("user","我的专题")]);
 const match=(category,tags=[],rules=[])=>resolveSection(folders,{title:"示例",category,tags},rules).section;
 assert.equal(match("计算机/操作系统/内存管理"),"复习/操作系统/内存管理");
 assert.equal(match("内存管理"),"待整理");
 assert.equal(resolveSection(folders,{category:"内存管理",tags:[],title:"Java 的内存管理"}).section,"Java/内存管理");
 const separate=filingCatalog([testFolder("os","操作系统/内存管理"),testFolder("java","编程/Java/类库")]);
 assert.equal(resolveSection(separate,{category:"Java/内存管理",tags:[],title:"垃圾回收"}).section,"编程/Java/内存管理");
 assert.equal(resolveSection(separate,{category:"内存管理/请求分页",tags:[],title:"虚拟页"}).section,"操作系统/内存管理");
 assert.equal(match("内存管理",["Java"]),"Java/内存管理");
 assert.equal(match("操作系统/内存管理",["地址变换"],[{tags:["地址变换"],section:"我的专题"}]),"我的专题");
 assert.equal(match("计算机/操作系统/文件系统"),"复习/操作系统/文件系统");
 assert.equal(match("摄影/自然光"),"摄影/自然光");
 assert.equal(match("操作系统/内存管理/虚拟页"),"复习/操作系统/内存管理");
 assert.equal(match("JAVA/内 存 管 理"),"Java/内存管理");
});

test("相近知识可依据同一目录的历史标签归档，重归档排除自己，失败保底不改动",()=>{
 const source=testFolder("source","光学/拍摄",["光圈","景深"]);
 const correct=testFolder("other","摄影/镜头",["光圈","景深"]);
 const index=filingCatalog([source,correct],"source");
 const request={title:"大光圈",category:"相机/虚化",tags:["光圈","景深"]};
 assert.equal(resolveSection(index,request).section,"摄影/镜头");
 const draft=quickIntake("光圈与景深","",sourceName);
 assert.equal(compileNote({...draft,category:"待整理",tags:[]},[source,correct],[],"pending",note.day).document.section,"待整理");
 assert.equal(resolveSection(index,{...request,tags:[],category:"旅行/路线"}).section,"旅行/路线");
});
