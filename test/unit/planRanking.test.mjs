import {test} from "node:test";
import assert from "node:assert/strict";
import {blank} from "../../src/model.ts";
import {planTitle,sharePlan,templatePatch,templateFile} from "../../src/sharedTemplates.ts";
import {fingerprint} from "../../src/resourceFiles.ts";
import {boardKey,boardPrefix,planFingerprint,readBoard,scoreFile,ownScore,parseScore,standings,withPeer,peerLimit} from "../../src/planRanking.ts";

const task=(id,parent,name,target=30)=>({id,parent,name,target,due:"2026-01-04",done:false});
const root=task("p","","虚构训练",90);
const tasks=[root,task("a","p","理解"),task("aa","a","图解"),task("b","p","复习")];
const plan=await planFingerprint(tasks,root.id);
const period={plan,from:"2026-01-01",to:"2026-01-04"};
const self=readBoard(null,period);
const peer=(alias,seconds,member=crypto.randomUUID())=>({alias,seconds,member});
const score=ownScore(period,self.member,"初一",123456);

test("以共享计划本身识别版本，排除其他计划、完成和截止日期，但包含顺序、层级、任务名与时长",async()=>{
  const t=sharePlan(tasks,root,root.name);
  assert.equal(plan,(await fingerprint(templateFile(t))).sha256);
  const many=Array.from({length:3000},(_,i)=>task("another-"+i,"",root.name));
  assert.equal(await planFingerprint([...tasks.map(t=>({...t,done:true,due:""})),...many],"p"),plan);
  assert.notEqual(await planFingerprint([root,tasks[3],tasks[1],tasks[2]],"p"),plan);
  for(const patch of [{target:40},{name:"理解二"},{parent:"p"}]){
    const mod=tasks.map(t=>t.id==="aa"?{...t,...patch}:t);
    assert.notEqual(await planFingerprint(mod,"p"),plan);
  }
  const renamed=tasks.map(t=>t.id==="p"?{...t,name:root.name+"（副本）"}:t);
  assert.notEqual(await planFingerprint(renamed,"p"),plan);
  await assert.rejects(planFingerprint(tasks,"invalid"),/选择一份计划书/);
});

test("多次导入重名副本仍可识别，源计划、同名不同内容、改名和最长标题各自独立",async()=>{
  const source=sharePlan(tasks,root,"甲".repeat(120));
  const d=blank();
  const expected=(await fingerprint(templateFile(source))).sha256;
  d.items.push(task("original","",source.title,5));
  assert.notEqual(await planFingerprint(d.items,"original"),expected);
  for(let i=0;i<11;i++){
    const n=d.items.length;
    Object.assign(d,templatePatch(d,source));
    const added=d.items[n];
    assert.equal(added.name.length,120);
    assert.equal(planTitle(added),source.title);
    assert.equal(await planFingerprint(d.items,added.id),expected);
  }
  const added=d.items.find(t=>t.sharedPlanTitle);
  added.name="新名称";
  assert.equal(planTitle(added),"新名称");
  assert.notEqual(await planFingerprint(d.items,added.id),expected);
});

test("成绩仅带主动选择的别名、参赛码、计划摘要、日期及整数秒，拒绝越界与额外字段",()=>{
  assert.equal(score.seconds,123);
  const text=scoreFile(score);
  assert.deepEqual(Object.keys(JSON.parse(text)).sort(),["alias","format","from","member","plan","seconds","to","version"]);
  assert.doesNotMatch(text,/虚构训练|图解|任务/);
  const file=parseScore(text,period);
  assert.deepEqual(file,{member:self.member,alias:"初一",seconds:123});
  for(const v of [{version:2},{book:"private"},{seconds:4*86400+1},{seconds:0.2},{seconds:-1},
    {alias:"00\n额外信息"},{alias:"12345678"},{alias:"    "},{from:"2026-01-05"},{to:"2026-02-30"},{member:"id"}]){
    assert.throws(()=>parseScore(JSON.stringify({...score,...v}),period));
  }
  assert.throws(()=>parseScore(" ",period));
  assert.throws(()=>parseScore(text+" ".repeat(4096),period));
  assert.throws(()=>parseScore(text,{...period,plan:"f".repeat(64)}),/计划书版本不同/);
  assert.throws(()=>parseScore(text,{...period,from:"2026-01-02"}),/日期不一致/);
});

test("按参赛码去重，允许同名同分、本人并列、更新覆盖、恢复和移除",()=>{
  const a=peer("同学",123),b=peer("同学",120),c=peer("小组",150);
  const first=withPeer(self,a);
  assert.throws(()=>withPeer(first,a),/相同成绩/);
  assert.throws(()=>withPeer(first,parseScore(scoreFile(score),period)),/自己/);
  const board=withPeer(withPeer(first,b),c);
  const restored=readBoard(JSON.stringify(board),period);
  assert.deepEqual(restored,board);
  assert.deepEqual(standings(restored,123456).map(v=>[v.rank,v.difference,v.own]),
    [[1,27,false],[2,0,true],[2,0,false],[4,-3,false]]);
  const updated=withPeer(restored,{...b,alias:"新别名",seconds:145});
  assert.equal(updated.peers.length,3);
  assert.equal(standings(updated,123456)[1].alias,"新别名");
  const reduced={...updated,peers:updated.peers.filter(p=>p.member!==c.member)};
  assert.equal(standings(reduced,123456).length,3);
  assert.throws(()=>readBoard(JSON.stringify({...self,peers:[a,a]}),period));
  assert.throws(()=>readBoard(JSON.stringify({...self,peers:[score]}),period));
  const full={...self,peers:Array.from({length:peerLimit},(_,i)=>peer("同学",i))};
  assert.throws(()=>withPeer(full,a),/最多/);
  assert.equal(withPeer(full,{...full.peers[0],seconds:128}).peers.length,peerLimit);
});

test("不同学习计划、版本与周期的本地对比记录互相隔离",()=>{
  const first=boardKey("abc",period);
  assert.equal(first.startsWith(boardPrefix("a")),false);
  assert.equal(first.startsWith(boardPrefix("abc")),true);
  assert.notEqual(first,boardKey("other",period));
  assert.notEqual(first,boardKey("abc",{...period,plan:"f".repeat(64)}));
  assert.notEqual(first,boardKey("abc",{...period,to:"2026-01-03"}));
});
