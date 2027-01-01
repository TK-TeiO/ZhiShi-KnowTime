import assert from "node:assert/strict";
import {createServer} from "node:http";
import {join,resolve} from "node:path";
import {cp,mkdir} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {date,shift} from "../../src/model.ts";
import {questionSetup,problemKey} from "../../src/questionBank.ts";
import {emptyTrial,recordTrial} from "../../src/bookPractice.ts";

const today=date(),out=resolve("测试输出/按需AI复盘");
const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
await mkdir(out,{recursive:true});
const requests=[];
let mode="slow";
const server=createServer(async(req,res)=>{
  let raw="";
  for await(const chunk of req)raw+=chunk;
  requests.push(JSON.parse(raw));
  const current=mode;
  if(current==="slow")await wait(1400);
  if(current==="fail"){res.writeHead(400);res.end("error");return}
  const content=current==="slow"?"已经取消的旧结果":"模拟建议 · [1] 两次都需要重练。明天可以先估算价格，再用原价核对。";
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
function makeData(mock){
  const data=fixture(mock?"http://127.0.0.1:"+server.address().port+"/fixture":undefined);
  if(mock)data.aiRoutes={...data.aiRoutes,assessment:"api"};
  data.schedule=[];data.bookPractice=[];
  const bank={id:"fruit",title:"虚构练习 · 水果摊",author:"知时自编",year:"",edition:1,questions:[]};
  data.questionBanks=[bank];
  for(const [id,topic,question,answer,wrong] of [
    ["1","折扣","苹果原价 30 元，打八折后用 5 元券，应付多少？","19 元",true],
    ["2","配比","果汁与水按一比三混合，总量 400 毫升，需要多少水？","300 毫升",false]
  ]){
    const q={id,number:id,topic,question,answer,hint:""};bank.questions.push(q);
    let row={setup:questionSetup(bank,q),bookId:data.book,noteId:problemKey(bank,q),step:0,total:0,attempts:[]};
    for(const age of [45,2])row=recordTrial({...row,draft:{...emptyTrial,checked:true,work:"自编作答",cause:wrong?"先用了优惠券":"其他提醒"}},
      shift(today,-age),wrong?"需要重练":"独立完成");
    data.bookPractice.push(row);
  }
  return data;
}
const click=(p,name)=>p.getByRole("button",{name,exact:typeof name==="string"}).first().click();
async function open(p){
  p.setDefaultTimeout(12000);
  await click(p,"总结回顾");await click(p,/长期掌握度/);await click(p,"AI 复盘");
  return p.getByRole("dialog",{name:"AI 复盘"});
}
try{
  await desktop(exe,makeData(true),async(start,read)=>{
    const p=await start(),d=await open(p);
    const shot=name=>d.screenshot({path:join(out,name+".png"),animations:"disabled"});
    const preview=()=>d.locator("pre").textContent();
    const noLeak=/水果摊|苹果原价|19 元|禁止发送|自编作答|配比|其他提醒/;
    await d.locator("summary").click();
    assert.doesNotMatch(await preview(),noLeak);
    assert.doesNotMatch(await preview(),/优惠券/);
    await d.getByLabel("分析哪些题").selectOption("all");
    assert.match(await preview(),/配比/);
    await d.getByLabel("分析哪些题").selectOption("selected");
    await d.getByLabel("想问什么").fill("应该先复习什么？");
    await d.getByRole("checkbox").check();
    const prompt=await preview();
    assert.match(prompt,/先用了优惠券/);
    assert.doesNotMatch(prompt,noLeak);
    await p.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async value=>{window.copiedSummary=value}}}));
    await click(d,"复制给其他 AI");
    assert.equal(await p.evaluate(()=>window.copiedSummary),prompt);
    assert.equal(requests.length,0);
    await d.locator("summary").evaluate(el=>el.scrollIntoView({block:"start"}));
    await shot("01 发送预览");
    const send=()=>click(d,"确认发送并分析");
    await send();
    for(let i=0;i<50&&!requests.length;i++)await wait(100);
    assert.equal(requests.length,1);
    assert.ok(JSON.stringify(requests[0]).includes(JSON.stringify(prompt).slice(1,-1)));
    assert.doesNotMatch(JSON.stringify(requests[0]),noLeak);
    await click(d,"停止等待");
    mode="fail";await send();await d.getByText(/未收到分析/).waitFor();
    mode="ok";await send();await d.getByText(/模拟建议/).waitFor();
    await wait(1500);
    assert.equal(requests.length,3);
    assert.doesNotMatch(await d.innerText(),/已经取消的旧结果/);
    await click(d,"核对第 1 题");
    await d.getByText(/水果摊 · 1 · 待巩固/).waitFor();
    await d.locator(".insight-evidence").scrollIntoViewIfNeeded();
    await shot("02 模拟建议与依据");
    assert.equal(read().schedule?.length??0,0);
    assert.deepEqual(read().bookPractice.map(r=>r.total),[2,2]);
    await click(d,"重练这题");
    await p.getByRole("dialog",{name:"题集练习"}).getByText(/苹果原价/).waitFor();
    await click(p,"退出练习");
    const next=await start();
    await click(next,"学习资料");await click(next,"题库");await click(next,/刷题与错题本/);await click(next,"AI 复盘");
    const again=next.getByRole("dialog",{name:"AI 复盘"});
    await again.waitFor();
    assert.doesNotMatch(await again.innerText(),/模拟建议/);
    assert.equal(await again.getByRole("checkbox").isChecked(),false);
    await again.getByLabel("想问什么").fill("密码："+"x".repeat(16));
    assert.equal(await again.getByRole("button",{name:"确认发送并分析"}).isDisabled(),true);
    await click(again,"关闭复盘");
    assert.equal(requests.length,3);
  });
}finally{server.closeAllConnections();server.close()}
if(process.argv.includes("--keep-example")){
  await desktop(exe,makeData(false),async(start,read,library)=>{
    const p=await start(),d=await open(p);
    await d.locator("summary").click();
    await d.screenshot({path:join(out,"03 离线体验.png")});
    await click(d,"关闭复盘");await click(p,"学习资料");await click(p,"备份与迁移");await click(p,"选择文件夹");
    await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:30000});
    await cp(join(library,"知时学习迁移副本"),join(out,"独立体验"),{recursive:true,force:false,errorOnExist:true});
  });
}
console.log("已验证两个入口、发送范围、错因开关、取消与迟到回复、失败重试、回题、重开和敏感内容阻止。仅本机模拟服务。");
