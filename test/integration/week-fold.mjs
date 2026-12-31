import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {mkdir} from "node:fs/promises";
import {desktop} from "../desktop/desktop.mjs";
import {blank} from "../../src/model.ts";

const d=blank();
d.autoPet=false;
for(const [id,parent,name] of [
  ["exam","","考研复习 · 示例"],["jan","exam","01 月 · 基础"],["math","jan","数学一"],
  ["limits","math","极限练习"],["cs","jan","408"],["stack","cs","栈与队列"],
  ["feb","exam","02 月 · 巩固"],["english","feb","英语阅读"],
  ["other","","工作 · 示例"],["meeting","other","会议准备"]
]) d.items.push({...d.items[0],id,parent,name});

const out=resolve("测试输出/周历任务折叠");
await mkdir(out,{recursive:true});
await desktop(resolve(process.argv[2]||"知时.exe"),d,async start=>{
  let page;
  async function open(keep=false){
    page=await start(undefined,keep);
    page.setDefaultTimeout(7000);
    await page.getByRole("navigation",{name:"主导航"}).getByRole("button",{name:"时间安排"}).click();
    await page.locator(".wk-tasks").waitFor();
  }
  const button=name=>page.locator(".wk-tasks").getByRole("button",{name,exact:true});
  const shot=name=>page.screenshot({path:join(out,name+".png")});
  await open();
  await button("全部收起").click();
  assert.equal(await page.locator(".wk-task-row").count(),3);
  await button("全部展开").click();
  const leaf=button("栈与队列");
  const dest=await page.locator(".wk-column").nth(1).boundingBox();
  const head=await page.locator(".wk-heads").boundingBox();
  await leaf.hover();await page.mouse.down();
  await page.mouse.move(dest.x+dest.width/2,head.y+head.height+100,{steps:8});await page.mouse.up();
  const card=()=>page.locator(".wk-edit").filter({hasText:"栈与队列"}).first();
  await card().waitFor();
  await button("数学一").click();
  await button("考研复习 · 示例").click();
  assert.equal(await leaf.count(),0);
  assert.equal(await button("会议准备").count(),1);
  await shot("01 收起计划书");
  await open(true);
  assert.equal(await button("考研复习 · 示例").getAttribute("aria-expanded"),"false");
  await card().click();
  const editor=page.getByRole("dialog",{name:"编辑安排"});
  assert.equal(await editor.locator("select").filter({has:page.locator('option[value="stack"]')}).inputValue(),"stack");
  await page.keyboard.press("Escape");
  await button("考研复习 · 示例").click();
  assert.equal(await button("极限练习").count(),0);
  await button("栈与队列").waitFor();
  await shot("02 分层展开");
  console.log("通过：全部折叠、拖动排课、独立收起、重开记忆、隐藏任务编辑及子层状态保留。");
});
