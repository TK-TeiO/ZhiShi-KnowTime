import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {join,resolve} from "node:path";
import {mkdir} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
const out=resolve("测试输出/共享记忆与督促");
await mkdir(out,{recursive:true});
const requests=[];
const server=createServer(async(req,res)=>{
  let raw="";
  for await(const chunk of req)raw+=chunk;
  requests.push(raw);
  res.writeHead(200,{"Content-Type":"application/json"});
  res.end(JSON.stringify({choices:[{message:{role:"assistant",content:"虚构回答 · 三秒后提醒我不应执行"}}]}));
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const data=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
data.aiRoutes={...data.aiRoutes,pet:"api",framesByModel:{api:true}};
data.liveChoices={shared:false,mic:false,proactive:false,observeOnly:false};
const click=(p,name)=>p.getByRole("button",{name,exact:true}).first().click();
async function syntheticScreen(p){
  await p.evaluate(()=>{
    const canvas=document.createElement("canvas");
    canvas.width=360;canvas.height=240;
    const ctx=canvas.getContext("2d");
    const timer=setInterval(()=>{ctx.fillStyle="teal";ctx.fillRect(0,0,360,240)},100);
    const media=canvas.captureStream(10);
    Object.defineProperty(navigator.mediaDevices,"getDisplayMedia",{configurable:true,value:async()=>media});
    Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:async()=>{throw Error("禁止采集真实设备")}});
    window.addEventListener("pagehide",()=>clearInterval(timer),{once:true});
  });
}
try{
  await desktop(resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe"),data,async(start,read,library)=>{
    let p;
    const open=async()=>{
      p=await start();p.setDefaultTimeout(10000);
      await click(p,"知识问答");
    };
    const send=async(q,expected)=>{
      const field=p.locator('textarea[placeholder^="输入问题"],textarea[placeholder^="继续追问"]').first();
      await field.fill(q);await field.press("Enter");
      if(expected)await p.locator("[data-coach-receipt]").filter({hasText:expected}).waitFor();
    };
    const shot=(name)=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
    try{
      await open();
      await send("你好，我现在起床了。","记下了");
      await send("今天我的目标是复习虚构白塔定理","今日目标");
      await send("每天起床半小时后还没学习就提醒我","已安排");
      await send("五秒后提醒我检查虚构习题","检查虚构习题");
      await shot("01 问答安排");
      await open();
      await send("我今天几点起床的？","起床（问答）");
      await p.locator(".personal-alert").filter({hasText:"检查虚构习题"}).waitFor({timeout:18000});
      await shot("02 重开后自动提醒");
      await click(p,"知道了");
      await syntheticScreen(p);
      await click(p,"实时陪伴");
      const dialog=p.getByRole("dialog",{name:"实时陪伴"});
      await click(dialog,"选择画面并开始");
      await dialog.locator(".live-clips button").first().waitFor();
      const ask=async(q,expected)=>{
        await dialog.getByLabel("向桌宠提问").fill(q);
        await click(dialog,"预览要发送的画面");await click(dialog,"确认发送");
        await dialog.locator(".live-answer").filter({hasText:expected}).waitFor();
      };
      await ask("我今天的目标是什么？","白塔定理");
      await shot("03 陪伴读取目标");
      await ask("每天八点提醒我复习虚构单词","已安排");
      await click(dialog,"停止采集");
      assert.equal(requests.length,0);
      await wait(700);
      await open();
      await send("查看提醒","复习虚构单词");
      await click(p,"设置");await click(p,"隐私");
      const panel=p.getByLabel("共享记忆与督促");
      await panel.locator(".pc-facts").getByText(/白塔定理/).first().waitFor();
      assert.equal(await panel.getByText("取消提醒",{exact:true}).count(),2);
      await panel.screenshot({path:join(out,"04 共享记忆.png")});
      const overview=()=>JSON.parse(execFileSync(join(library,"..","zhishi-ui-test.exe"),["--study-json"],{encoding:"utf8",windowsHide:true}));
      await p.getByRole("switch",{name:"AI 学习监督",exact:true}).click();
      await p.getByRole("switch",{name:"任务与时间明细"}).click();
      await p.getByRole("switch",{name:"任务与时间明细",checked:true}).waitFor();
      assert.ok(!overview().days[0].selfReported);
      const scope=panel.getByRole("checkbox").last();
      await scope.check();
      await panel.getByText(/已保存/).first().waitFor();
      assert.match(overview().days[0].selfReported["目标"].goal,/白塔定理/);
      await scope.uncheck();
      await panel.getByText(/已保存/).first().waitFor();
      assert.ok(!overview().days[0].selfReported);
      await panel.getByRole("checkbox").first().check();
      await click(p,"知识问答");
      await send("今天的学习进度如何，给我一点建议");
      await p.getByText(/虚构回答/).first().waitFor();
      assert.match(requests.at(-1),/白塔定理/);
      await send("取消所有提醒","已取消 2 条");
      await wait(800);
      await open();
      await send("查看提醒","没有待执行");
      assert.doesNotMatch(JSON.stringify(read()),/五秒后提醒我检查/);
      assert.equal(requests.length,1);
      console.log("通过：本机记忆、重开提醒、陪伴双向读写、权限、取消、隔离保存");
    }catch(e){
      if(p)console.log((await p.locator("body").innerText().catch(()=>"")).slice(-600));
      throw e;
    }
  },{offlineCatalog:{models:[]}});
}finally{server.close()}
