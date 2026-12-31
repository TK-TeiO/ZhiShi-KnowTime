// node --experimental-strip-types test/desktop/history-import.mjs [desktop executable]
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";
import {historyRows,historyBatches,historyResults,historyPrompt} from "../../src/historyAI.ts";
import {compileNote} from "../../src/noteIntake.ts";
import {encodeNote,decodeNote} from "../../src/noteFormat.ts";

function chat(title,q,a){
  const message=(role,part)=>({author:{role},content:{content_type:"text",parts:[part]}});
  return {title,current_node:"a",mapping:{q:{message:message("user",q)},a:{parent:"q",message:message("assistant",a)},
    unused:{parent:"q",message:message("assistant","弃用分支")}}};
}
const text=JSON.stringify([
  chat("【虚构】队列练习","甲乙依次入队，谁先离开？","先入先出，甲先离开。"),
  chat("【虚构】今晚安排","今天吃什么？","吃面。"),
  chat("不发送","测试取消勾选","排除的正文"),
  chat("自动排除","password="+"x".repeat(14),"不应发送")
]);
const reply=JSON.stringify({results:[{id:1,title:"【虚构】队列的顺序",category:["数据结构","队列"],tags:["先进先出"],
 blocks:[{type:"markdown",content:"先入队的甲先离开。"},
 {type:"steps",title:"模拟出队",steps:[{label:"入队",detail:"甲、乙依次进入"},{label:"出队",detail:"甲离开，乙留下"}]}]},
 {id:2,skip:"临时生活安排"}]});
const {rows,protectedCount}=await historyRows([new File([text],"conversations-001.json")]);
assert.equal(rows.length,3);assert.equal(protectedCount,1);
const selected=rows.slice(0,2);
const prompt=historyPrompt(selected);
assert.doesNotMatch(prompt,/弃用分支|排除的正文|password|不应发送|今晚安排/);
assert.throws(()=>historyResults(selected,'{"results":[]}'));
assert.throws(()=>historyResults(selected,reply.replace('"id":2','"id":1')));
const results=historyResults(selected,reply);
assert.equal(results[1].reason,"临时生活安排");
const note=compileNote(results[0].note,[],[],"demo","2026-01-01");
assert.match(decodeNote(encodeNote(note),note.day).document.pages[1].answer,/zhishi-steps/);
assert.throws(()=>compileNote(results[0].note,[note],[],"again",note.day),/已有相同/);
const long="计".repeat(53000);
const mixed=await historyRows([new File([long],"a.md"),new File(['[{"title":"Prompted test","response":"sample"}]'],"MyActivity.json")]);
assert.equal(mixed.rows.at(-1).source,"Gemini 官网");
assert.equal(mixed.rows.slice(0,-1).map(r=>r.text).join(""),long);
assert.ok(historyBatches(mixed.rows).every(batch=>Buffer.byteLength(historyPrompt(batch))<150000));
console.log("通过 · 分支、范围、凭据、格式错误、去重、长文、笔记往返");
if(!process.argv[2])process.exit(0);

const out=resolve("测试输出","个人中心导入");
await mkdir(out,{recursive:true});
const file=join(out,"conversations-001.json");
await writeFile(file,text);
const requests=[];
let mode="delay";
const server=createServer(async(req,res)=>{
  let body="";
  for await(const chunk of req)body+=chunk;
  requests.push(body);
  const content=mode==="invalid"?"{}":reply;
  if(mode==="delay")await delay(1300);
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
});
await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
try{
  const data=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
  data.aiRoutes={...data.aiRoutes,ai:"api",notes:"api"};
  const notes=state=>state.notes.filter(n=>n.kind==="知识笔记");
  await desktop(resolve(process.argv[2]),data,async(start,read)=>{
    const p=await start();p.setDefaultTimeout(12000);
    const click=name=>p.getByRole("button",{name,exact:true}).click();
    const snap=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
    const dialog=p.getByRole("dialog",{name:"导入数据",exact:true});
    const before=notes(read()).length;
    try{
      await click("个人中心");
      await snap("01-入口");
      const chooser=p.waitForEvent("filechooser");
      await click("导入数据");
      await (await chooser).setFiles(file);
      await dialog.getByText(/疑似含密钥/).waitFor();
      await dialog.getByLabel("不发送",{exact:true}).uncheck();
      await snap("02-范围");
      assert.equal(requests.length,0);
      await click("AI 整理");
      for(let i=0;i<50&&!requests.length;i++)await delay(60);
      assert.equal(requests.length,1);
      await click("停止");
      await dialog.getByRole("alert").waitFor();
      mode="invalid";
      await click("AI 整理");
      await dialog.getByText(/模型返回格式不完整/).waitFor();
      mode="ok";
      await click("AI 整理");
      await dialog.getByText(/建议保留 1 篇/).waitFor();
      await snap("03-确认前");
      assert.equal(requests.length,3);
      for(const request of requests){
        assert.match(request,/甲乙依次入队/);
        assert.doesNotMatch(request,/弃用分支|禁止发送的虚构手记|排除的正文|password|不应发送|今晚安排/);
      }
      assert.equal(notes(read()).length,before);
      await click("确认入库");
      await dialog.waitFor({state:"hidden"});
      await p.locator(".kn-reader").getByText(/先入队的甲先离开/).first().waitFor();
      await snap("04-结果");
      const after=notes(read());
      assert.equal(after.length,before+1);
      assert.equal(after[0].document.pages.length,2);
      await writeFile(join(out,"【虚构】队列的顺序.zsn"),encodeNote(after[0]));
      const reopened=await start();
      await reopened.getByRole("button",{name:"知识笔记",exact:true}).waitFor();
      assert.equal(notes(read())[0].document.title,"【虚构】队列的顺序");
      console.log("通过 · 文件选择、模拟接口、停止、失败重试、预览确认、保存、重启");
    }catch(err){
      if(!p.isClosed()){await snap("检查");console.log((await p.locator("body").innerText()).slice(-470))}
      throw err;
    }
  });
}finally{server.close();server.closeAllConnections()}
