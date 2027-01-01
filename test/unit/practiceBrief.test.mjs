import test from "node:test";
import assert from "node:assert/strict";
import {practiceBrief,reviewQuestion} from "../../src/practiceBrief.ts";
import {masteryRows} from "../../src/mastery.ts";
import {bankRows,questionSetup,problemKey} from "../../src/questionBank.ts";
import {practiceMap,recordTrial,emptyTrial} from "../../src/bookPractice.ts";

const today="2027-02-15";
const q={id:"toast",question:"内部题干",answer:"隐藏答案",number:"1",topic:"折扣",hint:"提示内容"};
const bank={id:"sample",title:"本机题库名",author:"",year:"",edition:1,questions:[q]};
const questions=bankRows([bank]);
let record={noteId:problemKey(bank,q),bookId:"primary",setup:questionSetup(bank,q),attempts:[],total:0,step:0};
for(const [day,cause,rating] of [
  ["2027-01-01","漏减优惠券","需要重练"],["2027-02-02","算错折扣","借助提示"],
  [today,"独立备注","独立完成"],["2027-03-01","未来记录","需要重练"]
])record=recordTrial({...record,draft:{...emptyTrial,work:"私人作答",checked:true,cause}},day,rating);
const journal=practiceMap([record,{...record,bookId:"other",setup:{...record.setup,topic:"其他计划"}}],"primary");
const [row]=masteryRows(questions,journal,today);
const brief=(rows,causes=false,question=reviewQuestion,month="")=>practiceBrief(rows,today,month,question,causes,"当前列表");
test("练习摘要只发送自评和考点，忽略未来及其他计划，不附原题、作答和私有 ID",()=>{
  const {prompt}=brief([row]);
  assert.match(prompt,/全部可见历史 1\/3/);
  assert.match(prompt,/折扣/);
  for(const text of ["内部题干","隐藏答案","私人作答","漏减优惠券","算错折扣","独立备注","其他计划","未来记录","本机题库名",row.id])
    assert.ok(!prompt.includes(text));
});
test("选择历史月份只取当月错因，标明现状与统计口径，早期无错因时不借用其他月份",()=>{
  const {prompt}=brief([row],true,reviewQuestion,"2027-01");
  assert.match(prompt,/漏减优惠券/);
  assert.match(prompt,/待复验/);
  assert.doesNotMatch(prompt,/算错折扣|独立备注|2027-02-02/);
  const earlier={...row,history:row.history.map(t=>t.day==="2027-01-01"?{...t,cause:undefined}:t)};
  assert.doesNotMatch(brief([earlier],true,reviewQuestion,"2027-01").prompt,/漏减优惠券|算错折扣/);
});
test("仅本机、未练、题面已变的记录不进入总数和样例",()=>{
  const restricted=structuredClone(questions);
  restricted[0].note.document.localOnly=true;
  const changed=new Map([[row.id,{...record,setup:{...record.setup,answer:"另一种答案"}}]]);
  const blocked=[...masteryRows(restricted,journal,today),...masteryRows(questions,new Map(),today),...masteryRows(questions,changed,today)];
  assert.equal(brief(blocked).prompt,"");
  assert.equal(brief([row,...blocked]).count,1);
});
test("多题只列 12 例，检查未截短的错因及自定义问题，未勾选不读取错因",()=>{
  const rows=Array.from({length:100},(_,i)=>({...row,id:"q"+i}));
  const {samples,count,prompt}=brief(rows);
  assert.equal(samples.length,12);assert.equal(count,100);
  assert.match(prompt,/全部可见历史 100\/300/);
  const sensitive="密码："+"x".repeat(16);
  const flagged={...row,history:row.history.map(t=>({...t,cause:"内".repeat(100)+sensitive}))};
  assert.ok(brief([flagged]).prompt);
  assert.equal(brief([flagged],true).prompt,"");
  assert.equal(brief([row],false,sensitive).prompt,"");
  assert.equal(brief([row],false,"   ").prompt,"");
});
test("大范围先覆盖不同考点，分组统计覆盖没出现在样例里的题",()=>{
  const rows=Array.from({length:80},(_,i)=>({...row,id:"q"+i}));
  const extra={...row,id:"extra",topic:"配比",group:"b"};
  const {samples,prompt}=brief([...rows,extra]);
  assert.equal(samples.length,12);
  assert.equal(samples[1].id,"extra");
  assert.match(prompt,/"本组题数":80/);
  assert.match(prompt,/配比/);
  assert.match(prompt,new RegExp("全部可见历史 81/243"));
});
