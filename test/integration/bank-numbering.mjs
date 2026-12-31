// Numbered conditions, explicit answers and gaps in a reordered model reply.
import assert from "node:assert/strict";
import {blankBank,bankFile,savedDraft} from "../../src/questionBank.ts";
import {sourceMap,localQuestions,linkedBatch,relink,parseReply,pairAnswers} from "../../src/bankImport.ts";
import {numberingOptions,changeNumbering} from "../../src/bankNumbering.ts";
import {resolveEdge} from "../../src/bankEdges.ts";
import {encodeBackup,previewBackup} from "../../src/libraryBackup.ts";
import {fixture} from "./flow.mjs";

const stem="依次执行下列操作，最后的队首是谁？";
const one="  1） 放入甲、乙",two="2、取出一个元素";
const raw=["第 8 题 "+stem,one,two,"答案：乙","第 9 题 另一道题","答案：丙"].join("\n");
const full=[stem,one,two].join("\n");
function make(input=raw,reply){
  const batch={raw:input,volume:"甲卷"};
  const questions=reply?parseReply(JSON.stringify(reply),batch):localQuestions(batch);
  return {bank:{...blankBank(),title:"自编列表题",questions},pending:[linkedBatch(batch,questions,!!reply)],answers:""};
}
const q=(d,i=0)=>d.bank.questions[i];
const reopen=d=>savedDraft(JSON.parse(JSON.stringify(d)));
const change=(d,dir="next",i=0)=>({...d,...changeNumbering(d,q(d,i).id,dir).next});
const draft=make();
assert.ok(numberingOptions(draft).get(q(draft).id).suspect);
const first=change(draft,"previous",1);
assert.equal(q(first).question,stem+"\n"+one);
const joined=reopen(change(first));
assert.equal(q(joined).question,full);
assert.equal(q(joined).answer,"乙");
assert.equal(q(joined,1).answer,"丙");
assert.deepEqual(sourceMap(joined.pending).byId.get(q(joined).id).map(r=>r.row),[0,1,2]);
assert.doesNotMatch(bankFile(joined.bank),/itemId|links|pending|addedQuestion/);
const backup=JSON.parse(previewBackup(encodeBackup({...fixture(),bankDraft:joined})).body).bankDraft;
assert.deepEqual(reopen(change(change(backup,"undo"),"undo")),reopen(draft));
const collision=structuredClone(joined);
collision.pending[0].links[2].list.itemId=q(joined,1).id;
assert.throws(()=>change(reopen(collision),"undo"));
const edited=reopen(joined);
q(edited).answer="另解";
assert.throws(()=>change(edited,"undo"),/答案/);
q(edited).answer="乙";q(edited).question+="已修订";
assert.throws(()=>change(edited,"undo"),/末尾/);
const moved=reopen(draft);
q(moved,1).volume="乙卷";
assert.throws(()=>change(moved),/同卷/);
for(const patch of [{answer:"答题表"},{points:5},{question:"已改"},{hint:"提示"},{topic:"考点"}]){
  const altered=reopen(draft);Object.assign(q(altered,1),patch);
  assert.throws(()=>change(altered),/改动/);
}
const conflict=reopen(first);q(conflict).answer="其他";
assert.throws(()=>change(conflict),/两处答案/);
const paired=reopen(draft);
paired.bank.questions=pairAnswers(paired.bank.questions,"1. 本卷第 1 题答案","甲卷").next;
assert.throws(()=>change(paired));
const split=reopen(draft);
split.pending=relink(split.pending,[q(draft).id],[q(draft).id,"another"]);
split.bank.questions.push({...q(draft),id:"another"});
assert.throws(()=>change(split));
const other=make("第 8 题 正常题\n第 9 题 另一题");
assert.equal(numberingOptions(other).size,0);
const ai=make(raw,[{number:"9",question:"另一道题",answer:"丙"},{number:"8",question:full,answer:"乙"}]);
assert.equal(sourceMap(ai.pending).missing.length,2);
const matched=reopen(change(change(ai,"next",1),"next",1));
assert.equal(q(matched,1).question,full);
assert.equal(q(matched,1).answer,"乙");
assert.equal(sourceMap(matched.pending).missing.length,0);
const unlinked=change(change(matched,"undo",1),"undo",1);
assert.equal(sourceMap(unlinked.pending).missing.length,2);
assert.deepEqual(unlinked.bank.questions,reopen(ai).bank.questions);
const page=make("第 1 题 原题\n1. 题内操作");
const folded=change(page);
folded.pending.push({raw:"接续文字",volume:"甲卷",done:true,edge:"open",links:[]});
const edge={...folded,...resolveEdge(folded,1,"question").next};
assert.throws(()=>change(edge,"undo"));
const back={...edge,...resolveEdge(edge,1,"undo").next};
assert.equal(change(back,"undo").bank.questions.length,2);
console.log("列表标点和缩进、连续还原、备份重开撤回、原稿对应、分享隔离、冲突拦截、AI 漏行和跨页顺序通过");

if(process.argv.includes("--desktop")){
  const {desktop}=await import("../desktop/desktop.mjs");
  const {mkdir}=await import("node:fs/promises"),{join,resolve}=await import("node:path");
  const {setTimeout:wait}=await import("node:timers/promises");
  const out=resolve("测试输出/题内编号");
  await mkdir(out,{recursive:true});
  await desktop(resolve(process.argv[2]),fixture(),async(start,read)=>{
    let p;
    const click=name=>p.getByRole("button",{name,exact:true}).first().click();
    const open=async()=>{
      p=await start();p.setDefaultTimeout(9000);
      await click("学习资料");await click("题库");
    };
    await open();await click("创建题库");
    await p.getByLabel("题库名称").fill("自编 · 题内编号");
    await p.getByLabel("试题原文").fill(raw);await click("本地拆题");
    await click("下一项归入本题");await click("取消");
    assert.equal(await p.getByLabel("题干和选项").inputValue(),stem);
    await click("下一项归入本题");await click("确认还原列表项");
    await click("下一项归入本题");
    await p.getByRole("alertdialog").getByText(/合并预览/).waitFor();
    await p.screenshot({path:join(out,"01 列表与答案预览.png"),animations:"disabled"});
    await click("确认还原列表项");
    for(let i=0;i<60&&read().bankDraft?.bank.questions.length!==2;i++)await wait(100);
    assert.equal(read().bankDraft.bank.questions[0].question,full);
    await open();await click("继续整理");
    await p.locator(".qb-numbering").evaluate(el=>el.scrollIntoView({block:"center"}));
    await p.screenshot({path:join(out,"02 重开后逐项撤回.png"),animations:"disabled"});
    await click("撤回末项");await click("撤回末项");
    assert.equal(await p.getByLabel("题干和选项").inputValue(),stem);
    await click("下一题");
    if(!await p.locator(".qb-numbering").evaluate(el=>el.open))await p.locator(".qb-numbering>summary").click();
    await click("本项归入上题");await click("确认还原列表项");
    assert.equal(await p.getByLabel("题干和选项").inputValue(),stem+"\n"+one);
    console.log("桌面校对预览、取消、重开、撤回、从列表项返回原题通过");
  });
}
