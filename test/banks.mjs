// Real WebView, synthetic material and loopback-only AI. No model account is needed.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {resolve,join} from "node:path";
import {mkdir,writeFile,cp} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "./desktop.mjs";
import {fixture} from "./flow.mjs";
import {example,pairAnswers,parseReply,localQuestions} from "../src/bankImport.ts";
import {bankFile,parseBank,problemKey} from "../src/questionBank.ts";
import {encodeBackup,previewBackup} from "../src/libraryBackup.ts";

const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
const out=resolve("测试输出/开放题库");
await mkdir(out,{recursive:true});
const raw="1. 三个页框起初为空，访问 1、2、3、1、4。LRU 会换出哪一页？\n2. FIFO 会换出哪一页？";
const qs=localQuestions({raw});
assert.equal(qs.length,2);
assert.equal(pairAnswers(qs,"1. 甲\n1. 乙\n2. 丙").count,1);
assert.equal(parseReply('[{"question":"题干","answer":"凭空补全"}]',{raw:"题干"})[0].answer,"");
assert.throws(()=>parseBank('{"version":2}'));
assert.throws(()=>parseBank(bankFile({...example,questions:[qs[0],qs[0]]})));
assert.notEqual(problemKey(example,qs[0]),problemKey(example,{...qs[0],answer:"修改"}));
const server=createServer(async(req,res)=>{
  let raw="";
  for await(const chunk of req)raw+=chunk;
  requests.push(raw);
  const content=requests.length===1?"{}":JSON.stringify([{number:"3",topic:"地址转换",question:"一页 4 KiB，偏移占多少位？",answer:"12 位"}]);
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
});
const requests=[];
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
let payload;
const state=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
state.aiRoutes={...state.aiRoutes,ai:"api",notes:"api"};
async function open(start,restored=false){
  const p=await start(undefined,false,restored);p.setDefaultTimeout(9000);
  const button=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first();
  const click=name=>button(name).click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  await click("学习资料");await click("题库");
  await p.locator(".qb").waitFor();
  return {p,click,button,shot};
}
async function saved(test){
  for(let i=0;i<55;i++){if(test())return;await wait(100)}
  assert.fail("本机保存未完成");
}
const title="自编小卷 · 内存管理";
try{
  await desktop(exe,state,async(start,read)=>{
    let {p,click,button,shot}=await open(start);
    try{
      assert.equal(read().questionBanks,undefined);
      await click("创建题库");
      await p.getByLabel("题库名称").fill(title);
      await p.getByLabel("试题原文").fill(raw+"（页框数 $n=3$）");await click("本地拆题");
      await click(/导入原文/);
      await p.getByText("单独匹配答案表").click();
      await p.getByLabel("答案表",{exact:true}).fill("1. LRU 换出 2。\n2. FIFO 换出 1。");
      await click("按题号匹配");await p.getByText(/按唯一题号匹配 2 题/).waitFor();
      await click(/导入原文/);
      await p.getByLabel("试题原文").fill("3. 一页 4 KiB，偏移占多少位？\n答案：12 位");
      await click("预览 AI 整理");await click("确认发送并整理");
      await p.getByText(/未取得可用结果/).waitFor();
      await saved(()=>read().bankDraft?.pending.length===2);
      ({p,click,button,shot}=await open(start));
      await click("继续整理");
      await click("预览 AI 整理");await click("确认发送并整理");
      await p.getByText(/整理出 1 道题/).waitFor();
      assert.equal(requests.length,2);
      for(const r of requests){
        assert.match(r,/4 KiB/);assert.doesNotMatch(r,/禁止发送|三个页框|FIFO 换出/);
      }
      await p.getByLabel("选择题图").setInputFiles({name:"page.png",mimeType:"image/png",buffer:Buffer.from(
        await p.evaluate(()=>{
          const c=document.createElement("canvas");c.width=480;c.height=80;
          const g=c.getContext("2d");g.fillStyle="#edf6f4";g.fillRect(0,0,480,80);
          g.fillStyle="#156e62";g.fillRect(284,8,187,64);g.font="22px sans-serif";g.fillText("页号",104,48);
          g.fillStyle="#fff";g.fillText("页内偏移 ？",316,48);
          return c.toDataURL().split(",")[1];
        }),"base64")});
      await p.getByAltText("题图预览").waitFor();
      await shot("01 校对试题");
      await click("确认入库");await click("已核对，继续入库");await button("顺序练习").waitFor();
      await click("顺序练习");
      const dialog=p.getByRole("dialog",{name:"题集练习"});
      await dialog.getByLabel("我的作答").fill("个人推导不可分享");
      await click("核对答案");await dialog.getByText("LRU 换出 2。").waitFor();
      await click("独立完成");await click("结束练习");
      await saved(()=>read().bookPractice?.length===1);
      assert.equal(read().notes.length,state.notes.length);
      assert.equal(JSON.parse(previewBackup(encodeBackup(read())).body).questionBanks[0].questions.length,3);
      await shot("02 练习进度");
      // Capture the actual download payload, without writing to the system Downloads folder.
      await p.evaluate(()=>{
        const fn=URL.createObjectURL.bind(URL);
        URL.createObjectURL=blob=>{window.qbOutput=blob.text();return fn(blob)};
        const click=HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click=function(){if(!this.download.endsWith(".zqb"))click.call(this)};
      });
      await click("导出分享");await click("导出题库");await p.getByText(/已请求保存/).waitFor();
      payload=await p.evaluate(()=>window.qbOutput);
      assert.doesNotMatch(payload,/个人推导|禁止发送|bookId|127\.0\.0\.1|apiKey|reviewSlots|attempts/);
      assert.equal(parseBank(payload).questions.length,3);
      await click("移除题库");await click("确认移除");
      await p.getByLabel("导入题库文件").setInputFiles({name:"sample.zqb",mimeType:"application/octet-stream",buffer:Buffer.from(payload)});
      await click("安装到我的题库");await p.getByText(/已练 1 \/ 3 题/).waitFor();
      await click("限时模拟");await click("开始模拟");
      await p.getByLabel("本题作答").fill("模拟解答");
      await click("标记检查");await click("保存退出");
      await saved(()=>read().bankPapers?.[0]?.answers[0].marked);
      ({p,click,button,shot}=await open(start));
      await click(/自编小卷 · 内存管理/);await click("继续模拟");
      assert.equal(await p.getByLabel("本题作答").inputValue(),"模拟解答");
      assert.equal(await p.getByText("LRU 换出 2。").count(),0);
      await shot("07 断点续考");
      await click("交卷");await click("交卷并核对");
      await click("需要重练");await click("完成自评");await p.getByText(/请先补全这道题/).waitFor();
      await p.getByLabel(/错因或提醒/).fill("LRU 命中后要更新次序");
      await click("完成自评");await click("确认保存自评");
      await saved(()=>read().bankReports?.length===1);
      assert.equal(read().bankReports[0].blank,2);
      assert.equal(read().bankReports[0].retry,1);
      assert.equal(read().bookPractice[0].attempts.length,2);
      assert.ok(!bankFile(read().questionBanks[0]).includes("模拟解答"));
      await p.getByText(/考点进度 ·/).click();await shot("08 考点进度");
      await click("总结回顾");await p.locator(".rv-practice").getByText(/地址转换|页面置换|自编小卷/).first().waitFor();
      console.log("拆题、答案匹配、模拟 AI 失败后重启续做、作答、导出隔离、重装、模拟续考、交卷自评和复盘通过");
    }catch(e){console.error((await p.locator("body").innerText()).slice(-490));await shot("检查中");throw e}
  });
}finally{server.close()}
if(keep)await writeFile(join(out,"自编小卷.zqb"),payload);
await desktop(exe,fixture(),async(start,read,library)=>{
  const {p,click,button,shot}=await open(start);
  try{
    await shot("03 我的题库");
    await p.getByLabel("导入题库文件").setInputFiles({name:"sample.zqb",mimeType:"application/octet-stream",buffer:Buffer.from(payload)});
    await button("安装到我的题库").waitFor();await shot("04 题库预览");await click("安装到我的题库");
    await p.getByText(/已练 0 \/ 3 题/).waitFor();
    await p.getByLabel("库内找题").fill("地址转换");await click("随机练 1 题");
    await p.getByAltText("练习题图").waitFor();await shot("05 题库练习");await click("退出练习");
    await p.getByLabel("库内找题").fill("FIFO");await click("顺序练习");
    await p.locator(".ex-dialog .katex").first().waitFor();await click("退出练习");
    await click("全部题库");await click("预览示例题库");await click("安装到我的题库");
    await saved(()=>read().questionBanks?.length===2);
    assert.equal(read().bookPractice?.length??0,0);
    await click("全部题库");await shot("06 两份题库");
    await click("备份与迁移");await click("选择文件夹");
    await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:18000});
    if(keep){
      await cp(join(library,"知时学习迁移副本"),join(out,"408 自编题库体验"),{recursive:true,force:false,errorOnExist:true});
    }else{
      const restored=await open(start,"learning");
      await restored.click(/自编小卷 · 内存管理/);await restored.p.getByText(/已练 0 \/ 3 题/).waitFor();
    }
    console.log("新库独立导入、筛选抽题、题图、可选示例和学习迁移通过");
  }catch(e){if(!p.isClosed()){console.error((await p.locator("body").innerText()).slice(-480));await shot("检查中")}throw e}
});
