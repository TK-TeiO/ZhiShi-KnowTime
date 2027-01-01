import test from "node:test";
import assert from "node:assert/strict";
import {SessionHistory, spokenText} from "../../src/liveSession.ts";

test("一场内近期发言过期，旧战术仍能按话题找回，换场不延续",()=>{
  let at=0;
  const h=new SessionHistory(()=>at);
  const turn=h.begin("这局打算留闪现给白塔");
  turn.save("好，等到白塔再用。");
  assert.match(h.begin("刚说什么").context,/等到白塔/);
  at+=601000;
  assert.equal(h.view().recent.length,0);
  assert.match(h.begin("白塔怎么打").context,/留闪现/);
  assert.doesNotMatch(h.begin("白塔怎么打").context,/等到白塔/);
  const pending=h.begin("我刚才赢了");
  h.clear();pending.save("好！");
  assert.equal(h.begin("白塔").context,"");
  assert.equal(h.view().events.length,0);
});
test("主动评论、安静观察、隐私、暂停和迟到回调分开处理",()=>{
  const h=new SessionHistory();
  h.begin("").save("[搭话]好险！");
  h.begin("").save("[记下]","白塔首次告破");
  assert.equal(h.view().recent.length,1);
  assert.match(h.begin("白塔").context,/白塔首次告破/);
  const privateTurn=h.begin("不要记这句");
  assert.equal(privateTurn.context,""); privateTurn.save("别存这个");
  h.begin("号码123456789").save("也别存");
  h.begin("").save("[略过]");
  assert.equal(h.view().recent.length,1);
  h.setEnabled(false);h.begin("我要留技能").save("好");h.setEnabled(true);
  assert.equal(h.begin("技能").context,"");
});
test("近期与本场容量和发送量受限，拒绝元数据和敏感内容",()=>{
  const h=new SessionHistory();
  for(let i=0;i<140;i++) h.begin("这局准备去白塔"+i).save("好".repeat(90));
  assert.ok(h.view().recent.length<=48&&h.view().events.length<=80);
  assert.ok(h.begin("白塔").context.length<1200);
  assert.equal(spokenText("[搭话] 这波很稳！"),"这波很稳！");
  for(const text of ["[记下]","[略过]","【记忆】测试","密码是123456","访问 https://example.org","电话12345678901","a".repeat(200)])assert.equal(spokenText(text),"");
});

test("话题切回较早的对话时会找回关键词，同时保留紧邻两轮",()=>{
  let now=0;
  const h=new SessionHistory(()=>++now);
  h.begin("蓝鸟叫什么").save("小青");
  for(const name of ["山","水","花","木","石","云"])h.begin(name).save(name+"的回答");
  const text=h.begin("蓝鸟呢").context;
  assert.match(text,/小青/);assert.match(text,/石的回答/);assert.match(text,/云的回答/);
  assert.doesNotMatch(text,/山的回答/);
});
