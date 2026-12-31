// Simulated provider on loopback, a missing question and a deliberately misplaced answer.
import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {mkdir,cp} from "node:fs/promises";
import {createServer} from "node:http";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {parseReply,linkedBatch,sourceMap,relink,answerChoices} from "../../src/bankImport.ts";
import {bankFile,savedDraft} from "../../src/questionBank.ts";

const out=resolve("测试输出/逐题校对"),exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
await mkdir(out,{recursive:true});
const rows=[
  {number:"1",question:"队列中依次加入 A、B、C，最先取出谁？",answer:"A"},
  {number:"2",question:"栈中依次压入 A、B、C，最先弹出谁？",answer:"C"},
  {number:"3",question:"数组有 8 个元素，下标从 0 开始，末尾下标是多少？",answer:"7"}
];
const raw=rows.map(q=>q.number+". "+q.question+"\n答案："+q.answer).join("\n");
const reply=JSON.stringify([{...rows[0],answer:"C",topic:"队列"},{...rows[2],topic:"数组"}]);
const items=parseReply(reply,{raw}),batch=linkedBatch({raw},items,true);
assert.deepEqual(items.map(q=>q.answer),["","7"]);
assert.equal(parseReply(JSON.stringify([{...rows[0],answer:"A"}]),{raw:raw.replace("答案：A","答案：ABC")})[0].answer,"");
assert.equal(sourceMap([batch]).missing[0].item.number,"2");
assert.equal(sourceMap(relink([batch],items.map(q=>q.id),["merged"])).byId.get("merged").length,2);
assert.deepEqual(answerChoices("1. A\n1. B","甲卷")({...items[0],volume:"乙卷"}),[]);
const requests=[];
const server=createServer(async(req,res)=>{
  let body="";
  for await(const chunk of req)body+=chunk;
  requests.push(body);
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  res.end("data: "+JSON.stringify({choices:[{delta:{content:reply}}]})+"\n\ndata: [DONE]\n\n");
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
try{
  const state=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
  state.aiRoutes={...state.aiRoutes,ai:"api",notes:"api"};
  await desktop(exe,state,async(start,read,library)=>{
    let p;
    const click=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first().click();
    const input=name=>p.getByRole("textbox",{name,exact:true});
    const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
    const open=async()=>{
      p=await start();p.setDefaultTimeout(9000);
      await click("学习资料");await click("题库");
    };
    const saved=async test=>{
      for(let i=0;i<50;i++){if(test(read()))return;await wait(120)}
      assert.fail("草稿未按预期持久化");
    };
    try{
      await open();await click("创建题库");
      await input("题库名称").fill("自编 · 栈与队列校对练习");
      await input("试题原文").fill(raw);await click("加入待处理");
      await input("试题原文").fill("4. 仅本机拆题，栈的访问规则是什么？\n答案：后进先出");
      await p.getByText(/第 1 批 · 待处理/).click();await click("只让 AI 整理这批");
      await click("确认发送并整理");
      await p.getByText(/整理出 2 道题/).waitFor();
      assert.equal(requests.length,1);assert.doesNotMatch(requests[0],/仅本机拆题/);
      assert.equal(await input("参考答案与解析").inputValue(),"");
      await p.locator(".qb-original").evaluate(el=>el.scrollIntoView({block:"center"}));
      await shot("01 答案串题被拦截");
      await click("采用这份答案");assert.equal(await input("参考答案与解析").inputValue(),"A");
      await click("标为已核对");
      await saved(d=>d.bankDraft?.reviewed?.length===1);
      const draft=savedDraft(read().bankDraft);
      assert.equal(sourceMap(draft.pending).missing.length,1);
      assert.doesNotMatch(bankFile(draft.bank),/pending|reviewed|links|仅本机拆题/);
      await open();await click("继续整理");
      assert.match(await input("试题原文").inputValue(),/仅本机拆题/);
      await click("本地拆题");
      await p.locator(".qb-gaps>summary").click();await p.locator(".qb-gaps details>summary").click();
      await shot("02 补回遗漏题目");await click("按原文补入这题");
      assert.equal(await input("题干和选项").inputValue(),rows[1].question);
      await click(/导入原文/);await p.getByText("单独匹配答案表").click();
      await input("答案表").fill("2. C\n2. A");
      await click("按题号匹配");await click("下一题");
      assert.equal(await input("参考答案与解析").inputValue(),"C");
      await p.locator(".qb-original").getByText(/同一题号有不同答案/).waitFor();
      await p.locator(".qb-original").evaluate(el=>el.scrollIntoView({block:"center"}));
      await shot("03 答案表冲突");
      await saved(d=>d.bankDraft?.bank.questions.length===4&&!!d.bankDraft.answers);
      assert.equal(requests.length,1);
      if(process.argv.includes("--keep-example")){
        await click("保留草稿并返回");await click("备份与迁移");await click("选择文件夹");
        await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:18000});
        await cp(join(library,"知时学习迁移副本"),join(out,"校对体验"),{recursive:true,force:false,errorOnExist:true});
      }
      console.log("单批范围、阻止串题、原文恢复、重开草稿、补漏与冲突对照通过");
    }catch(e){
      if(p&&!p.isClosed()){console.error((await p.locator("body").innerText()).slice(-450));await shot("检查中")}
      throw e;
    }
  });
}finally{server.close()}
