import assert from "node:assert/strict";
import {createServer} from "node:http";
import {join,resolve} from "node:path";
import {mkdir,writeFile,cp} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {workList,insertBatch} from "../../src/bankQueue.ts";
import {savedDraft,blankBank,bankFile} from "../../src/questionBank.ts";
import {encodeBackup,previewBackup} from "../../src/libraryBackup.ts";
import {encodeNote} from "../../src/noteFormat.ts";
import {collectPages} from "../../src/studyPages.ts";

const topic="循环队列",explain="预留一个空位，可以用队尾的下一个位置判断队满。";
const rows=[
  ["循环队列长十，留一格，能放几个元素？","九个"],
  ["栈先压入甲，再压入乙。第一次弹出谁？","乙"],
  ["二叉树每个结点至多有几个孩子？","两个"],
  ["本地专用题，三个顶点构成的简单无向完全图有几条边？","三条"],
];
const texts=rows.map(([q,answer],i)=>(i+1)+". "+q+"\n答案："+answer);
const saved=savedDraft({bank:blankBank(),answers:"",pending:texts.map((raw,i)=>({raw,done:i===0,failed:i<2}))});
assert.equal(saved.pending[0].failed,undefined);
assert.equal(saved.pending[1].failed,true);
assert.deepEqual(workList(saved.pending,[2,0,2,1]).map(x=>x.raw),[texts[1],texts[2]]);
const qs=[{id:"a"},{id:"c"}];
insertBatch(qs,[{}, {},{done:true,links:[{id:"c",row:0}]}],1,[{id:"b"}]);
assert.deepEqual(qs.map(q=>q.id),["a","b","c"]);
const source={id:"b".repeat(64),page:2,y:0,term:"测试定位",label:"仅供本机"};
const thread={id:"saved",title:"测试",messages:[
  {role:"user",text:"第一问",bookRefs:[source]},{role:"assistant",text:"第一答"},
  {role:"user",text:"第二问"},{role:"assistant",text:"第二答"}
]};
assert.deepEqual(collectPages(thread,"2026-01-02").document.bookRefs,[source]);
assert.equal(collectPages(thread,"2026-01-02",3,true).document.bookRefs,undefined);
console.log("按批选择、失败标记、插入顺序和单轮出处通过");
if(process.argv.includes("--unit"))process.exit(0);
const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
const out=resolve("测试输出/教材关联与分批"+(keep?"":"/候选"));
await mkdir(out,{recursive:true});
const calls=[];
let fail=true;
const server=createServer(async(req,res)=>{
  let body="";
  for await(const chunk of req)body+=chunk;
  calls.push(body);
  let content=explain;
  if(body.includes("试卷原文整理")){
    const i=rows.findIndex(([q])=>body.includes(q));
    if(i===1&&fail){content="[]";fail=false}
    else if(i>=0)content=JSON.stringify([{number:String(i+1),question:rows[i][0],answer:rows[i][1],topic:[topic,"栈","树","图"][i]}]);
  }
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
try{
  const state=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
  state.aiRoutes={...state.aiRoutes,ai:"api",notes:"api"};
  await desktop(exe,state,async(start,read,library)=>{
    let p;
    const button=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first();
    const click=name=>button(name).click();
    const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
    async function open(){
      p=await start();p.setDefaultTimeout(10000);
      await click("学习资料");await p.locator(".tb-shelf").waitFor();
    }
    async function saved(test){
      for(let i=0;i<80;i++){if(test(read()))return;await wait(100)}
      assert.fail("未找到预期记录");
    }
    const page=()=>p.getByLabel("MD 阅读页 1",{exact:true});
    try{
      await open();
      await writeFile(join(library,"示例.md"),"# 1. "+rows[0][0]+"\n\n答案："+rows[0][1]);
      await click("导入资料");await page().waitFor();await button("摘录 / 提问").click();
      await click("书架");await click("题库");await click("创建题库");
      await p.getByLabel("题库名称").fill("自编 · 数据结构四题");
      await click("追加试题页");
      for(const t of texts.slice(1)){await p.getByLabel("试题原文").fill(t);await click("加入待处理")}
      await p.getByLabel("试题原文").fill("仅在输入框暂存");
      for(const n of [1,2,3])await p.getByLabel("选择第 "+n+" 批").check();
      await click("预览 AI 整理选中批次");
      const preview=()=>p.getByRole("alertdialog").locator("pre").innerText();
      assert.equal(await preview(),texts.slice(0,3).join("\n\n"));
      assert.match(await p.getByRole("alertdialog").innerText(),/可定位到 1 个原页。预计 3 次请求，含指令约 \d+ 字符。实际用量及费用未知/);
      await shot("01 勾选三批");await click("取消");assert.equal(calls.length,0);
      await click("预览 AI 整理选中批次");await click("确认发送并整理");
      await p.getByText(/第 2 批未取得可用结果/).waitFor();
      await saved(d=>d.bankDraft?.pending[1].failed&&d.bankDraft.pending[2].done);
      assert.equal(calls.length,3);
      for(const [i,body] of calls.entries()){
        assert.match(body,new RegExp(rows[i][0]));assert.doesNotMatch(body,/本地专用题|仅在输入框暂存|禁止发送/);
      }
      await open();await click("题库");await click("继续整理");
      await p.locator(".qb-batch-selection").evaluate(e=>e.scrollIntoView({block:"center"}));
      await shot("02 重开只重试失败项");await click("预览重试失败批次");
      assert.equal(await preview(),texts[1]);await click("确认发送并整理");
      await saved(d=>d.bankDraft?.bank.questions.length===3);
      assert.deepEqual(read().bankDraft.bank.questions.map(q=>q.number),["1","2","3"]);
      assert.equal(calls.length,4);
      await click(/导入原文/);assert.equal(await p.getByLabel("试题原文").inputValue(),"仅在输入框暂存");
      await p.getByLabel("试题原文").fill("");await click("本地拆题");await click("确认入库");
      await saved(d=>d.questionBanks?.[0]?.questions.length===4);
      const bank=read().questionBanks[0],ref=bank.questions[0].source;
      assert.ok(ref);assert.doesNotMatch(bankFile(bank),/failed|pending|source/);
      await click("顺序练习");await p.locator(".ex-ref").first().click();await page().waitFor();
      await click("收起");await click("练习");
      const search=p.getByLabel("查找关联题");
      await search.fill("二叉树");
      const matched=p.locator(".ex-related");
      await matched.nth(1).waitFor();assert.match(await matched.first().innerText(),/本页已关联/);
      assert.match(await matched.nth(1).innerText(),/题目匹配/);
      assert.equal(await matched.getByText("关联本页").count(),0);
      assert.doesNotMatch((await matched.allInnerTexts()).join(""),/九个|两个/);
      await shot("03 从原页找题");
      await click("去练习");await p.getByLabel("我的作答").fill("九个");
      await click("核对答案");assert.ok(await button("独立完成").isDisabled());
      await click("借助提示");await click("退出练习");
      await saved(d=>d.bookPractice?.[0]?.attempts.length===1);
      await click("摘录 / 提问");await p.getByLabel("教材摘录").fill("请解释循环队列为什么会预留一格。");
      await click("带入知识问答");await button("移除出处").waitFor();
      assert.doesNotMatch(await p.getByLabel("输入问题",{exact:true}).inputValue(),/示例|九个/);
      await click("发送");await button("存为笔记").waitFor();
      assert.equal(calls.length,5);
      assert.doesNotMatch(calls.at(-1),/禁止发送|示例\.md|bookRefs|本地专用题|九个/);
      assert.ok(!calls.at(-1).includes(ref.id));
      await shot("04 提问带本机出处");
      await click("存为笔记");await click("保存笔记");
      const find=d=>d.notes.find(n=>n.kind==="知识笔记");
      await saved(d=>!!find(d));
      const note=find(read());assert.equal(note.document.bookRefs[0].id,ref.id);
      assert.ok(!encodeNote(note).includes(ref.id));
      const restored=JSON.parse(previewBackup(encodeBackup(read())).body);
      assert.equal(restored.chat.threads.find(t=>t.id==="initial").messages[0].bookRefs[0].id,ref.id);
      await button(/回到资料原文/).waitFor();await shot("05 笔记回原文");
      await click(/回到资料原文/);await page().waitFor();
      await open();await click("知识问答");await click(/回到原页 ·/);await page().waitFor();
      await click("练习");await p.locator(".ex-related").first().waitFor();
      if(keep){
        await click("书架");await click("备份与迁移");await click("选择文件夹");
        await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:20000});
        await cp(join(library,"知时学习迁移副本"),join(out,"教材练习体验"),{recursive:true,force:false,errorOnExist:true});
      }
      console.log("桌面多选、取消、失败隔离、重启重试、教材练习、模拟问答、笔记回原页、备份与本机出处隔离通过");
    }catch(error){
      if(p&&!p.isClosed()){console.error((await p.locator("body").innerText()).slice(-700));await shot("检查中")}
      throw error;
    }
  });
}finally{server.close()}
