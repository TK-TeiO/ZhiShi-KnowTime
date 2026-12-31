// Run from the project root: node --experimental-strip-types test/desktop/demo-resume.mjs [path-to-exe]
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {encodeNote} from "../../src/noteFormat.ts";
import {timingExample} from "../../src/timingSample.ts";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";

const exe=resolve(process.argv[2] || "知时.exe");
const out=resolve("测试输出","交互续学");
await mkdir(out,{recursive:true});

const demo="试着让读取耗时超过 3 秒，比较两条时间线。\n"+timingExample;
const steps=["~~~zhishi-steps",JSON.stringify({title:"异步读取时主线程在做什么？",steps:[
  {label:"开始",detail:"发起读取请求，同时开始画表。"},
  {label:"等两个条件都满足",detail:"画完表也可能要等文件。"},
  {label:"填数",detail:"文件和表格都就绪后，填入数据。"}
]}),"~~~"].join("\n");
const round=(question,answer)=>[{role:"user",text:question},{role:"assistant",text:answer}];
const single={id:"single",title:"单轮示例",provider:"api",updated:Date.now(),
  messages:round("单轮示例 · 读文件和画表格怎样安排？",demo)};
const whole={id:"whole",title:"整段示例",provider:"api",updated:Date.now(),
  messages:[...round("整段示例 · 比较同步和异步。",demo),
    ...round("把读取时间调到 7 秒，再分步骤讲解。",demo+"\n\n"+steps)]};
const play={id:"play",title:"暂停示例",provider:"api",updated:Date.now(),
  messages:round("暂停示例 · 暂停后怎样接着看？",demo)};
const moving={id:"moving",title:"播放中收藏",provider:"api",updated:Date.now(),
  messages:round("播放中收藏 · 观看中途存为笔记。",demo)};
const typing={id:"typing",title:"手填示例",provider:"api",updated:Date.now(),
  messages:round("手填示例 · 不保存这次输入。",demo.replace("<footer>",'<input id="typed" type="text"><footer>'))};
const data=fixture("http://127.0.0.1:1/fixture");
data.chat={selected:single.id,folders:[],threads:[single,whole,play,moving,typing]};
data.notes=[];

const button=(base,name)=>base.getByRole("button",{name,exact:true});
const notes=d=>d.notes.filter(n=>n.kind==="知识笔记");
const shots=[];
const scenarios=[
  "单轮保存，同时保留读取 7 秒和已过 3 秒",
  "整段保存，同一回答还包含一个步骤演示",
  "单轮断网重开，前进到第 4 秒并记住当前进度",
  "第二次打开停在第 4 秒，后退试算不覆盖已记住的进度",
  "整段断网重开，首轮保留默认值，追问恢复两种演示",
  "从便携笔记文件导入预览，进度可续，未确认不入库",
  "播放并暂停后保存，重开时保持暂停，仍可继续播放",
  "正在自动播放时收藏，重新打开先暂停，用户主动继续",
  "手填内容不入笔记，进度不完整时保留原演示并提示"
];
let count=0,active=false;
async function check(fn){
  console.log("检查",scenarios[count]);
  active=true;
  await fn();
  count++;active=false;
}
async function snap(area,title){
  const file=String(shots.length+1).padStart(2,"0")+".png";
  await area.screenshot({path:join(out,file),animations:"disabled"});
  shots.push({file,title});
}
async function report(ok){
  const date=new Date().toLocaleString("zh-CN");
  const title="同步和异步 · 交互笔记续学";
  await writeFile(join(out,"验收.html"),`<!doctype html><html lang="zh"><meta charset="utf-8">
<title>`+title+`</title><style>
body{max-width:920px;margin:0 auto;padding:28px 5%;background:#f2f6f5;color:#1d3938;font:16px/1.65 system-ui}
h1{font-size:26px}h2{font-size:18px}a,b{color:#126d60}em{color:#b04132}img{width:100%;border:1px solid #d7e3e0;border-radius:12px}
</style><h1>`+title+(ok?"　<b>通过</b>":"　<em>未完成</em>")+`</h1>
<p>`+date+` · 知时桌面程序隔离副本 · 仅使用虚构问答，未调用模型</p>`+
    scenarios.map((s,i)=>"<div>"+(i<count?"<b>通过</b>":active&&i===count?"<em>未通过</em>":"未执行")+"　"+s+"</div>").join("")+
    (ok?'<p>在「知识笔记」中点「导入」，选择 <a href="单轮示例.zsn">单轮示例</a> 或 <a href="整段示例.zsn">整段示例</a>。整段示例的第 2 页保存了你可以继续操作的进度。</p>':"")+
    shots.map(({file,title})=>'<h2>'+title+'</h2><img alt="'+title+'" src="'+file+'">').join("")+"</html>");
}

// Wait for the guest to compute the visible labels, not just for the iframe to exist.
async function expectDemo(page,r,t){
  // In a whole thread the first copy is intentionally untouched.
  const card=page.locator(".program-card").last();
  await card.scrollIntoViewIfNeeded();
  const frame=card.frameLocator("iframe");
  await frame.getByText("已过 "+t+" 秒",{exact:true}).waitFor();
  await frame.locator("#readTime").filter({hasText:r+" 秒"}).waitFor();
  assert.equal(await frame.locator("#duration").inputValue(),String(r));
  assert.equal(await frame.locator("#sync").textContent(),(r+4)+" 秒");
  assert.equal(await frame.locator("#async").textContent(),(Math.max(r,3)+1)+" 秒");
  return {card,frame};
}
async function exercise(start,read){
  async function open(section){
    const page=await start();
    page.setDefaultTimeout(20000);
    await page.locator(".growth-strip").waitFor();
    if(section==="知识笔记")await page.context().setOffline(true);
    await button(page,section).click();
    return page;
  }
  async function persist(page,thread,expectedCount){
    const rounds=thread.messages.length/2;
    await button(page,rounds===1?"存为笔记":"整理整段对话").click();
    await button(page,"保存笔记").waitFor();
    assert.equal(notes(read()).length,expectedCount-1,"仅预览不能写入笔记");
    await button(page,"保存笔记").click();
    for(let i=0;i<90;i++){
      const d=read();
      const note=notes(d).find(n=>n.document.pages[0]?.question===thread.messages[0].text);
      if(note){
        assert.equal(notes(d).length,expectedCount);
        assert.equal(note.document.pages.length,rounds);
        assert.deepEqual(d.chat.threads.find(t=>t.id===thread.id).messages.map(m=>m.text),thread.messages.map(m=>m.text),"原始回答被改动");
        if(thread===single||thread===whole)await writeFile(join(out,thread.title+".zsn"),encodeNote(note));
        return note;
      }
      await delay(90);
    }
    throw Error("未写入"+thread.title);
  }
  async function save(thread,rounds){
    const page=await open("知识问答");
    await page.locator('.thread-link[title="'+thread.title+'"]').click();
    if(rounds===2)await page.locator(".program-card").nth(1).waitFor();
    const {frame,card}=await expectDemo(page,4,0);
    await frame.locator("#duration").fill("7");
    await expectDemo(page,7,0);
    for(let t=1;t<=3;t++){
      await frame.locator("#tick").click();
      await expectDemo(page,7,t);
    }
    if(rounds===1)await snap(card,"单轮问答 · 保存前，读取 7 秒，已过 3 秒");
    else {
      await button(page,"下一步").click();
      assert.equal(await page.getByLabel("演示进度",{exact:true}).inputValue(),"2");
    }
    await persist(page,thread,rounds);
  }
  const bookmark=()=>JSON.stringify(notes(read()).find(n=>n.document.pages.length===1)?.document.demoProgress);
  const reopenSingle=async()=>{
    const page=await open("知识笔记");
    await page.locator(".kn-row").filter({hasText:single.title}).first().click();
    return page;
  };
  await check(()=>save(single,1));
  await check(()=>save(whole,2));
  await check(async()=>{
    const page=await reopenSingle();
    const {frame,card}=await expectDemo(page,7,3);
    await snap(card,"单轮笔记 · 断网重开，仍在第 3 秒");
    await frame.locator("#tick").click();
    await expectDemo(page,7,4);
    const initial=bookmark();
    await snap(card,"继续操作 · 前进到第 4 秒");
    await button(page,"记住当前进度").click();
    for(let i=0;i<100&&bookmark()===initial;i++)await delay(90);
    assert.ok(bookmark()&&bookmark()!==initial,"新进度未写入笔记");
  });
  await check(async()=>{
    const page=await reopenSingle();
    const {frame,card}=await expectDemo(page,7,4);
    await snap(card,"记住当前进度 · 再次离线打开仍在第 4 秒");
    await frame.locator("#back").click();
    await expectDemo(page,7,3);
    await button(page,"记住当前进度").waitFor();
    await button(page,"知识问答").click();
    await expectDemo(await reopenSingle(),7,4);
  });
  await check(async()=>{
    const page=await open("知识笔记");
    await page.locator(".kn-row").filter({hasText:whole.title}).first().click();
    const nav=page.getByLabel("笔记页",{exact:true});
    await nav.selectOption("0");
    await expectDemo(page,4,0);
    await nav.selectOption("1");
    const {card}=await expectDemo(page,7,3);
    await snap(card,"整段笔记 · 追问页恢复通用演示");
    const slider=page.getByLabel("演示进度",{exact:true});
    assert.equal(await slider.inputValue(),"2");
    await snap(page.locator(".si-play").first(),"同一页 · 步骤演示停在第 2 步");
    await button(page,"下一步").click();
    assert.equal(await slider.inputValue(),"3");
  });
  await check(async()=>{
    const page=await open("知识笔记");
    await page.locator('input[type="file"][accept=".zsn"]').setInputFiles(join(out,"单轮示例.zsn"));
    await button(page,"保存笔记").waitFor();
    const {frame,card}=await expectDemo(page,7,3);
    await snap(card,"导入单轮示例 · 预览时可接着操作");
    await frame.locator("#back").click();
    await expectDemo(page,7,2);
    assert.equal(notes(read()).length,2);
  });
  await check(async()=>{
    const page=await open("知识问答");
    await page.locator('.thread-link[title="'+play.title+'"]').click();
    const {frame}=await expectDemo(page,4,0);
    await frame.locator("#play").click();
    await frame.getByText("已过 1 秒",{exact:true}).waitFor();
    await button(frame,"暂停").click();
    await button(frame,"播放").waitFor();
    const stopped=Number((await frame.locator("#now").textContent()).match(/\d+/)[0]);
    assert.ok(stopped>0&&stopped<8);
    await persist(page,play,3);
    const note=await open("知识笔记");
    await note.locator(".kn-row").filter({hasText:play.title}).first().click();
    const reopened=await expectDemo(note,4,stopped);
    await delay(1250);
    assert.equal(await reopened.frame.locator("#now").textContent(),"已过 "+stopped+" 秒","重开后自动播放");
    await snap(reopened.card,"暂停后收藏 · 离线重开仍停在第 "+stopped+" 秒");
    await button(reopened.frame,"播放").click();
    await expectDemo(note,4,stopped+1);
  });
  await check(async()=>{
    const page=await open("知识问答");
    await page.locator('.thread-link[title="'+moving.title+'"]').click();
    const {frame}=await expectDemo(page,4,0);
    await frame.locator("#duration").fill("7");
    await expectDemo(page,7,0);
    await frame.locator("#play").click();
    await frame.getByText("已过 1 秒",{exact:true}).waitFor();
    await persist(page,moving,4);
    const note=await open("知识笔记");
    await note.locator(".kn-row").filter({hasText:moving.title}).first().click();
    const card=note.locator(".program-card").first();
    await card.scrollIntoViewIfNeeded();
    await button(card,"继续演示").waitFor();
    const pos=card.frameLocator("iframe").locator("#now");
    const saved=await pos.textContent();
    assert.ok(Number(saved.match(/\d+/)[0])>=1);
    await delay(1300);
    assert.equal(await pos.textContent(),saved);
    await snap(card,"播放中收藏 · 重新打开停在保存位置");
    await button(card,"继续演示").click();
    await card.frameLocator("iframe").getByText(saved,{exact:true}).waitFor({state:"detached"});
  });
  await check(async()=>{
    const page=await open("知识问答");
    await page.locator('.thread-link[title="'+typing.title+'"]').click();
    const {frame,card}=await expectDemo(page,4,0);
    await frame.locator("#tick").click();
    await expectDemo(page,4,1);
    const sample="虚构的临时练习输入";
    await frame.locator("#typed").fill(sample);
    await card.getByText(/手填内容/).waitFor();
    await snap(card,"手填内容不记录 · 仍可保存原演示");
    const note=await persist(page,typing,5);
    assert.ok(!JSON.stringify(note).includes(sample));
    assert.ok(!note.document.demoProgress && !note.document.pages[0].demoProgress);
    assert.ok(note.text.includes("zhishi-app"));
  });
}
try{
  await desktop(exe,data,exercise,{offlineCatalog:{models:[]}});
  await report(true);
  console.log("全部通过 · 测试输出/交互续学/验收.html");
}catch(error){
  await report(false);
  throw error;
}
