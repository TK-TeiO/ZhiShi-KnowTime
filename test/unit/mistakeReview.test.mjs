import test from "node:test";
import assert from "node:assert/strict";
import {masteryRows,monthly,practiceBatch} from "../../src/mastery.ts";
import {mistakesOf,reviewList} from "../../src/mistakeReview.ts";
import {bankRows,problemKey,questionSetup} from "../../src/questionBank.ts";
import {emptyTrial,recordTrial} from "../../src/bookPractice.ts";

const today="2027-02-01";
const bank={id:"milk",title:"自编练习",year:"",edition:1,questions:[]};
const journal=new Map();
function add(question,attempts,draft=false){
  const id=String(bank.questions.length+1);
  const q={id,number:id,question,topic:"烘焙",answer:"略",hint:""};
  bank.questions.push(q);
  const noteId=problemKey(bank,q);
  let record={noteId,bookId:"base",setup:questionSetup(bank,q),attempts:[],total:0,step:0};
  for(const [day,rating,cause=""] of attempts){
    const work={...emptyTrial,work:"答案",checked:true,cause};
    record=recordTrial({...record,draft:work},day,rating);
  }
  if(draft)record.draft=emptyTrial;
  journal.set(noteId,record);
  return noteId;
}
const a=add("牛奶",[
  ["2026-12-31","需要重练","忘了减去杯重"],
  ["2026-12-31","借助提示","单位换算"],
  ["2027-01-05","需要重练","漏写小数点"],
  ["2027-01-06","独立完成","独立时的笔记"],
  ["2027-02-01","独立完成"]
]);
const b=add("面团",[["2026-12-21","借助提示"],["2026-12-21","独立完成"]]);
const c=add("巧克力",[["2027-01-31","借助提示"]],true);
const d=add("只错过一次",[["2026-12-02","需要重练","已经过期的原文"],
  ...Array.from({length:10},()=>["2027-01-31","独立完成"])]);
add("未来",[["2027-02-02","借助提示"]]);
const rows=masteryRows(bankRows([bank]),journal,today);
const view=(month="",phase="",term="",mode="历史错题")=>reviewList(rows,today,mode,month,phase,term);
const ids=result=>result.candidates.map(r=>r.id);
test("当月按题去重，当前掌握度跨月更新，同日重试只进待复验",()=>{
  const stats=monthly(rows,today);
  const december=stats.months.find(m=>m.month==="2026-12");
  assert.equal(december.total-december.alone,4);
  assert.deepEqual([...december.missed],[a,b,d]);
  assert.deepEqual(view("2026-12").counts,{待巩固:0,待复验:2,连续独立:1});
  assert.deepEqual(ids(view("2026-12","连续独立")),[a]);
  assert.equal(view().total,4);
  assert.equal(view("2027-02").total,0);
});
test("可搜同月较早错因，不把其他月份和独立作答提醒算进来",()=>{
  assert.deepEqual(ids(view("2026-12","","杯重")),[a]);
  assert.deepEqual(ids(view("2026-12","","小数点")),[]);
  assert.deepEqual(ids(view("","","独立时的笔记")),[]);
  assert.deepEqual(ids(view("","","杯重","全部")),[a]);
  assert.deepEqual(ids(view("2027-01","","牛奶")),[a]);
});
test("只留早期自评的旧题能找到，已淘汰的错因无法搜索",()=>{
  const [row]=view("2026-12","","只错过").candidates;
  assert.equal(row.id,d);
  assert.equal(mistakesOf(row,"2026-12")[0].cause,undefined);
  assert.equal(view("","","已经过期").candidates.length,0);
});
test("有草稿的历史错题可以单独找到，不纳入混练",()=>{
  const {candidates}=view("2027-01","待巩固");
  assert.deepEqual(candidates.map(r=>r.id),[c]);
  assert.deepEqual(practiceBatch(candidates,5),[]);
});
