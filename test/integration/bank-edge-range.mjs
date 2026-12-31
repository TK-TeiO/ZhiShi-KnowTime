// All content is synthetic. The first line and footer must stay in the local draft.
import assert from "node:assert/strict";
import {mkdir,cp,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {blankBank,bankFile,parseBank,references,savedDraft} from "../../src/questionBank.ts";
import {localQuestions,bodyText,queueBatches,linkedBatch,sourceMap,relink} from "../../src/bankImport.ts";
import {edgeText,resolveEdge,selectEdgeRange} from "../../src/bankEdges.ts";
import {previewBackup,encodeBackup} from "../../src/libraryBackup.ts";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";

const title="自编 · 链表与数组";
const start="单链表的表头依次插入甲、乙、丙，",stem="从头到尾的顺序是什么？",answer="丙、乙、甲。";
const header="数据结构专项 · 第 2 页",footer="本页到此结束";
const next="数组有六项，下标从 0 开始，末项下标是多少？";
const lines=[header,stem,"答案："+answer,footer,"2. "+next,"答案：5"];
const first="1. "+start;
function split(){
  const bank={...blankBank(),title};
  const pages=[first,lines.join("\n")].map((raw,i)=>({raw,ref:{id:"b".repeat(64),page:i+1,y:0,term:""}}));
  const pending=queueBatches([],pages,"甲卷").map(batch=>{
    const items=localQuestions({...batch,edge:undefined,raw:bodyText(batch)});
    bank.questions.push(...items);
    return linkedBatch(batch,items,false);
  });
  return {bank,pending,answers:""};
}
const initial=split(),[one,two]=initial.pending;
const text=edgeText(two);
assert.equal(text,lines.slice(0,4).join("\n"));
const span=s=>[text.indexOf(s),text.indexOf(s)+s.length];
const question=span(stem),solution=span(answer);
const pick=range=>({...initial,pending:[one,selectEdgeRange(two,range)]});
const apply=(draft,action)=>({...draft,...resolveEdge(draft,1,action).next});
const reopen=d=>savedDraft(JSON.parse(JSON.stringify(d)));
const partial=reopen(pick({question,answer:solution}));
assert.equal(partial.pending[1].edge,"open");
const joined=reopen(apply(partial,"question"));
const [q,following]=joined.bank.questions;
assert.equal(q.question,start+"\n"+stem);
assert.equal(q.answer,answer);
assert.equal(following.question,next);
assert.equal(following.answer,"5");
assert.equal(references(q).length,2);
assert.equal(sourceMap(joined.pending).byId.get(q.id)[1].raw,two.raw);
assert.deepEqual(reopen(apply(joined,"undo")),partial);
assert.equal(relink(joined.pending,[q.id],["subA","subB"])[1].edgeRange,undefined);
assert.throws(()=>selectEdgeRange(joined.pending[1],{question}),/撤回/);
assert.throws(()=>apply(partial,"answer"),/清空/);
const changed=reopen(joined);
changed.bank.questions[0].answer="已手动修订";
assert.throws(()=>apply(changed,"undo"),/已改动/);
for(const range of [{question},{answer:solution}]){
  const before=pick(range),after=apply(before,"question");
  assert.equal(after.bank.questions[0].question,range.question?q.question:start);
  assert.equal(after.bank.questions[0].answer,range.answer?answer:"");
  assert.deepEqual(reopen(apply(reopen(after),"undo")),reopen(before));
}
for(const invalid of [{},{question,answer:question},{question:[0,0]},{answer:[-1,2]},
  {answer:[0,1.5]},{question:[0,two.raw.length]},{question:[header.length,header.length+1]}]){
  assert.throws(()=>pick(invalid));
}
assert.throws(()=>selectEdgeRange({...two,raw:"📘"+two.raw},{question:[1,2]}));
const noCut=pick(undefined);
assert.deepEqual(reopen(noCut),reopen(initial));
assert.match(apply(noCut,"question").bank.questions[0].question,/数据结构专项/);
const clean=bankFile(joined.bank);
assert.doesNotMatch(clean,/数据结构专项|本页到此结束|edgeRange|source|pending/);
assert.equal(parseBank(clean).questions[0].answer,answer);
console.log("页首选段、原文保留、独立选题干或答案、越界重叠、撤回与导出隔离通过");
if(process.argv.includes("--unit"))process.exit(0);

const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
const out=resolve("测试输出/页首选段"+(keep?"":"/候选"));
await mkdir(out,{recursive:true});
await desktop(exe,fixture(),async(startApp,read,library)=>{
  let p;
  const click=name=>p.getByRole("button",{name,exact:true}).first().click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  async function open(){
    p=await startApp();p.setDefaultTimeout(10000);
    await click("学习资料");await p.locator(".tb-shelf").waitFor();
  }
  async function saved(test){
    for(let i=0;i<60;i++){if(test(read()))return;await wait(120)}
    assert.fail("选段和草稿未按预期保存");
  }
  async function select(s){
    await p.getByLabel("选取页首原文").evaluate((el,value)=>{
      const i=el.value.indexOf(value);
      if(i<0)throw Error("未找到自编文字");
      el.focus();el.setSelectionRange(i,i+value.length);
    },s);
  }
  try{
    await open();
    await writeFile(join(library,"示例.md"),"# "+first+"\n\n# "+lines.join("\n\n"));
    await click("导入资料");await p.getByLabel("MD 阅读页 1",{exact:true}).waitFor();
    await click("索引");await click("选择整本");await click("读取所选页原文");
    await p.getByText(/可搜索 2 \/ 2 页/).first().waitFor();
    await click("书架");await click("题库");await click("创建题库");
    await p.getByLabel("题库名称").fill(title);
    await p.getByLabel("结束页").fill("2");await click("追加试题页");await click("本地拆题");
    await click("只接部分文字");
    await select(stem);await click("选为题干");
    await select(stem);await click("选为答案");
    await p.locator(".qb-range-editor [role=alert]").filter({hasText:"不能选中同一段"}).waitFor();
    await select(answer);await click("选为答案");
    await click("清除答案选段");await select(answer);await click("选为答案");
    await saved(d=>!!d.bankDraft?.pending[1]?.edgeRange?.answer);
    await open();await click("题库");await click("继续整理");
    await p.locator(".qb-selection").last().waitFor();
    assert.deepEqual(await p.locator(".qb-selection pre").allTextContents(),[stem,answer]);
    await p.locator(".qb-edges").evaluate(el=>el.scrollIntoView({block:"center"}));
    await shot("01 分别选题干与答案");
    await click("接入所选文字");
    const preview=await p.getByRole("alertdialog").locator("pre").innerText();
    assert.ok(preview.includes(answer)&&preview.includes(stem));
    assert.doesNotMatch(preview,/数据结构专项|本页到此结束/);
    await shot("02 核对接续结果");await click("取消");
    await click("接入所选文字");await click("确认接续");
    await saved(d=>d.bankDraft?.pending[1]?.edge==="question");
    const copy=JSON.parse(previewBackup(encodeBackup(read())).body);
    assert.deepEqual(copy.bankDraft.pending[1].edgeRange,read().bankDraft.pending[1].edgeRange);
    await open();await click("题库");await click("继续整理");await click("撤回接续");
    assert.equal(await p.getByLabel("题干和选项").inputValue(),start);
    assert.deepEqual(await p.locator(".qb-selection pre").allTextContents(),[stem,answer]);
    if(keep){
      await saved(d=>d.bankDraft?.pending[1]?.edge==="open");
      await click("保留草稿并返回");await click("备份与迁移");await click("选择文件夹");
      await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:20000});
      await cp(join(library,"知时学习迁移副本"),join(out,"选段体验"),{recursive:true,force:false,errorOnExist:true});
      await click("继续整理");
    }
    await click("接入所选文字");await click("确认接续");
    await p.locator(".qb-original").evaluate(el=>el.scrollIntoView({block:"center"}));
    await shot("03 原文与成品");
    await click("确认入库");await saved(d=>!d.bankDraft&&d.questionBanks?.length===1);
    const bank=read().questionBanks[0],shared=bankFile(bank);
    assert.equal(bank.questions[0].question,q.question);
    assert.equal(bank.questions[0].answer,answer);
    assert.equal(bank.questions[1].question,next);
    assert.equal(references(bank.questions[0]).length,2);
    assert.doesNotMatch(shared,/数据结构专项|本页到此结束|edgeRange|source|pending/);
    await writeFile(join(out,"链表与数组.zqb"),shared);
    console.log("两页原书、重叠提示、选段重开、接续预览与取消、备份、重启撤回和成品核对通过");
  }catch(err){
    if(p&&!p.isClosed()){console.error((await p.locator("body").innerText()).slice(-620));await shot("检查中")}
    throw err;
  }
});
