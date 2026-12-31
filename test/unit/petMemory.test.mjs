import test from "node:test";
import assert from "node:assert/strict";
import { emptyBook, remember, recall, linksFor, readBook, safeMemo, taste, limit } from "../../src/petMemory.ts";
import { learn, planRecall, memoryPrompt, splitReply } from "../../src/petLearning.ts";
import { placeMemories } from "../../src/memoryGraph.ts";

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

import { ScreenTalk } from "../../src/screenTalk.ts";
import { landmarks, visualScore, visualMatch, cueMatch } from "../../src/sceneMemory.ts";

function pattern(seed,dx=0,dy=0,light=0,actor=false,zoom=1) {
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const data=new Uint8ClampedArray(4*160*90);
  const box=(x,y,w,h,c)=>{
    for(let j=Math.max(0, Math.round(y));j<Math.min(90,Math.round(y+h));j++)
      for(let i=Math.max(0,Math.round(x));i<Math.min(160,Math.round(x+w));i++)
        data.set([c+light,c*.95+light,200-c*.4+light,255],4*(160*j+i));
  };
  box(0,0,160,90,22);
  for(let i=0;i<56;i++) {
    box(dx+80+(random()*145-80)*zoom,dy+45+(random()*76-45)*zoom,
      (random()*20+4)*zoom,(random()*16+4)*zoom,50+random()*190);
  }
  if(actor)box(72,42,17,37,240);
  box(0,0,160,7,190);
  box(12,2,55,2,65);
  return data;
}

function sceneBook() {
  const samples = [landmarks(pattern(11)),landmarks(pattern(45)),landmarks(pattern(72))];
  const reply = splitReply("[搭话]好险！\n【记忆】钟楼旁的机关门险些合上|钟楼、机关门|7|2|双层钟楼与转动的齿轮门", samples);
  const plan = planRecall(emptyBook(),"",0);
  const book = learn(emptyBook(),"主动搭话","",reply,plan);
  assert.deepEqual(book.items[0].landmark.points,samples[1]);
  return readBook(JSON.parse(JSON.stringify(book)));
}

test("虚构场景更换视角和前景仍可匹配，忽略纯色、不同布局和冲突证据", () => {
  const {items} = sceneBook(), points = items[0].landmark.points;
  for(const [x,y,light,actor,zoom] of [[0,0,0,false,1.1],[4,2,17,true,1.05],[-3,2,0,true,1]]) {
    const frame = landmarks(pattern(45,x,y,light,actor,zoom));
    assert.equal(visualMatch(items,frame),items[0].id);
    assert.equal(visualMatch([...items,{...items[0],id:"ambiguous"}],frame),undefined);
  }
  assert.equal(visualScore(points,landmarks(pattern(22))),0);
  assert.deepEqual(landmarks(new Uint8ClampedArray(160*90*4)),[]);
  assert.equal(visualMatch([],points),undefined);
  assert.equal(visualMatch(items,[]),undefined);
});

test("提取有边界的情境提示，不记录略过内容，不把位置数据发送给模型", () => {
  const {items} = sceneBook();
  const hints = splitReply("[略过]\n【线索】钟楼、齿轮门");
  assert.equal(hints.answer,"[略过]");
  assert.equal(cueMatch(items,hints.cues),items[0].id);
  assert.equal(cueMatch(items,["钟楼","双层钟楼"]),undefined);
  assert.equal(cueMatch(items,["钟楼","游艇"]),undefined);
  assert.equal(cueMatch([...items,...items],hints.cues),undefined);
  assert.equal(splitReply("[略过]\n【线索】验证码、私信").cues,undefined);
  const plan={items,tone:"温和",epoch:0,revisit:true};
  const prompt=memoryPrompt(plan,true);
  assert.match(prompt,/双层钟楼/);
  assert.ok(!prompt.includes(String(items[0].landmark.points[1])));
  const book={items,enabled:true};
  assert.equal(learn(book,"主动搭话","",hints,plan),book);
  assert.equal(learn(book,"主动搭话","",splitReply("[搭话]又来了\n【记忆】重复的旧事|旧事|9"),plan),book);
  assert.equal(splitReply("[搭话]嗯\n【记忆】新的转折|转折|6|4|有隐约的光", [[]]).fact.landmark,undefined);
});

function watcher(reply) {
  let now=0, book={...sceneBook(),epoch:1};
  const requests=[], shown=[];
  const talk = new ScreenTalk({
    images:true, issue:"", sceneBook:()=>book,
    async ask(input) {
      requests.push(input);
      return reply(input);
    }
  },text=>shown.push(text),()=>now);
  talk.enable(true);
  const tick=async seed=>{
    now+=500;
    return talk.tick({time:now,jpeg:"fixture"},pattern(seed),async()=>"data:image/png;base64,fixture");
  };
  return {tick,requests,shown,talk,remove(){book={epoch:2,items:[]}}};
}
test("重开后没有画面突变也能主动联想，停留不反复提，暂停及删除后不触发",async()=>{
  const {tick,requests,shown,talk,remove}=watcher(()=>({text:"[搭话]这回给门留几秒？",accept(){}}));
  talk.hold("pet",true);
  for(let i=0;i<5;i++) await tick(45);
  assert.equal(requests.length,0);
  talk.hold("pet",false);
  for(let i=0;i<145;i++) await tick(45);
  assert.equal(requests.length,1);
  assert.ok(requests[0].scene.target);
  assert.equal(requests[0].question,"");
  assert.deepEqual(shown,["这回给门留几秒？"]);
  remove();
  for(let i=0;i<6;i++) await tick(45);
  assert.equal(requests.length,1);
});
test("换角度后先用观察词找候选，再由模型判断，略过不发言",async()=>{
  const {tick,requests,shown}=watcher(()=>({text:"[略过]",cues:["机关门","钟楼"],accept(){assert.fail()}}));
  for(let i=0;i<6;i++) await tick(22);
  for(let i=0;i<26;i++) await tick(23);
  assert.equal(requests.length,2);
  assert.equal(requests[0].scene.target,undefined);
  assert.ok(requests[1].scene.target);
  assert.deepEqual(shown,[]);
});
test("等待模型时撤销记忆，作废迟到的联想",async()=>{
  let deliver;
  const {tick,requests,shown,remove}=watcher(()=>new Promise(resolve=>{deliver=resolve}));
  await tick(45);await tick(45);
  const pending=tick(45);
  await Promise.resolve();
  assert.equal(requests.length,1);
  remove();
  deliver({text:"[搭话]迟到",accept(){assert.fail()}});
  await pending;
  assert.deepEqual(shown,[]);
});

test("安静保存和搭话分开决策，只接收通过校验的独立经历", () => {
  const b = emptyBook(), plan = planRecall(b,"",0);
  const decide = (raw,book=b) => learn(book,"安静观察","",splitReply(raw),plan);
  const fact="【记忆】计时结束前拼好了最后一块|计时、拼好|7";
  assert.match(memoryPrompt(plan,true),/只写\[记下\]/);
  assert.match(memoryPrompt(plan,true,true),/全程不搭话/);
  const result = decide("[记下]\n"+fact);
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].source,"安静观察");
  assert.equal(result.items[0].kind,"经历");
  assert.equal(result.items[0].tone,undefined);
  assert.equal(taste(result.items),taste(b.items));
  assert.equal(decide("[记下]\n"+fact,result),result);
  for(const bad of ["[略过]\n"+fact,"[搭话]你好\n"+fact,"[记下]随便\n"+fact,"[记下]",
      "[记下]\n【记忆】验证码 300211|无效|6","[记下]\n【记忆】无|无|3",
      "[记下]\n"+fact+"\n【线索】多余信息","[记下]\n"+fact+"\n"+fact])
    assert.equal(decide(bad),b);
  const paused = {...b,enabled:false};
  assert.equal(decide("[记下]\n"+fact,paused),paused);
  assert.equal(learn(b,"主动搭话","",splitReply("[记下]\n"+fact),plan),b);
});

test("当时不出声的经历，重开后可在没有提问时联想并接话",async()=>{
  let book=emptyBook(), now=0;
  const calls=[], shown=[];
  const service={
    images:true,issue:"",sceneBook:()=>({epoch:0,items:book.items}),
    async ask(input) {
      calls.push(input);
      if (input.scene.target)
        return { text:"[搭话]这个机关又出现了！",accept(){} };
      const reply=splitReply("[记下]\n【记忆】转盘正好停在缺口前|转盘、缺口|8|1|双环下方带有白色缺口",
        input.scene.samples);
      return { text:reply.answer,accept() {
        book=learn(book,"安静观察","",reply,planRecall(book,"",0));
      }};
    },
  };
  const create=()=>new ScreenTalk(service,t=>shown.push(t),()=>now);
  let talk=create();
  const tick=async seed=>{
    now+=500;
    await talk.tick({time:now,jpeg:"local"},pattern(seed),async()=>"data:image/png;base64,fixture");
  };
  talk.enable(true);
  for(let i=0;i<6;i++)await tick(45);
  for(let i=0;i<4;i++)await tick(77);
  assert.equal(calls.length,1);
  assert.equal(book.items.length,1);
  assert.deepEqual(shown,[]);
  assert.deepEqual(book.items[0].landmark.points,landmarks(pattern(45)));
  talk.enable(false);
  book=readBook(JSON.parse(JSON.stringify(book)));
  talk=create();talk.enable(true);
  for(let i=0;i<6;i++)await tick(45);
  assert.equal(calls.length,2);
  assert.equal(calls[1].scene.target,book.items[0].id);
  assert.equal(calls[1].question,"");
  assert.deepEqual(shown,["这个机关又出现了！"]);
});

test("静默记住后停在原处不追着说，离开再回来可在同一次共享中接话",async()=>{
  let book=emptyBook(), now=0;
  const shown=[];
  const talk=new ScreenTalk({
    images:true,issue:"",sceneBook:()=>({epoch:0,items:book.items}),
    async ask(input) {
      if (input.scene.target) return {text:"[搭话]绕了一圈又见面了。",accept(){}};
      if (book.items.length) return {text:"[略过]",accept(){assert.fail()}};
      assert.equal(input.silentOnly,true);
      const reply=splitReply("[记下]\n【记忆】实验台旁的闸门打开了|实验台、闸门|7|"+
        input.count+"|实验台旁边的两道闸门",input.scene.samples);
      return {text:reply.answer,accept(){
        book=learn(book,"安静观察","",reply,planRecall(book,"",0));
      }};
    }
  },text=>shown.push(text),()=>now);
  const stay=async(seed,n)=>{
    for(let i=0;i<n;i++){
      now+=500;
      await talk.tick({time:now,jpeg:"local"},pattern(seed),async()=>"data:image/png;base64,fixture");
    }
  };
  talk.enable(true,true);
  await stay(22,6);
  await stay(45,4);
  assert.equal(book.items.length,1);
  talk.enable(true);
  await stay(45,25);
  assert.deepEqual(shown,[]);
  await stay(22,24);
  await stay(45,18);
  assert.deepEqual(shown,["绕了一圈又见面了。"]);
});

test("只观察时不为旧事发图，不允许模型自行开口，停用记忆即不再观察",async()=>{
  let count=0;
  const {tick,requests,shown,talk}=watcher(()=>({
    text:"[搭话]不该显示",accept(){count++;}
  }));
  talk.enable(true,true);
  for(let i=0;i<8;i++)await tick(45);
  assert.equal(requests.length,0);
  for(let i=0;i<4;i++)await tick(81);
  assert.equal(requests.length,1);
  assert.equal(requests[0].silentOnly,true);
  assert.deepEqual(shown,[]);
  assert.equal(count,0);
  const off=new ScreenTalk({images:true,issue:"",ask(){count++;}},()=>{},()=>0);
  off.enable(true,true);
  for(const i of [1,1,1,1,1,2,2,2])
    await off.tick({time:i,jpeg:"local"},pattern(i),async()=>{count++;return "";});
  assert.equal(count,0);
});

test("从主动搭话切到安静观察时，旧请求不能弹气泡或写记忆",async()=>{
  let deliver,accepted=0;
  const {tick,requests,shown,talk}=watcher(()=>new Promise(resolve=>{deliver=resolve}));
  await tick(45);await tick(45);
  const pending=tick(45);
  await Promise.resolve();
  assert.equal(requests.length,1);
  talk.enable(true,true);
  deliver({text:"[记下]",accept(){accepted++;}});
  await pending;
  assert.equal(accepted,0);
  assert.deepEqual(shown,[]);
});
