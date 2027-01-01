import test from "node:test";
import assert from "node:assert/strict";
import {blank,shift} from "../../src/model.ts";
import {emptyTrial,practiceMap,recordTrial,currentOutcomes,incompleteHistory} from "../../src/bookPractice.ts";
import {masteryRows,monthly,ordered,matchesMode,practiceBatch,progressOf,topicStats} from "../../src/mastery.ts";
import {bankRows,problemKey,questionSetup} from "../../src/questionBank.ts";
import {paperSummary,makePaper} from "../../src/bankExam.ts";
import {bankTrend} from "../../src/bankTrend.ts";
import {addReview,reviewLinks} from "../../src/practicePlan.ts";
import {encodeBackup,previewBackup} from "../../src/libraryBackup.ts";

const today="2027-01-15";
const q={id:"q",number:"1",topic:"次序",question:"第二个字母？",answer:"B",hint:""};
const bank={id:"upstream-math1-2026",title:"自编练习",edition:1,year:"2026",author:"",questions:[q]};
const key=problemKey(bank,q);
const fresh=()=>({noteId:key,bookId:"base",setup:questionSetup(bank,q),attempts:[],total:0,step:0});
function attempt(row,age,rating="独立完成"){
  return recordTrial({...row,draft:{...emptyTrial,checked:true,work:"自编答案",cause:"虚构提醒"}},shift(today,-age),rating);
}
const fixture=record=>({...blank(),questionBanks:[bank],bookPractice:[record]});
test("连续独立要求两个不同练习日，当天错后连做不算跨日",()=>{
  let row=attempt(attempt(fresh(),4),4);
  const state=()=>progressOf(currentOutcomes(row,today));
  assert.equal(state().stable,false);
  row=attempt(row,3);assert.equal(state().stable,true);
  row=attempt(row,2,"借助提示");assert.equal(state().retry,true);
  row=attempt(row,2,"需要重练");assert.equal(state().repeated,false);
  row=attempt(row,1,"需要重练");assert.equal(state().repeated,true);
  row=attempt(row,1);assert.equal(state().status,"待复验");
  row=attempt(row,0);assert.equal(state().stable,false);
  assert.equal(state().days,5);
});
test("超过十次保留最小自评记录，跨年、模拟、趋势和备份一致",()=>{
  let row=fresh();
  for(let i=12;i>0;i--)row=attempt(row,i*6,i%2?"独立完成":"借助提示");
  const sheet=makePaper(bank,"base",[key],20);
  sheet.submitted=sheet.started+5000;
  Object.assign(sheet.answers[0],{work:"B",rating:"独立完成"});
  row=paperSummary(bank,sheet,[row],today).bookPractice[0];
  assert.equal(row.attempts.length,10);assert.equal(row.earlier.length,3);
  assert.deepEqual(Object.keys(row.earlier[0]).sort(),["day","rating","version"]);
  const saved=JSON.parse(previewBackup(encodeBackup(fixture(row))).body).bookPractice[0];
  assert.deepEqual(saved.earlier,row.earlier);
  const series=bankTrend([{q,record:saved,key}],today,today,84,"");
  assert.deepEqual(series.all,{total:13,alone:7});assert.equal(series.truncated,false);
  const stats=monthly(masteryRows(bankRows([bank]),practiceMap([saved],"base"),today),today);
  assert.deepEqual([stats.total,stats.alone,stats.months.length,stats.recent,stats.previous],[13,7,3,5,5]);
  assert.equal(incompleteHistory({...saved,earlier:undefined}),true);
  assert.equal(currentOutcomes({...saved,setup:{...saved.setup,answer:"修改后"}},today).length,0);
  assert.equal(currentOutcomes(saved,shift(today,-1)).length,12);
  assert.throws(()=>encodeBackup(fixture({...row,earlier:[{...row.earlier[0],day:"2027-02-30"}]})));
});
test("同一科目跨年汇总，同名考点跨科与跨计划隔离，草稿不入批次",()=>{
  const banks=[bank,{...bank,id:"upstream-math1-2025"},{...bank,id:"upstream-math2-2026"}];
  const list=bankRows(banks);
  const row=attempt(fresh(),60,"需要重练");
  const records=[row,{...row,bookId:"other"}, {...row,noteId:list[1].note.id,draft:{...emptyTrial}}];
  const rows=masteryRows([...list,list[0]],practiceMap(records,"base"),today);
  assert.equal(rows.length,3);
  assert.deepEqual(topicStats(rows).map(g=>[g.tried,g.retry]),[[2,2],[0,0]]);
  assert.equal(masteryRows(list,practiceMap(records,"other"),today).filter(r=>r.last).length,1);
  assert.deepEqual(practiceBatch(ordered(rows),5).map(r=>r.id),[key,list[2].note.id]);
  assert.equal(rows.filter(r=>matchesMode(r,"今日推荐",today)).length,2);
  const next=[{...rows[0],id:"a"},{...rows[0],id:"b"},{...rows[0],id:"c",group:"other"}];
  assert.deepEqual(practiceBatch(next,2).map(r=>r.id),["a","c"]);
});
test("旧错题可从本人长期复盘预约，七天入口、版本、重复、草稿保护仍生效",()=>{
  const row=attempt(fresh(),76,"借助提示"),data=fixture(row);
  const input={day:shift(today,1),bookId:"base",task:"base",start:1020,minutes:25,ids:[key]};
  assert.throws(()=>addReview(data,input,today));
  const local={...input,practiceSnapshot:[{id:key,total:row.total,version:row.attempts[0].version}]};
  const updated={...data,...addReview(data,local,today)};
  assert.equal(updated.bookPractice[0].due,row.due);
  assert.deepEqual(reviewLinks(updated,"base",input.day)[0].ids,[key]);
  assert.throws(()=>addReview(updated,{...local,start:1160},today));
  for(const changed of [{...row,draft:emptyTrial},attempt(row,0),{...row,setup:{...row.setup,answer:"新答案"}}])
    assert.throws(()=>addReview(fixture(changed),local,today));
});
