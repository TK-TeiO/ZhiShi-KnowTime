import test from "node:test";
import assert from "node:assert/strict";
import {activityClock,activitySummary,appendActivity,heartbeat,idleLimit} from "../../src/activityTime.ts";
import {blank} from "../../src/model.ts";
import {encodeBackup,previewBackup} from "../../src/libraryBackup.ts";

const day="2027-01-02",today={from:day,to:day};
const t=+new Date(day+"T00:00:00");
const items=[...blank().items,{id:"p",parent:""},{id:"child",parent:"p"}];
const span=(kind,start,end,bookId="p")=>({kind,start:t+start,end:t+end,bookId});
const focus=(start,end,task="child")=>({task,start:t+start,end:t+end});

test("阅读、练习、模拟和专注的重合时间只算一次，兼容旧任务并按计划区分",()=>{
  const spans=[span("exam",12,18),span("reading",0,10),span("practice",8,15),span("reading",0,20,"base")];
  const logs=[focus(11,14),focus(5,12),focus(19,21,"base")];
  assert.deepEqual(activitySummary(spans,logs,items,today,"p"),{
    reading:8,practice:4,exam:6,activity:18,focus:9,overlap:9,extra:9,total:18,days:1
  });
  assert.deepEqual(activitySummary(spans,logs,items,today),{
    reading:10,practice:4,exam:6,activity:20,focus:11,overlap:10,extra:10,total:21,days:1
  });
  assert.equal(activitySummary(spans,logs,items,today,"base").total,21);
  assert.equal(activitySummary(undefined,[{...focus(0,30),bookId:"base"}],items,today,"p").total,0);
  assert.equal(activitySummary(undefined,[focus(0,30)],items,today,"p").total,30);
});

test("半开区间按本地午夜切分，日历范围内有间隔的多段学习只占一天",()=>{
  const end=+new Date("2027-01-03T00:00:00");
  const spans=[span("reading",-10000,7000),span("exam",12000,14000),span("practice",end-t,end-t+3000)];
  assert.equal(activitySummary(spans,[],items,today).total,9000);
  assert.equal(activitySummary(spans,[],items,{from:"2027-01-01",to:day}).days,2);
  assert.equal(activitySummary(spans,[],items,{from:"2027-01-01",to:"2027-01-03"}).days,3);
  assert.equal(activitySummary([span("reading",-1000,0)],[],items,today).days,0);
  assert.equal(activitySummary([],[],items,{from:day,to:"invalid"}).total,0);
});

test("心跳合并相邻落盘片段，三分钟空闲后不补计等待时间",()=>{
  const step=activityClock();
  let history=[];
  function at(now,signal){
    const result=step(t+now,signal);
    if(result)history=appendActivity(history,{...result,kind:"reading",bookId:"p"});
  }
  at(0,"input");
  for(let i=heartbeat;i<=idleLimit+heartbeat;i+=heartbeat)at(i,"tick");
  assert.deepEqual(history,[span("reading",0,idleLimit)]);
  at(idleLimit+10000,"input");at(idleLimit+11000,"suspend");
  at(idleLimit+12000,"tick");
  assert.deepEqual(history,[span("reading",0,idleLimit),span("reading",idleLimit+10000,idleLimit+11000)]);
  assert.equal(appendActivity(history,span("reading",idleLimit+11000,idleLimit+11500,"base")).length,3);
  assert.equal(appendActivity(history,span("practice",idleLimit+11000,idleLimit+11500)).length,3);
});

test("休眠、失焦、退出和系统时钟回拨都不会虚增用时",()=>{
  const step=activityClock();
  step(100,"input");step(200,"tick");
  assert.deepEqual(step(30000,"tick"),{start:100,end:200});
  assert.equal(step(30100,"tick"),undefined);
  step(30200,"input");
  assert.deepEqual(step(30300,"flush"),{start:30200,end:30300});
  assert.deepEqual(step(30400,"suspend"),{start:30300,end:30400});
  assert.equal(step(30500,"suspend"),undefined);
  step(30600,"input");step(30700,"tick");
  assert.deepEqual(step(1,"tick"),{start:30600,end:30700});
  assert.equal(step(2,"tick"),undefined);
});

test("学习备份保留必要时间和计划出处，不保留活动附加字段，损坏区间拒绝恢复",()=>{
  const d=blank(),row=span("reading",0,1000,"base");
  d.items[0].sharedPlanTitle="虚构计划";
  const backup=encodeBackup({...d,activityTime:[{...row,material:"虚构私有题面"}]});
  const restored=JSON.parse(previewBackup(backup).body);
  assert.deepEqual(restored.activityTime,[row]);
  assert.equal(restored.items[0].sharedPlanTitle,"虚构计划");
  assert.throws(()=>encodeBackup({...d,activityTime:[{...row,kind:"unknown"}]}));
  assert.throws(()=>encodeBackup({...d,activityTime:[{...row,end:t}]}));
  assert.throws(()=>encodeBackup({...d,activityTime:[{...row,end:Number.MAX_SAFE_INTEGER}]}));
});
