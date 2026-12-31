// Same title, same section and a shared first paragraph. A retry must reopen the marked source.
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import {join,resolve} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "./desktop.mjs";
import {blank,date} from "../../src/model.ts";

const exe=resolve(process.argv[2]||"知时.exe"),dir=resolve("测试输出/同名笔记再练");
await mkdir(dir,{recursive:true});
const title="自编 · 遍历次序";
const target="BFS 从起点逐层访问，借助队列维护下一层的顶点。";
const other="DFS 沿一条路优先走到底，再回退到上一个分支。";
const summary="还要分清队列和递归栈。",success="先访问同一层，再访问下一层。";
const state=blank();
Object.assign(state,{autoPet:false,provider:"none",model:"",endpoint:""});
state.notes=[target,other].map((text,i)=>({
  id:i?"depth":"breadth",day:date(),kind:"知识笔记",text:"图的遍历可以从一个顶点开始。\n\n"+text,
  document:{version:1,title,section:"自编/数据结构",pages:[]},
}));
await desktop(exe,state,async(start,read)=>{
  let p;
  async function boot(){
    p=await start();p.setDefaultTimeout(10000);
    await p.locator(".growth-strip").waitFor();
    await p.context().setOffline(true);
  }
  const click=(name,region=p)=>region.getByRole("button",{name,exact:true}).first().click();
  const shot=(region,name)=>region.screenshot({path:join(dir,name+".png"),animations:"disabled"});
  const lessons=()=>read().growth?.find(g=>g.bookId===state.book)?.lessons??[];
  async function save(box,again=false){
    assert.equal(await box.locator(".teach-card p").innerText(),target);
    await box.getByLabel("由谁核对").selectOption({label:"自己核对"});
    if(again){
      assert.equal(await box.getByLabel("怎么练").inputValue(),"做变式");
      await box.getByLabel("另一道同专题的新题").fill("起点甲相邻乙、丙，乙再连接丁。按字序访问，谁排最后？");
      await shot(box,"03 回到原段");
    }
    await click("开始检测",box);
    await box.locator(".teach-footer textarea").fill(again?"丁在第二层，最后访问。":"我还记不清用哪个结构。");
    await click("提交并核对",box);
    await box.locator(".teach-end textarea").fill(again?success:summary);
    await box.getByRole("checkbox",{name:again?/已核对，确实首次独立/:/想再练/}).check();
    if(!again)await shot(box,"01 标记想再练");
    await click("只留小结",box);
    for(let i=0;i<70&&lessons().length!==(again?2:1);i++)await wait(100);
    assert.equal(lessons().length,again?2:1);
    assert.equal(lessons()[0].passage.noteId,"breadth");
  }
  await boot();await click("知识笔记");
  const rows=p.locator(".kn-row").filter({hasText:title});
  await rows.nth(1).waitFor();
  await rows.filter({hasText:"BFS"}).first().click();
  await click("讲给伙伴");
  const box=p.locator(".growth-dialog");
  await box.getByLabel("选择一段文字").selectOption("1");
  await save(box);
  assert.equal(lessons()[0].retry,true);
  await boot();await p.locator(".growth-strip").click();
  const growth=p.locator(".growth-dialog");
  const record=growth.locator(".growth-record").filter({hasText:"想再练"}).filter({hasText:summary});
  await record.scrollIntoViewIfNeeded();
  await shot(growth,"02 伙伴成长薄弱点");
  await click("再练变式",record);
  await save(growth,true);
  assert.equal(lessons()[0].outcome,"独立变式");
  assert.deepEqual(lessons()[0].passage,lessons()[1].passage);
  assert.equal(read().reviewCards?.length??0,0);
  assert.doesNotMatch(JSON.stringify(lessons()),/从起点逐层|第二层，最后|按字序访问/);
  await boot();await p.locator(".growth-strip").click();
  const done=p.locator(".growth-dialog .growth-record").filter({hasText:"已突破"}).filter({hasText:success});
  await done.scrollIntoViewIfNeeded();
  await shot(p.locator(".growth-dialog"),"04 再次重开已突破");
  console.log("同名笔记选第二段、标记、重开后薄弱点再练、核对原段和独立变式、重开已突破通过");
},{offlineCatalog:{models:[]}});
