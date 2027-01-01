import test from "node:test";
import assert from "node:assert/strict";
import {interpret,checkDue,summaryOf,emptyCoach} from "../../src/personalCoach.ts";
import {day,readBook} from "../../src/petMemory.ts";
const now=new Date(2027,0,2,7,12).getTime(),minute=60000;
const data={logs:[],items:[],active:null};
const say=(text,state=emptyCoach(),at=now)=>interpret(text,state,data,at,"问答");
const due=(s,t,d=data,game=0)=>checkDue(s,summaryOf(d,t),t,game);
test("本地时钟、纠正、重开、不同入口读到同一条记录",()=>{
 const s=say("你好，我现在起床了。").state;
 assert.equal(s.facts[0].time,now);
 const fixed=say("更正一下，我今天早上七点零五分就起床了",s).state;
 assert.equal(fixed.facts.length,1);
 const saved=readBook(JSON.parse(JSON.stringify({enabled:true,items:[],coach:fixed})));
 assert.match(interpret("我今天几点起床的？",saved.coach,data,now,"麦克风").text,/07:05/);
 assert.equal(say("明天早上七点起床"),undefined);
 for(const q of ["假如我起床了","他说我起床了","请翻译：十分钟后提醒我休息","不要记住我起床了","我刚起床了吗？","昨天刚起床了","验证码12345678，提醒我学习"])
   assert.ok(!say(q)?.state,q);
});
test("起床后自动督促，已有专注或完成时略过，重开不重发",()=>{
 const s=say("我起床了").state;
 const a=say("每天起床半小时后还没学习就提醒我",s).state;
 assert.ok(!due(a,now+29*minute));
 const t=now+30*minute,r=due(a,t);
 assert.match(r.text,/学习|专注/);
 assert.ok(!due(r.state,t+minute));
 assert.ok(!due(a,t,{...data,active:{since:now,parts:[]}})?.text);
 assert.ok(!due(say("今天的任务都完成了",a).state,t)?.text);
 assert.ok(!due(say("今天别催我了",a).state,t)?.text);
 assert.equal(say("取消所有提醒",a).state.rules.length,0);
});
test("日常、跨日、间隔、游戏与定时",()=>{
 let a=say("以后我早上八点还没起床就提醒我").state;
 assert.ok(!due(a,now));const t=now+48*minute;
 assert.match(due(a,t).text,/起床/);
 assert.ok(!due(say("我起床了",a).state,t)?.text);
 a=say("我打游戏超过一个小时就提醒我休息").state;
 assert.ok(!due(a,now+61*minute));
 assert.match(due(a,now+61*minute,data,now).text,/休息/);
 a=say("每隔二十分钟提醒我喝水").state;
 assert.match(due(a,now+20*minute).text,/喝水/);
 a=say("明天上午九点提醒我背单词").state;
 assert.ok(!due(a,now+108*minute));
 assert.match(due(a,now+1548*minute).text,/背单词/);
 assert.match(say("今天我要把高数第三章学完，你记得督促我").text,/高数/);
 assert.equal(day(now),"2027-01-02");
});

test("计划连带督促，改期、拒绝歧义、任务完成和条件",()=>{
 const goal=say("我今天想把高数第三章学完，你记得督促我");
 assert.match(goal.text,/已安排/);
 assert.equal(goal.state.rules.length,1);
 const d={...data,items:[{name:"高数第三章",done:true}]};
 assert.ok(!due(goal.state,now+30*minute,d)?.text);
 const full=say("每天晚上十点，如果我还没完成今天的任务就提醒我");
 assert.equal(full.state.rules[0].check,"完成");
 const condition=say("如果晚上十点我还在玩游戏，就叫我睡觉");
 assert.equal(condition.state.rules[0].check,"游戏中");
 const drink=say("每天九点提醒我喝水").state;
 const moved=say("把喝水提醒改到下午三点",drink);
 assert.equal(moved.state.rules.length,1);
 assert.equal(moved.state.rules[0].value,900);
 assert.ok(!say("每天八点和九点提醒我喝水")?.state);
 assert.ok(!say("如果今天的任务完成了就别催我了")?.state);
 assert.match(say("能不能每隔三十分钟提醒我喝水").text,/已安排/);
 assert.throws(()=>readBook({enabled:true,items:[],coach:{rules:[{}],facts:[]}}));
});
