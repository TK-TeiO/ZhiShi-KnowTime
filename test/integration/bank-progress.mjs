// Synthetic questions only. Run --unit without a desktop app, or pass an executable and --keep-example.
import assert from "node:assert/strict";
import {mkdir,cp,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {blankBank,savedDraft,problemKey,bankFile,parseBank,install} from "../../src/questionBank.ts";
import {flags,localQuestions,linkedBatch,numberAudit,makeBatches,pairAnswers} from "../../src/bankImport.ts";
import {reviewedEdition} from "../../src/bankProgress.ts";
import {encodeBackup,previewBackup} from "../../src/libraryBackup.ts";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";

const title="自编 · 分批入库体验";
const raw="1. 甲、乙依次入栈，先弹出谁？\n答案：乙。\n2. 甲、乙依次入队，先出队的是谁？\n答案：甲。\n3. 长度为六的数组从零开始编号，末项下标是多少？";
const questions=localQuestions({raw}),[first,second,last]=questions;
const ids=qs=>qs.map(q=>q.id);
assert.deepEqual(flags(questions),[[],[],["缺答案"]]);
const mixed=["第 21 题","24","021","7.1","21","23","22","1000000000"].map((number,i)=>({...first,number,volume:i<4?"甲":"乙"}));
const [alpha,beta]=numberAudit(mixed);
assert.deepEqual(alpha.gaps,[{label:"22–23",index:1}]);
assert.deepEqual(alpha.repeated,[{label:"21",index:0}]);
assert.equal(beta.missing,999999976);
const blanks=mixed.map(q=>({...q,answer:""}));
assert.equal(pairAnswers(blanks,"21. A","甲").count,0);
assert.equal(pairAnswers(blanks,"21. A\n021. B","乙").count,0);
assert.equal(pairAnswers(blanks,"021. A","乙").count,1);
const long="1. "+"字".repeat(3996)+"📚末尾";
assert.equal(makeBatches(long+"\n2. 下一题")[0].raw,long);
assert.deepEqual(makeBatches("字".repeat(3999)+"📚末尾").map(b=>b.raw.length),[3999,4]);
assert.deepEqual(flags(mixed).map(row=>row.join()),["重号","跳号","重号","","","","","跳号"]);
const draft=savedDraft({bank:{...blankBank(),title,questions,revisionNote:"先发两题"},
  reviewed:[first.id,second.id],answers:"单独答案表",input:"尚未拆题",
  pending:[linkedBatch({raw},questions,false),{raw:"待处理的原文"}]});
const before=structuredClone(draft);
const {edition,working,diff}=reviewedEdition(draft);
assert.deepEqual(draft,before);
assert.deepEqual(diff,{added:2,edited:0,removed:0});
assert.deepEqual(ids(edition.questions),draft.reviewed);
assert.equal(edition.revisionNote,"先发两题");
assert.equal(working.origin,edition.id);
assert.equal(working.bank.edition,2);
assert.equal(working.bank.revisionNote,undefined);
assert.deepEqual(working.bank.questions,draft.bank.questions);
assert.deepEqual(working.pending,draft.pending);
assert.equal(working.input,draft.input);
assert.equal(working.answers,draft.answers);
assert.doesNotMatch(bankFile(edition),/末项下标|单独答案表|尚未拆题|待处理的原文|pending|reviewed/);
assert.throws(()=>reviewedEdition({...draft,reviewed:undefined}),/标为已核对/);
assert.throws(()=>reviewedEdition({...draft,corrections:[{}]}),/纠错/);
assert.throws(()=>reviewedEdition(working),/版本已变化/);
assert.throws(()=>reviewedEdition(working,{...edition,edition:2}),/版本已变化/);
assert.throws(()=>reviewedEdition(working,edition),/都已入库/);
assert.throws(()=>reviewedEdition({...working,bank:{...working.bank,questions:[first,last]}},edition),/移除或拆分/);
const edge={raw:"接上页的说明",done:true,links:[],edge:"open"};
const unfinished={...draft,reviewed:[last.id],pending:[draft.pending[0],edge]};
assert.throws(()=>reviewedEdition(unfinished),/跨页接续/);
assert.deepEqual(ids(reviewedEdition({...unfinished,pending:[draft.pending[0],{...edge,edge:"skip"}]}).edition.questions),[last.id]);

// An unreviewed edit to an installed question belongs only in the working copy.
const revised=[{...first,answer:"待考证的修改"},{...second,answer:"甲先离队。"},{...last,answer:"5"}];
const next=reviewedEdition({...working,bank:{...working.bank,questions:revised},reviewed:[second.id,last.id]},edition);
assert.deepEqual(next.diff,{added:1,edited:1,removed:0});
assert.equal(next.working.bank.questions[0].answer,revised[0].answer);
assert.equal(next.edition.questions[0].answer,first.answer);
assert.equal(problemKey(next.edition,next.edition.questions[0]),problemKey(edition,first));
assert.notEqual(problemKey(next.edition,next.edition.questions[1]),problemKey(edition,second));
const installed=install([edition],next.edition)[0];
assert.equal(installed.previous.edition,1);
assert.doesNotMatch(bankFile(installed),/待考证|previous/);
console.log("分批入库、沿用旧题、整版删除防护、跨页接续、版本冲突与分享范围通过");
if(process.argv.includes("--unit"))process.exit(0);

const exe=resolve(process.argv.slice(2).find(arg=>!arg.startsWith("--"))||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
const out=resolve("测试输出/分批入库"+(keep?"":"/候选"));
await mkdir(out,{recursive:true});
await desktop(exe,fixture(),async(start,read,library)=>{
  let p;
  const button=name=>p.getByRole("button",{name,exact:true}).first();
  const click=name=>button(name).click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  async function open(){
    p=await start();p.setDefaultTimeout(10000);
    await click("学习资料");await click("题库");await p.locator(".qb").waitFor();
  }
  async function saved(test){
    for(let i=0;i<60;i++){if(test(read()))return;await wait(120)}
    assert.fail("分批入库、草稿或练习进度未按预期保存");
  }
  const batch="批量核对无提示题 · 2",partial="先入库已核对题 · 2";
  async function preview(action){
    await click(action);
    const text=await p.getByRole("alertdialog").locator("pre").innerText();
    assert.ok(text.includes(first.question)&&text.includes(second.question));
    assert.doesNotMatch(text,/末项下标/);
  }
  try{
    await open();await click("创建题库");
    await p.getByLabel("题库名称").fill(title);
    await p.getByLabel("试题原文").fill(raw);await click("本地拆题");
    await saved(d=>d.bankDraft?.bank.questions.length===3);
    const original=ids(read().bankDraft.bank.questions);
    const audit=p.locator("details").filter({has:p.locator("summary",{hasText:"逐卷核对题号与缺口"})}).last();
    await audit.locator("summary").click();
    assert.match(await audit.innerText(),/3 个不同整数题号 · 缺 0 号 · 0 个重号 · 1 题待核对/);
    await audit.locator("summary").click();
    await preview(batch);await shot("01 只标记无提示题");await click("取消");
    await button(batch).waitFor();assert.equal(await button(partial).count(),0);
    await preview(batch);await click("确认批量标记");
    await saved(d=>d.bankDraft?.reviewed?.length===2);
    assert.deepEqual(read().bankDraft.reviewed,original.slice(0,2));
    await preview(partial);await shot("02 先入库两题");await click("取消");
    await button(partial).waitFor();assert.equal(read().questionBanks?.length??0,0);
    await preview(partial);await click("入库并保留草稿");
    await saved(d=>d.questionBanks?.length===1&&d.bankDraft?.bank.edition===2);
    const initial=read().questionBanks[0],copy=JSON.parse(previewBackup(encodeBackup(read())).body);
    assert.equal(initial.edition,1);
    assert.deepEqual(ids(initial.questions),original.slice(0,2));
    assert.deepEqual(ids(copy.bankDraft.bank.questions),original);
    assert.equal(copy.bankDraft.pending[0].raw,raw);
    assert.equal(copy.bankDraft.origin,initial.id);
    assert.ok(await button("移除题库").isDisabled());
    await click("顺序练习");
    await p.getByRole("dialog",{name:"题集练习"}).getByLabel("我的作答").fill("乙先出栈，个人作答");
    await click("核对答案");await click("独立完成");await click("结束练习");
    await saved(d=>d.bookPractice?.[0]?.attempts?.length===1);
    const record=read().bookPractice[0];
    assert.equal(record.noteId,problemKey(initial,initial.questions[0]));
    await shot("03 草稿保留时练习");
    await p.evaluate(()=>{
      const make=URL.createObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click;
      URL.createObjectURL=blob=>{window.output=blob.text();return make(blob)};
      HTMLAnchorElement.prototype.click=function(){if(!this.download.endsWith(".zqb"))click.call(this)};
    });
    await click("导出分享");await click("导出题库");await p.waitForFunction(()=>!!window.output);
    const payload=await p.evaluate(()=>window.output);
    assert.deepEqual(ids(parseBank(payload).questions),original.slice(0,2));
    assert.doesNotMatch(payload,/末项下标|个人作答|pending|reviewed|bookPractice/);
    await writeFile(join(out,"先入库的两题.zqb"),payload);
    await open();
    if(keep){
      await click("备份与迁移");await click("选择文件夹");
      await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:20000});
      await cp(join(library,"知时学习迁移副本"),join(out,"分批入库体验"),{recursive:true,force:false,errorOnExist:true});
    }
    await click("继续整理");await button(partial).waitFor();
    await p.locator(".qb-review .qb-side button").filter({hasText:"缺答案"}).click();
    assert.equal(await p.getByLabel("题干和选项").inputValue(),last.question);
    await shot("04 重开后继续整理");
    await p.getByLabel("参考答案与解析").fill("5");await click("标为已核对");
    await click("确认入库");
    assert.match(await p.getByRole("alertdialog").innerText(),/新增 1 道，修改 0 道，移除 0 道/);
    await click("应用更新");
    await saved(d=>!d.bankDraft&&d.questionBanks?.[0]?.edition===2);
    const final=read().questionBanks[0];
    assert.equal(final.id,initial.id);
    assert.deepEqual(ids(final.questions),original);
    assert.deepEqual(ids(final.previous.questions),ids(initial.questions));
    assert.equal(final.questions[2].answer,"5");
    assert.equal(problemKey(final,final.questions[0]),record.noteId);
    assert.deepEqual(read().bookPractice[0].attempts,record.attempts);
    await p.getByText(/1 题独立完成。/).first().waitFor();
    await shot("05 三题入库保留练习进度");
    console.log("批量标记及取消、分批入库及取消、练习、分享隔离、重启接续与整版入库进度通过");
  }catch(error){
    if(p&&!p.isClosed()){console.error((await p.locator("body").innerText()).slice(-600));await shot("检查中")}
    throw error;
  }
});
