import assert from "node:assert/strict";
import {createServer} from "node:http";
import {join,resolve} from "node:path";
import {cp,mkdir} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";

const out=resolve("测试输出/陪伴对话与记忆"),exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
await mkdir(out,{recursive:true});
const requests=[];
const server=createServer(async(req,res)=>{
  let raw="";
  for await(const chunk of req)raw+=chunk;
  requests.push(raw);
  const slow=raw.includes("故意延迟");
  if(slow)await wait(1400);
  const content=slow?"过期回答":raw.includes("用户的问题：这局准备")?"模拟伙伴 · 先守白塔。":raw.includes("视频陪看")?"模拟陪看 · 桌面出现两块面积不同的方格，片段没有说明原因。":
    raw.includes("游戏复盘")?"模拟复盘 · 先看剩余步数，再选落点。":raw.includes("再举例")?"模拟例题 · 边长从 3 变成 6，面积从 9 变成 36。":"模拟要点 · 正方形的面积等于边长的平方。自测：边长翻倍，面积会怎样变化？";
  res.writeHead(200,{"Content-Type":"application/json"});
  res.end(JSON.stringify({choices:[{message:{role:"assistant",content}}]}));
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const data=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
data.aiRoutes={...data.aiRoutes,pet:"api",framesByModel:{api:true}};
data.liveChoices={shared:false,mic:false,proactive:false,observeOnly:false};
let saved;
const click=(p,name)=>p.getByRole("button",{name,exact:typeof name==="string"}).first().click();
async function syntheticScreen(p){
  await p.evaluate(()=>{
    const canvas=document.createElement("canvas");
    canvas.width=640;canvas.height=360;
    const ctx=canvas.getContext("2d");
    let index=0;
    function draw(){
      ctx.fillStyle="#f6f5ee";ctx.fillRect(0,0,640,360);
      ctx.fillStyle="#173e40";ctx.font="bold 24px sans-serif";ctx.fillText("自编示例   /   正方形的面积",42,55);
      ctx.fillStyle="#268675";ctx.fillRect(100,190,76,76);
      ctx.fillStyle="#ebac51";ctx.fillRect(335,114,152,152);
      ctx.fillStyle="#173e40";ctx.font="20px sans-serif";ctx.fillText("3 × 3",108,304);ctx.fillText("6 × 6",381,304);
      ctx.fillRect(42,80,10+(index++%100)*5,3);
    }
    draw();
    const timer=setInterval(draw,100);
    const media=canvas.captureStream(10);
    window.fakeTrack=media.getVideoTracks()[0];
    Object.defineProperty(navigator.mediaDevices,"getDisplayMedia",{configurable:true,value:async opts=>{
      if(opts.audio)throw Error("不应采集音频");
      return media;
    }});
    Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:async()=>{throw Error("禁止采集真实设备")}});
    window.addEventListener("pagehide",()=>clearInterval(timer),{once:true});
  });
}
try{
  await desktop(exe,data,async(start,read)=>{
    const p=await start();p.setDefaultTimeout(12500);
    const dialog=p.getByRole("dialog",{name:"实时陪伴"});
    const scene=dialog.getByLabel("陪伴场景");
    const field=dialog.getByLabel("向桌宠提问");
    const shot=name=>dialog.screenshot({path:join(out,name+".png"),animations:"disabled"});
    const preview=()=>click(dialog,"预览要发送的画面");
    const send=()=>click(dialog,"确认发送");
    const result=text=>dialog.locator(".live-answer").filter({hasText:text}).waitFor();
    try{
      await syntheticScreen(p);
      await click(p,"实时陪伴");
      await scene.selectOption("网课整理");
      await click(dialog,"选择画面并开始");
      await dialog.locator(".live-clips button").first().click();
      await preview();await dialog.getByAltText("即将发送的画面预览").waitFor();
      assert.equal(requests.length,0);
      await shot("01 网课预览");
      await send();await result("模拟要点");
      assert.match(requests[0],/公式看不清/);
      assert.match(requests[0],/data:image\/png/);
      await click(dialog,"整理为笔记");
      await click(dialog,"回到实时");
      await field.fill("再举例");await preview();await send();await result("模拟例题");
      await click(dialog,"追加到片段草稿");
      const content=dialog.getByLabel("片段笔记正文");
      assert.match(await content.inputValue(),/模拟要点[\s\S]+模拟例题/);
      await content.fill((await content.inputValue()).replace("模拟要点","校对要点"));
      await dialog.getByLabel("片段笔记标题").fill("虚构网课 · 正方形面积");
      assert.ok(!read().notes.some(n=>n.document?.section==="实时陪伴"));
      await shot("02 网课草稿");
      await scene.selectOption("视频陪看");
      assert.equal(await content.count(),0);
      await preview();await scene.selectOption("游戏复盘");
      assert.equal(await dialog.getByRole("button",{name:"确认发送"}).count(),0);
      await preview();await send();await result("模拟复盘");
      assert.match(requests[2],/不推断隐藏位置/);
      await shot("03 游戏复盘");
      await scene.selectOption("视频陪看");await preview();await send();await result("模拟陪看");
      assert.match(requests[3],/不要利用作品背景/);
      assert.doesNotMatch(requests[3],/模拟复盘|校对要点|虚构网课|再举例/);
      await shot("04 视频陪看");
      await scene.selectOption("网课整理");
      assert.equal(await field.inputValue(),"再举例");
      await click(dialog,"确认保存笔记");
      await dialog.getByText(/已保存到「知识笔记/).waitFor();
      const notes=read().notes.filter(n=>n.document?.section==="实时陪伴");
      assert.equal(notes.length,1);saved=notes[0];
      assert.match(saved.document.pages[0].answer,/校对要点/);
      assert.doesNotMatch(JSON.stringify(saved),/data:image|模拟陪看|模拟复盘/);
      await field.fill("故意延迟");await preview();await send();
      for(let i=0;i<40&&requests.length<5;i++)await wait(100);
      assert.equal(requests.length,5);
      await click(dialog,"停止等待");
      await field.fill("再举例");await preview();await send();await result("模拟例题");
      await wait(1500);assert.doesNotMatch(await dialog.innerText(),/过期回答/);
      await click(dialog,"整理为笔记");
      await field.fill("故意延迟");await preview();await send();
      for(let i=0;i<40&&requests.length<7;i++)await wait(100);
      assert.equal(requests.length,7);
      await click(dialog,"停止采集");
      assert.equal(await p.evaluate(()=>window.fakeTrack.readyState),"ended");
      assert.equal(await content.count(),0);
      assert.equal(await scene.inputValue(),"自由提问");
      await wait(1500);
      assert.equal(await dialog.locator(".live-answer").count(),0);
      assert.equal(read().notes.filter(n=>n.document?.section==="实时陪伴").length,1);
      await syntheticScreen(p);
      await click(dialog,"启用 MOSS 中文回复");
      await dialog.getByText(/请在设置的 AI 服务中心连接 MOSS/).waitFor();
      await click(dialog,"选择画面并开始");
      await dialog.locator(".live-clips button").first().waitFor();
      await field.fill("这局准备先守白塔，留一张盾牌");
      await preview();await send();await result("模拟伙伴");
      await dialog.getByText(/近期对话 1 轮 · 本场要点 1 条/).click();
      await field.fill("还要留什么？");await preview();
      await dialog.locator(".live-caption").filter({hasText:/本场内容.*盾牌/}).waitFor();
      await shot("06 本场记忆");
      await send();await result("模拟要点");
      assert.match(requests.at(-1),/盾牌/);
      await scene.selectOption("游戏复盘");await preview();await send();await result("模拟复盘");
      assert.doesNotMatch(requests.at(-1),/盾牌|白塔/);
      await scene.selectOption("自由提问");
      await click(dialog,"清空本场记忆");
      await dialog.getByText(/近期对话 0 轮 · 本场要点 0 条/).waitFor();
      await preview();await send();await result("模拟要点");
      assert.doesNotMatch(requests.at(-1),/盾牌|白塔/);
      await click(dialog,"停止采集");
      assert.doesNotMatch(JSON.stringify(read()),/白塔|盾牌/);
      const next=await start();await click(next,"知识笔记");
      await next.getByText("虚构网课 · 正方形面积",{exact:true}).first().waitFor({timeout:12000});
      assert.equal(read().notes.filter(n=>n.document?.section==="实时陪伴").length,1);
    }catch(e){
      if(!p.isClosed()){
        await p.screenshot({path:join(out,"检查中.png")}).catch(()=>{});
        console.error((await dialog.innerText({timeout:1500}).catch(()=>"")).slice(-420));
      }
      throw e;
    }
  });
}finally{server.closeAllConnections();server.close()}
if(process.argv.includes("--keep-example")){
  const demo=fixture();
  const {sceneNote}=await import("../../src/liveScenes.ts");
  const {compileNote}=await import("../../src/noteIntake.ts");
  const text="【虚构游戏示例 · 仅用于对照】\n你说 · 这局准备先守白塔，留一张盾牌\n模拟伙伴 · 先守白塔。\n你问 · 还要留什么？\n\n在实时陪伴里选自由提问。开启桌宠记忆，发送第一句后展开本场记忆，查看对话和要点。预览第二问会附带早先的约定。清空本场后确认预览不再附带本场内容。\n\n这是独立的说明笔记，未保存任何真实对话。语音回复需在自己配置了 MOSS 的程序中另行开启。";
  const sample=compileNote(sceneNote("自由提问","虚构游戏 · 白塔与盾牌",text),[],undefined,"session-example",saved.day);
  demo.notes=[sample,saved];
  await desktop(exe,demo,async(start,read,library)=>{
    const p=await start();p.setDefaultTimeout(12000);
    await click(p,"知识笔记");
    await p.getByText("虚构游戏 · 白塔与盾牌",{exact:true}).first().click();
    await p.getByText(/仅用于对照/).first().waitFor();
    await p.screenshot({path:join(out,"07 虚构示例.png")});
    await click(p,"学习资料");await click(p,"备份与迁移");await click(p,"选择文件夹");
    await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:30000});
    await cp(join(library,"知时学习迁移副本"),join(out,"独立体验"),{recursive:true,force:false,errorOnExist:true});
  });
}
console.log("本场上下文预览、清空、片段隔离、无 MOSS 配置、三场景、片段与实时切换、预览作废、取消迟到回复、分场草稿、编辑保存、停止清理、重开通过。虚构画面和回环服务，无真实采集。");
