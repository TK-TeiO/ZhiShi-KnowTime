// Two synthetic textbook pages, a second volume and a fresh offline recipient.
import assert from "node:assert/strict";
import {mkdir,writeFile,cp} from "node:fs/promises";
import {resolve,join} from "node:path";
import {createServer} from "node:http";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {blankBank,bankFile,parseBank,savedDraft,references} from "../../src/questionBank.ts";
import {queueBatches,localQuestions,bodyText,linkedBatch,parseReply,sourceMap,relink} from "../../src/bankImport.ts";
import {resolveEdge} from "../../src/bankEdges.ts";
import {encodeBackup,previewBackup} from "../../src/libraryBackup.ts";

const first="有一个空队列，依次放入甲、乙、丙，";
const lead="取出一个元素后，队首是谁？",second="空栈先压入甲再压入乙，弹出谁？";
const a="1. "+first,b=lead+"\n答案：乙\n2. "+second+"\n答案：乙先出栈";
const page=(raw,n,id="a")=>({raw,ref:{id:id.repeat(64),page:n,y:0,term:""}});
const two=[page(a,1),page(b,2)];
function processRows(rows){
  const bank={...blankBank(),title:"自编卷"};
  const pending=queueBatches([],rows,"甲卷").map(batch=>{
    const raw=bodyText(batch);
    const items=raw?localQuestions({...batch,raw,edge:undefined}):[];
    bank.questions.push(...items);
    return linkedBatch(batch,items,false);
  });
  return {bank,pending,answers:""};
}
const draft=processRows(two);
const apply=(d,action,n=1)=>({...d,...resolveEdge(d,n,action).next});
const restored=d=>savedDraft(JSON.parse(JSON.stringify(d)));
assert.equal(localQuestions(two[1]).length,1); // legacy drafts must keep their old row numbers
assert.equal(draft.bank.questions[1].question,second);
assert.equal(draft.bank.questions[1].answer,"乙先出栈");
assert.equal(sourceMap(draft.pending).edges.length,1);
for(const row of [page(b,3),page(b,2,"b"),{raw:b},page("2. 下一题",2)]){
  assert.equal(queueBatches([], [two[0],row],"甲卷")[1].edge,undefined);
}
assert.equal(queueBatches([draft.pending[0]],[two[1]],"乙卷")[1].edge,undefined);
const moved=restored(draft);moved.bank.questions[0].volume="乙卷";
assert.throws(()=>apply(moved,"question"),/同卷/);
const ambiguous=restored(draft);
ambiguous.pending=relink(ambiguous.pending,[draft.bank.questions[0].id],["one","two"]);
assert.throws(()=>apply(ambiguous,"question"),/同卷/);
const joined=restored(apply(draft,"question"));
assert.equal(joined.bank.questions[0].question,first+"\n"+lead);
assert.equal(joined.bank.questions[0].answer,"乙");
assert.equal(references(joined.bank.questions[0]).length,2);
assert.throws(()=>apply(joined,"question"));
assert.deepEqual(restored(apply(joined,"undo")),restored(draft));
assert.doesNotMatch(bankFile(joined.bank),/edge|ref|source|links|pending/);
const edited=restored(joined);edited.bank.questions[0].question+="改";
assert.throws(()=>apply(edited,"undo"),/改动/);
const skipped=restored(apply(draft,"skip"));
assert.equal(skipped.pending[1].edge,"skip");
assert.equal(apply(skipped,"open").pending[1].edge,"open");
assert.equal(apply(draft,"own").bank.questions[1].question,lead);
const three=processRows([{raw:"1. 题干\n答案：开头"},{raw:"中段"},{raw:"末尾"}]);
const long=apply(apply(three,"answer"),"answer",2);
assert.equal(long.bank.questions[0].answer,"开头\n中段\n末尾");
assert.throws(()=>apply(long,"undo"),/最后一页/);
assert.deepEqual(restored(apply(apply(long,"undo",2),"undo")),restored(three));
const part=draft.pending[1],body=bodyText(part);
assert.doesNotMatch(body,/队首/);
const items=parseReply(JSON.stringify([{number:"2",question:second,answer:"乙先出栈"}]),{raw:body});
const ai=sourceMap([draft.pending[0],linkedBatch(part,items,true)]);
assert.equal(ai.byId.get(items[0].id)[0].item.question,second);
assert.equal(ai.missing.length,0);
assert.equal(ai.edges[0].item.question,lead);
console.log("接续、异卷和断页、旧稿、修改保护、三页撤回与模型原文行号通过");
if(process.argv.includes("--unit"))process.exit(0);

const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
const out=resolve("测试输出/跨页接续"+(keep?"":"/候选"));
await mkdir(out,{recursive:true});
let payload;
async function scenario(work,state=fixture()){
  await desktop(exe,state,async(start,read,library)=>{
    let p;
    const btn=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first();
    const click=name=>btn(name).click();
    const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
    async function open(){
      p=await start();p.setDefaultTimeout(10000);
      await click("学习资料");await p.locator(".tb-shelf").waitFor();
      return p;
    }
    async function saved(test){
      for(let i=0;i<60;i++){if(test(read()))return;await wait(120)}
      assert.fail("学习库未保存预期结果");
    }
    try{await work({open,read,library,click,shot,saved})}
    catch(e){
      if(p&&!p.isClosed()){console.error((await p.locator("body").innerText()).slice(-750));await shot("检查中")}
      throw e;
    }
  });
}
await scenario(async({open,read,library,click,shot,saved})=>{
  let p=await open();
  await writeFile(join(library,"示例.md"),"# "+a+"\n\n# "+lead+"\n\n答案：乙\n\n2. "+second+"\n\n答案：乙先出栈");
  await click("导入资料");await p.getByLabel("MD 阅读页 1",{exact:true}).waitFor();
  await click("索引");await click("选择整本");await click("读取所选页原文");
  await p.getByText(/可搜索 2 \/ 2 页/).first().waitFor();
  await click("书架");await click("题库");await click("创建题库");
  await p.getByLabel("题库名称").fill("自编 · 两页三题");
  await p.getByLabel("导入卷名").fill("甲卷");
  await p.getByLabel("结束页").fill("2");await click("追加试题页");await click("本地拆题");
  await click("确认入库");await p.getByRole("alert").filter({hasText:"请先处理页首文字"}).waitFor();
  await p.locator(".qb-edges").evaluate(el=>el.scrollIntoView({block:"center"}));
  await shot("01 两页对照");
  for(const n of [1,2]){
    await p.locator(".qb-edge-pair").getByRole("button",{name:new RegExp("第 "+n+" 页")}).click();
    await p.waitForFunction(()=>document.querySelector("dialog[open] canvas:not([hidden])")?.width>500);
    if(n===2)await shot("02 本机原页");
    await click("关闭原页");
  }
  await click("接到上题");await click("取消");
  await click("接到上题");await click("确认接续");
  await saved(d=>d.bankDraft?.pending[1]?.edge==="question");
  const backup=JSON.parse(previewBackup(encodeBackup(read())).body);
  assert.equal(backup.bankDraft.pending[1].edge,"question");
  assert.deepEqual(references(backup.bankDraft.bank.questions[0]).map(r=>r.page),[1,2]);
  p=await open();await click("题库");await click("继续整理");
  await click("撤回接续");
  assert.equal(await p.getByLabel("题干和选项").inputValue(),first);
  await click("略过这段");await click("重新核对页首");await click("接到上题");await click("确认接续");
  await p.locator(".qb-original").evaluate(el=>el.scrollIntoView({block:"center"}));
  await shot("03 接续后校对");
  await click(/导入原文/);await p.getByLabel("导入卷名").fill("乙卷");
  await p.getByLabel("试题原文").fill("1. 长度为三的数组有几个元素？\n答案：三个");
  await click("本地拆题");await saved(d=>d.bankDraft?.bank.questions.length===3);
  if(keep){
    await p.getByLabel("导入卷名").fill("甲卷");
    await saved(d=>d.bankDraft?.volume==="甲卷");
    await click("保留草稿并返回");await click("备份与迁移");await click("选择文件夹");
    await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:20000});
    await cp(join(library,"知时学习迁移副本"),join(out,"接续体验"),{recursive:true,force:false,errorOnExist:true});
    await click("继续整理");
  }
  await click("确认入库");await saved(d=>!d.bankDraft&&d.questionBanks?.length===1);
  const qs=read().questionBanks[0].questions;
  assert.deepEqual(qs.map(q=>[q.number,q.question,q.answer]),[
    ["1",first+"\n"+lead,"乙"],["2",second,"乙先出栈"],["1","长度为三的数组有几个元素？","三个"]]);
  await click("顺序练习");
  assert.equal(await p.locator(".ex-ref").count(),2);
  await click("退出练习");
  await p.evaluate(()=>{
    const make=URL.createObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click;
    URL.createObjectURL=blob=>{window.output=blob.text();return make(blob)};
    HTMLAnchorElement.prototype.click=function(){if(!this.download.endsWith(".zqb"))click.call(this)};
  });
  await click("导出分享");await click("导出题库");await p.waitForFunction(()=>!!window.output);
  payload=await p.evaluate(()=>window.output);
  assert.doesNotMatch(payload,/source|extraRefs|pending|edge|links|示例\.md|bookPractice/);
  assert.equal(parseBank(payload).questions.length,3);
  await writeFile(join(out,"两页三题.zqb"),payload);
});
await scenario(async({open,click,shot,saved})=>{
  const p=await open();await click("题库");
  await p.getByLabel("导入题库文件").setInputFiles(join(out,"两页三题.zqb"));
  await click("安装到我的题库");await click("顺序练习");
  const dialog=p.getByRole("dialog",{name:"题集练习"});
  assert.match(await dialog.innerText(),/取出一个元素后，队首是谁/);
  assert.equal(await dialog.locator(".ex-ref").count(),0);
  await dialog.getByLabel("我的作答").fill("取出甲后，队首为乙。");await click("核对答案");
  assert.equal(await dialog.locator(".ex-callout .ex-prose").innerText(),"乙");
  await click("独立完成");
  await saved(d=>d.bookPractice?.[0]?.attempts?.length===1);
  await shot("04 离线作答");
});
console.log("两页索引、原页预览、重启撤回、异卷同号、分享文件与独立学习库离线重做通过");

const requests=[];
const server=createServer(async(req,res)=>{
  let input="";
  for await(const c of req)input+=c;
  requests.push(input);
  const content=JSON.stringify([{number:"2",question:second,answer:"乙先出栈"}]);
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
try{
  const state=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
  state.aiRoutes={...state.aiRoutes,ai:"api",notes:"api"};
  await scenario(async({open,click,saved,shot})=>{
    const p=await open();await click("题库");await click("创建题库");
    for(const raw of [a,b]){
      await p.getByLabel("试题原文").fill(raw);await click("加入待处理");
    }
    await p.getByText(/第 2 批 · 待处理/).click();
    const box=p.getByRole("checkbox",{name:"单独核对页首"});
    assert.ok(await box.isChecked());
    await box.uncheck();await click("只让 AI 整理这批");
    const preview=p.getByRole("alertdialog").locator("pre");
    assert.equal(await preview.innerText(),b);await click("取消");
    assert.equal(requests.length,0);
    await box.check();await click("只让 AI 整理这批");
    assert.equal(await preview.innerText(),body);
    await shot("05 发送范围");await click("确认发送并整理");
    await saved(d=>d.bankDraft?.pending[1]?.done);
    assert.equal(requests.length,1);
    assert.doesNotMatch(requests[0],/队首|空队列/);
    assert.match(requests[0],/空栈先压入/);
    assert.equal(await p.getByRole("button",{name:"接到上题",exact:true}).count(),0);
    await click(/导入原文/);await click("本地拆题");
    await click("接到上题");await click("确认接续");
    await saved(d=>d.bankDraft?.bank.questions.find(q=>q.number==="1")?.answer==="乙");
    assert.equal(requests.length,1);
    console.log("本机模拟服务验证单批预览、取消、续文隔离与逆序处理通过");
  },state);
}finally{server.close()}
