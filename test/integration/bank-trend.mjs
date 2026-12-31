import {strict as assert} from "node:assert";
import {join,resolve} from "node:path";
import {mkdir,cp} from "node:fs/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {bankTrend} from "../../src/bankTrend.ts";
import {questionSetup,problemKey} from "../../src/questionBank.ts";
import {emptyTrial,setupVersion} from "../../src/bookPractice.ts";
import {date,shift} from "../../src/model.ts";

const data=fixture(),today=date();
const bank={id:"sample-trend",title:"虚构练习 · 咖啡馆里的数据结构",year:"",edition:1,author:"知时示例",questions:[]};
const rows=[];
function add(volume,topic,question,answer,history,draft=false){
  const i=rows.length,q={id:"item"+i,number:String(i+1),volume,topic,question,answer,hint:""};
  bank.questions.push(q);
  const key=problemKey(bank,q),setup=questionSetup(bank,q);
  const attempts=history.map(([age,grade,cause])=>({...emptyTrial,checked:true,work:"虚构练习记录",
    rating:["独立完成","借助提示","需要重练"][grade],cause:cause||"",version:setupVersion(setup),day:shift(today,-age)}));
  const record={bookId:data.book,noteId:key,setup,attempts,total:attempts.length,step:0,
    draft:draft?{...emptyTrial,work:"保留的打草稿内容"}:undefined};
  rows.push({q,key,i,record,draft,due:false});
}
add("基础卷","队列","拿铁、美式、摩卡依次下单。按先到先做，第二杯做什么？","美式",[[17,2,"把出队方向记反了"],[27,1],[49,2,"没看清顺序"]]);
add("基础卷","队列","两人排队，新顾客排在第几位？","第三位",[[1,0],[20,2,"漏数了一位"]]);
add("基础卷","栈","将红杯、蓝杯依次叠放，先取出哪只？","蓝杯",[[2,1,"注意栈顶"],[13,0]],true);
add("进阶卷","队列","八个订单已完成三个，剩几个？","五个",[[83,1],[84,2,"早期记录"]]);
add("进阶卷","栈","先叠两只再拿走一只，留下哪只？","最先放的那只",[[48,0]]);
data.questionBanks=[bank];data.bookPractice=rows.map(r=>r.record);
data.bookPractice.push({...rows[0].record,bookId:data.items[0].id});
const stats=(n,topic="",offset=0)=>bankTrend(rows,today,shift(today,-offset),n,topic);
assert.deepEqual(stats(14).all,{total:3,alone:2});
assert.deepEqual(stats(28).all,{total:6,alone:2});
assert.deepEqual(stats(84).all,{total:9,alone:3});
assert.equal(stats(84,"",84).all.total,1);
assert.deepEqual(stats(28,"队列").keys,[rows[0].key]);
assert.equal(stats(28,"队列").misses.length,2);
assert.equal(stats(28,"队列",14).keys.length,1);
assert.equal(stats(28,"队列").misses[0].count,2);
assert.equal(stats(28,"队列").buckets.length,4);
const other=structuredClone(rows[0]);
other.record.setup.answer="新版";
assert.equal(bankTrend([other],today,today,84,"").all.total,0);
const out=resolve("测试输出/题库趋势");
await mkdir(out,{recursive:true});
const keep=process.argv.includes("--keep-example");
const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
await desktop(exe,data,async(start,read,library)=>{
  let p;
  const click=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first().click();
  const open=async()=>{
    p=await start(undefined,true);p.setDefaultTimeout(9000);
    await p.locator(".growth-strip").waitFor();await p.context().setOffline(true);
    await click("学习资料");await click("题库");await click(/虚构练习 · 咖啡馆/);
    await p.getByText(/近 14 天练习趋势/).click();
  };
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  try{
    await open();
    await p.getByText(/自评 3 次 · 独立完成 2\/3/).waitFor();
    await click("12 周");
    assert.equal(await p.locator(".qb-chart>div").count(),12);
    await click("上一段");await p.getByText(/本段 1 次 .*需要重练/).waitFor();
    await click("回到今天");
    await p.getByLabel("按卷练习").selectOption({index:1});
    await p.getByText(/近 14 天练习趋势/).click();
    await click("4 周");
    await p.locator(".qb-trends button").filter({hasText:"队列"}).click();
    assert.equal(await p.locator(".qb-problem").count(),2);
    await p.getByText(/自评 4 次 · 独立完成 1\/4/).waitFor();
    await p.locator(".qb-trend").evaluate(el=>el.scrollIntoView({block:"start"}));
    await shot("01 考点趋势");
    const first=p.locator(".qb-evidence").first();
    await first.locator("summary").click();
    await first.getByText("把出队方向记反了").waitFor();
    await first.scrollIntoViewIfNeeded();await shot("02 逐题回看");
    await click("巩固 1 题");
    const dlg=p.getByRole("dialog",{name:"题集练习"});
    await dlg.getByText(rows[0].q.question,{exact:true}).waitFor();
    await dlg.getByLabel("我的作答").fill("美式");
    await click("核对答案");await click("独立完成");
    await dlg.getByText(/本次自评 · 独立完成/).waitFor();
    await click("结束练习");
    for(let i=0;i<60&&read().bookPractice.find(r=>r.noteId===rows[0].key&&r.bookId===data.book)?.total!==4;i++)await p.waitForTimeout(100);
    await open();await click("4 周");
    await p.getByText(/自评 7 次 · 独立完成 3\/7/).waitFor();
    assert.equal(await p.locator(".qb-misses .tb-cta").count(),0);
    await click("继续草稿");
    assert.equal(await p.getByLabel("我的作答").inputValue(),"保留的打草稿内容");
    await click("退出练习");
    await p.getByLabel("按卷练习").selectOption({index:2});
    await p.getByText(/近 14 天练习趋势/).click();
    await click("查看更早记录");
    await p.getByText(/自评 1 次 · 独立完成 1\/1/).waitFor();
    await click("12 周");await click("回到今天");await click("回到原题");
    await p.getByRole("dialog",{name:"题集练习"}).getByText(rows[3].q.question,{exact:true}).waitFor();
    await click("退出练习");
    if(keep){
      await click("备份与迁移");await click("选择文件夹");
      await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:25000});
      await cp(join(library,"知时学习迁移副本"),join(out,"独立体验"),{recursive:true,force:false,errorOnExist:true});
    }
    console.log("通过：三种周期、前后区间、旧题面、卷别与计划隔离、考点、提醒、去重与跳过、重练保存、重开草稿和更早记录。");
  }catch(e){if(p)console.error((await p.locator("body").innerText()).slice(-780));throw e}
});
