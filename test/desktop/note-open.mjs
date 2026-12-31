// npm run test:open -- [exe] [directory created by test:resume]
import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {dirname,join,resolve} from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {setTimeout as delay} from "node:timers/promises";
import {encodeNote} from "../../src/noteFormat.ts";
import {timingExample} from "../../src/timingSample.ts";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";

const exe=resolve(process.argv[2] || "知时.exe");
const samples=process.argv[3];
const out=resolve("测试输出","打开笔记");
await mkdir(out,{recursive:true});
const sample=title=>samples ? readFile(join(samples,title+".zsn"),"utf8") :
  encodeNote({id:"",day:"2026-12-30",kind:"知识笔记",text:timingExample,
    document:{version:1,section:"演示",title,pages:[]}});
const single=await sample("单轮示例"),whole=await sample("整段示例");
const data=fixture("http://127.0.0.1:1/fixture");
data.notes=[];
const button=(page,name)=>page.getByRole("button",{name,exact:true});
const passed=[];
function ok(title){
  passed.push(title);
  console.log("通过",title);
}
async function drop(page,files) {
  // WebView2 receives real file handles via Chromium's drag protocol.
  const cdp=await page.context().newCDPSession(page);
  try {
    const data={items:[],files,dragOperationsMask:1};
    for(const type of ["dragEnter","dragOver","drop"])
      await cdp.send("Input.dispatchDragEvent",{type,x:150,y:175,data});
  } finally { await cdp.detach() }
}
await desktop(exe,data,async(start,read,library)=>{
  const root=dirname(library),copy=join(root,"zhishi-ui-test.exe");
  const first=join(root,"单轮 示例.ZSN"),second=join(root,"整段示例.zsn");
  const broken=join(root,"损坏示例.zsn");
  await writeFile(first,single);
  await writeFile(second,whole);
  await writeFile(broken,"{");
  const launch=(...files)=>promisify(execFile)(copy,files,{cwd:root,windowsHide:true,timeout:12000});
  const count=()=>read().notes.filter(n=>n.kind==="知识笔记").length;
  const page=await start(first);
  page.setDefaultTimeout(12000);
  const title=page.getByLabel("直接编辑标题",{exact:true});
  const save=button(page,"保存笔记");
  async function preview(expected){
    await page.waitForFunction(t=>document.querySelector(".kn-reader .kn-title")?.textContent===t,expected);
    await page.getByText(/导入预览/).first().waitFor();
    await save.waitFor();
  }
  async function cancel(){
    await button(page.locator(".kn-reader"),"取消").click();
    await save.waitFor({state:"hidden"});
  }
  async function demo(){
    const card=page.locator(".program-card").last();
    await card.scrollIntoViewIfNeeded();
    const frame=card.frameLocator("iframe");
    await frame.getByText(samples?"已过 3 秒":"已过 0 秒",{exact:true}).waitFor();
    assert.equal(await frame.locator("#duration").inputValue(),samples?"7":"4");
    return frame;
  }
  const snap=name=>page.screenshot({path:join(out,name+".png"),animations:"disabled"});
  try{
    await preview("单轮示例");
    const frame=await demo();
    await snap("01-双击单轮示例");
    await frame.locator(samples?"#back":"#tick").click();
    await frame.getByText(samples?"已过 2 秒":"已过 1 秒",{exact:true}).waitFor();
    assert.equal(count(),0);
    await cancel();
    assert.equal(count(),0);
    ok("启动参数含中文、空格和大写后缀，预览可操作，取消不入库");

    await button(page,"知识问答").click();
    await launch(second);
    await preview("整段示例");
    if(samples){
      await page.getByLabel("笔记页",{exact:true}).selectOption("1");
      await demo();
      assert.equal(await page.getByLabel("演示进度",{exact:true}).inputValue(),"2");
    }
    await snap("02-已打开时预览整段");
    if(samples)await page.getByLabel("笔记页",{exact:true}).selectOption("-1");
    assert.equal(count(),0);
    ok("再次从 Windows 启动，原窗口收到第二篇的预览");

    await title.fill("试改标题，继续编辑");
    await title.blur();
    await launch(first);
    const alert=page.getByRole("alertdialog");
    await alert.getByText("放弃本次编辑？").waitFor();
    await button(alert,"取消").click();
    assert.equal(await title.textContent(),"试改标题，继续编辑");
    assert.equal(count(),0);
    ok("第二次打开不会悄悄覆盖未保存的修改");

    await launch(broken);
    await alert.getByText("无法导入知时笔记").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await title.textContent(),"试改标题，继续编辑");
    await launch(join(root,"已移动.zsn"));
    await alert.getByText(/找不到这篇笔记/).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(count(),0);
    await button(page.locator(".kn-reader"),"取消").click();
    await button(alert,"放弃修改").click();
    await save.waitFor({state:"hidden"});
    ok("损坏、失效的文件有提示，原稿不变");

    await button(page,"知识问答").click();
    await drop(page,[first]);
    await preview("单轮示例");
    await demo();
    await snap("03-拖入预览");
    assert.equal(count(),0);
    await save.click();
    for(let i=0;i<100 && !count();i++)await delay(80);
    assert.equal(count(),1);
    assert.equal(await readFile(first,"utf8"),single);
    ok("从问答界面拖入，点保存才新增一篇，原文件不变");

    await drop(page,[second,first]);
    await alert.getByText("继续预览下一篇？").waitFor();
    await button(alert,"取消").click();
    await preview("整段示例");
    await cancel();
    assert.equal(count(),1);
    ok("多篇拖入按序预览，可跳过下一篇");

    await launch(second);
    await preview("整段示例");
    await save.click();
    for(let i=0;i<100 && count()<2;i++)await delay(80);
    assert.equal(count(),2);
    assert.equal(await readFile(second,"utf8"),whole);
    ok("重复打开、保存为两篇，不覆盖先前的笔记");
  }catch(e){
    await snap("未完成现场").catch(()=>{});
    throw e;
  }
  const reopened=await start();
  reopened.setDefaultTimeout(12000);
  await button(reopened,"知识笔记").click();
  await reopened.locator(".kn-row").filter({hasText:"单轮示例"}).first().click();
  await reopened.locator(".program-card").last().frameLocator("iframe")
    .getByText(samples?"已过 3 秒":"已过 0 秒",{exact:true}).waitFor();
  assert.equal(count(),2);
  ok("退出后重新打开，两篇笔记和交互演示仍可使用");
});
await writeFile(join(out,"打开验证.md"),"# 打开笔记验证\n\n使用桌面程序的隔离副本和虚构笔记。没有调用 AI 服务。\n\n"+
  passed.map(title=>"- 通过　"+title).join("\n")+"\n");
