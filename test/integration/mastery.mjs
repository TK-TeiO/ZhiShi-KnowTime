import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {cp,mkdir} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {date,shift} from "../../src/model.ts";
import {questionSetup,problemKey} from "../../src/questionBank.ts";
import {emptyTrial,recordTrial} from "../../src/bookPractice.ts";

const today=date(),data=fixture(),out=resolve("测试输出/错题回访");
await mkdir(out,{recursive:true});
data.schedule=[];data.bookPractice=[];
const bank={id:"bakery",title:"虚构练习 · 面包店的一天",author:"知时自编",year:"",edition:1,questions:[]};
data.questionBanks=[bank];
function add(topic,question,answer,ages,cause="",draft=false){
  const number=String(bank.questions.length+1);
  const q={id:"b"+number,number,topic,question,answer,hint:""};
  bank.questions.push(q);
  let row={setup:questionSetup(bank,q),bookId:data.book,noteId:problemKey(bank,q),step:0,total:0,attempts:[]};
  for(const [age,rating] of ages)row=recordTrial({...row,draft:{...emptyTrial,checked:true,work:rating?"待纠正的虚构答案":answer,
    cause:rating?cause:"",helped:rating===1}},shift(today,-age),["独立完成","借助提示","需要重练"][rating]);
  if(draft)row.draft={...emptyTrial,work:"虚构未交草稿"};
  if(ages.length)data.bookPractice.push(row);
  return row.noteId;
}
const id=add("折扣","面包原价 20 元，先打八折再减 2 元，应付多少？","14 元",
  Array.from({length:12},(_,i)=>[150-11*i,i%3===0?0:2]),"把先打折和先减价弄反了");
data.bookPractice[0].attempts[3].cause="忘记扣掉优惠券";
add("折扣","80 元的七五折是多少？","60 元",[[150,2],[80,0],[4,0]],"漏乘了原价");
add("配比","面粉与水按 5 比 3 搅拌，500 克面粉要多少水？","300 克",[[3,1]],"看清面粉与水的顺序");
add("配比","一半面团分成四份，每份占原来的多少？","八分之一",[[31,2],[8,1]],"忽略了一半",true);
add("库存","做了 40 个面包，卖出 18 个，还剩几个？","22 个",[[4,0]]);
add("库存","每盒装 6 个，42 个需要几盒？","7 盒",[]);
data.bookPractice.push({...data.bookPractice[0],bookId:"base"});
const keep=process.argv.includes("--keep-example");
await desktop(resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe"),data,async(start,read,library)=>{
  let p;
  const click=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first().click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  const open=async()=>{
    p=await start();p.setDefaultTimeout(11000);
    await p.locator(".growth-strip").waitFor();await p.context().setOffline(true);
    await click("学习资料");await click("题库");await click(/刷题与错题本/);
  };
  const saved=async fn=>{
    for(let i=0;i<80;i++){if(fn(read()))return;await wait(100)}
    throw Error("学习记录未按预期保存");
  };
  try{
    await open();
    const mp=p.locator(".qb .mp");
    await mp.getByText("待巩固 3 · 到期 5",{exact:true}).waitFor();
    await mp.locator(".mp-heading").evaluate(el=>el.scrollIntoView({block:"start"}));
    await shot("01 刷题与错题本");
    await click("反复失误 2");await p.getByLabel("查找错题").fill("先打折");
    await mp.locator(".mp-item summary").first().click();
    await mp.getByText(/最近记录的错因.*先打折/).waitFor();
    await mp.locator(".mp-tabs").scrollIntoViewIfNeeded();await shot("02 错因");
    await click("历史错题 4");
    await mp.getByLabel("查找错题").fill("优惠券");
    const item=mp.locator(".mp-item");
    await item.waitFor();
    if(!(await item.locator("details").first().evaluate(el=>el.open)))await item.locator("summary").first().click();
    await item.getByText(/匹配的错因.*优惠券/).waitFor();
    await click("排到明天");
    await p.getByRole("dialog",{name:"安排明日复习"}).waitFor();
    await shot("03 明日安排");
    await click("确认加入周历");await saved(d=>d.schedule?.length===1);
    await mp.getByText(/明日已安排/).waitFor();
    await click("开始练习 1 题");
    const dialog=p.getByRole("dialog",{name:"题集练习"});
    await dialog.getByLabel("我的作答").fill("14 元");
    await click("核对答案");await click("独立完成");
    await dialog.getByText(/本次自评 · 独立完成/).waitFor();
    await click("结束练习");await saved(d=>d.bookPractice.some(r=>r.noteId===id&&r.total===13&&r.earlier?.length===3));
    await open();await click("待复验 2");
    await p.locator(".qb .mp-item summary").first().waitFor();
    await click("总结回顾");await click(/长期掌握度/);
    const panel=p.locator(".rv-personal-extra .mp");
    await panel.getByText(/累计独立完成 8\s*\/\s*20/).waitFor();
    await panel.locator(".mp-heading").evaluate(el=>el.scrollIntoView({block:"start"}));await shot("04 长期掌握度");
    const month=shift(today,-62).slice(0,7);
    await panel.getByRole("button",{name:new RegExp(month+" 回看错题")}).click();
    assert.equal(await panel.getByLabel("失误月份").inputValue(),month);
    await panel.locator(".mp-revisit").getByRole("button",{name:/待复验 1/}).click();
    await panel.getByLabel("查找错题").fill("优惠券");
    await panel.locator(".mp-item summary").first().click();
    await panel.locator(".mp-causes").getByText(/忘记扣掉优惠券/).first().waitFor();
    await panel.getByText(/明日已安排/).waitFor();
    await panel.locator(".mp-revisit").evaluate(el=>el.scrollIntoView({block:"center"}));
    await shot("06 按月回看");
    await panel.getByLabel("掌握度考点").selectOption({index:3});
    assert.equal(await panel.getByLabel("失误月份").inputValue(),month);
    await panel.getByText("所选范围在这段时间没有错题。").waitFor();
    assert.equal(await panel.getByRole("button",{name:"排到明天"}).count(),0);
    await panel.getByLabel("掌握度考点").selectOption({index:0});
    await panel.locator(".mp-revisit").getByRole("button",{name:/全部/}).click();
    await panel.getByLabel("失误月份").selectOption(shift(today,-150).slice(0,7));
    await panel.getByLabel("查找错题").fill("漏乘了原价");
    await panel.locator(".mp-revisit").getByRole("button",{name:/连续独立 1/}).click();
    await panel.getByRole("button",{name:"开始练习 1 题"}).waitFor();
    await panel.getByRole("button",{name:/^待巩固 2$/}).first().click();
    await panel.getByLabel("掌握度考点").selectOption({index:1});
    await panel.getByText(/配比 · 待巩固|面包店的一天 · 配比/).first().waitFor({state:"attached"});
    await panel.getByRole("button",{name:"开始练习 1 题"}).click();
    await p.getByRole("dialog",{name:"题集练习"}).getByText(/500 克面粉/).waitFor();
    await click("退出练习");
    // Review the whole batch, then repeat only the last missed question.
    const main=p.locator(".qb .mp");
    if(await main.locator(".mp-heading").getAttribute("aria-expanded")!=="true")await main.locator(".mp-heading").click();
    await main.getByRole("button",{name:"待复验 2",exact:true}).click();
    await main.getByRole("button",{name:"开始练习 2 题"}).click();
    const exercise=p.getByRole("dialog",{name:"题集练习"});
    await exercise.getByLabel("我的作答").fill("第一次自编作答");
    await click("核对答案");await click("独立完成");await click("下一题");
    await exercise.getByText(/本组 2 \/ 2/).waitFor();
    const title=await exercise.locator("header h2").innerText();
    await exercise.getByLabel("我的作答").fill("第二次自编作答");
    await click("核对答案");await exercise.getByLabel("错因或下次提醒").fill("忘了最后一步");
    await click("需要重练");await exercise.getByText("本组完成 · 2 题").waitFor();
    await shot("05 本组结果");
    await click("再练本组待巩固的 1 题");
    assert.equal(await exercise.locator("header h2").innerText(),title);
    assert.equal(await exercise.getByLabel("我的作答").inputValue(),"");
    await click("退出练习");
    if(keep){
      await click("备份与迁移");await click("选择文件夹");
      await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:30000});
      await cp(join(library,"知时学习迁移副本"),join(out,"独立体验"),{recursive:true,force:false,errorOnExist:true});
    }
    console.log("通过：按月回看、较早错因、复验与连续独立筛选、跨月趋势、反复失误、草稿保护、旧题排期、自评后重开、按考点回练、整组结算和只重练未独立完成题。");
  }catch(e){
    if(p&&!p.isClosed()){
      await shot("检查中").catch(()=>{});
      console.error((await p.locator("body").innerText()).slice(-700));
    }
    throw e;
  }
});
