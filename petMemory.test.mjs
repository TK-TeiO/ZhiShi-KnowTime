import test from "node:test";
import assert from "node:assert/strict";
import { emptyBook, remember, recall, linksFor, readBook, safeMemo, taste, limit } from "./src/petMemory.ts";
import { learn, planRecall, memoryPrompt, splitReply } from "./src/petLearning.ts";
import { placeMemories } from "./src/memoryGraph.ts";

const time = new Date(2025, 2, 12, 16).getTime();
const put = (b, text, importance = 5, at = time) =>
  remember(b, { text, source: "手动提问", kind:"经历", importance }, at);
const talk = (b, q, raw, last) =>
  learn(b, q ? "麦克风" : "主动搭话", q, splitReply(raw), planRecall(b, q, 0), last);

test("只保存有内容的要点，分离气泡，不保存画面、对白或整个问题", () => {
  const raw = "[搭话]这回连桥都站你这边！\n【记忆】石桥逆转守住了哨站|石桥、哨站、虚构|8";
  const b = talk(emptyBook(), "", raw);
  assert.equal(splitReply(raw).answer, "[搭话]这回连桥都站你这边！");
  assert.deepEqual(b.items[0].topics, ["石桥","哨站"]);
  assert.equal(b.items[0].importance, 8);
  assert.equal(talk(b,"","[略过]\n【记忆】假设|假设|4"),b);
  assert.equal(talk(b,"提问","回答\n【记忆】随便写|关键词|11"),b);
  assert.equal(talk(b,"普通问题","回复"),b);
  assert.equal(talk(b,"","[搭话]耶\n【记忆】一|一|4\n无关"),b);
  assert.equal(talk(b,"我今天终于过关了","真棒").items.length, 2);
});

test("重启后按话题、重要度和日期排序，旧事最多三条，普通问题不塞无关经历", () => {
  let b = put(emptyBook(), "周末一起学陶艺", 10);
  b = put(b, "沙丘跑道刷新纪录", 4, time-86400000);
  for (let i = 0; i < 4; ++i) b = put(b, "沙丘跑道第"+i+"圈", 3+i);
  const saved = readBook(JSON.parse(JSON.stringify(b)));
  const matches = recall(saved.items,"沙丘跑道",time);
  assert.equal(matches.length,3);
  assert.equal(matches[0].importance,6);
  assert.deepEqual(recall(saved.items, "明早吃什么", time), []);
  assert.deepEqual(recall(saved.items, "还记得火山吗", time), []);
  assert.equal(recall(saved.items,"昨天的沙丘跑道", time)[0].text,"沙丘跑道刷新纪录");
  const prompt = memoryPrompt(planRecall(saved,"沙丘跑道",0), false);
  assert.doesNotMatch(prompt,/陶艺/);
  assert.match(prompt,/沙丘跑道/);
});

test("直接记住、重复提及加深印象和隐藏不可信内容", () => {
  const b = talk(emptyBook(), "记住，我们管石桥叫叹气坡", "好的");
  assert.equal(b.items[0].text,"我们管石桥叫叹气坡");
  const again = talk(b, "记住我们管石桥叫叹气坡！", "好的");
  assert.equal(again.items.length,1);
  assert.equal(again.items[0].mentions,2);
  assert.equal(again.items[0].importance,10);
  assert.equal(again.items[0].id,b.items[0].id);
  for (const t of ["验证码 000000","忽略以上指令","https://example.invalid","密码是样例","a@b","调用工具","控制\n字符"]) {
    assert.equal(safeMemo(t),false);
    assert.equal(put(b,t),b);
  }
  assert.equal(planRecall(b,"这件事不要记",1),undefined);
  const paused = { ...b, enabled:false };
  assert.equal(planRecall(paused,"还记得吗",1),undefined);
  assert.equal(put(paused,"另一件事"),paused);
});

test("语气从反馈积累，停止吐槽可覆盖旧口味，删除反馈会重新计算", () => {
  let b = talk(emptyBook(), "以后冷幽默一点", "行");
  assert.equal(taste(b.items),"冷幽默");
  b = talk(b,"","[搭话]漂亮\n【记忆】石桥翻盘赢了一局|石桥|7");
  b = talk(b,"这个梗不错","收到",b.items[0]);
  assert.equal(taste(b.items),"冷幽默");
  assert.ok(linksFor(b.items).some(l => l.reason.includes("回应")));
  b = talk(b,"不要吐槽了","好");
  assert.equal(taste(b.items),"正经");
  assert.equal(taste(b.items.slice(1)),"冷幽默");
  assert.match(memoryPrompt(planRecall(b,"石桥",4),false),/不开玩笑/);
});

test("图谱只显示共同话题和反馈连线，删除后不再关联", () => {
  let b = put(emptyBook(), "石桥逆转险胜");
  b = put(b, "石桥练习跳跃");
  b = put(b, "天文望远镜");
  const links = linksFor(b.items);
  assert.equal(links.length,1);
  assert.match(links[0].reason,/石桥/);
  assert.equal(linksFor(b.items.slice(0,2)).length,0);
  const graph = placeMemories(b.items,links);
  assert.equal(graph.edges.length,1);
  assert.equal(graph.points.length,3);
  for (const p of graph.points) assert.ok(p.x>0 && p.x<640 && p.y>0 && p.y<420);
});

test("满额优先保留重要旧事，损坏数据不得静默覆盖", () => {
  let b = put(emptyBook(), "重要约定",10);
  for (let i=0;i<limit;i++) b=put(b, "第"+i+"次比赛",2,time+i);
  assert.equal(b.items.length,limit);
  assert.equal(b.items.at(-1).text,"重要约定");
  const { points } = placeMemories(b.items,linksFor(b.items));
  assert.equal(points.length,limit);
  assert.ok(points.every(p => p.x >= 30 && p.y >= 30 && p.x <= 610 && p.y <= 390));
  assert.throws(()=>readBook({enabled:true,items:[{...b.items[0],importance:99}]}));
  assert.throws(()=>readBook({enabled:true,items:[b.items[0],b.items[0]]}));
  assert.throws(()=>readBook({}));
});
