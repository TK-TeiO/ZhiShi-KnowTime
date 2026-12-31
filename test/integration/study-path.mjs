// A single synthetic book, two illustrations, one mock exam and a note with source links.
import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {mkdir,writeFile,cp} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {bankFile,parseBank,problemKey,bankRows} from "../../src/questionBank.ts";
import {example,subproblems} from "../../src/bankImport.ts";
import {encodeBackup,previewBackup} from "../../src/libraryBackup.ts";
import {makePaper,paperSummary} from "../../src/bankExam.ts";
const out=resolve("测试输出/教材到复盘");
const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
await mkdir(out,{recursive:true});
const material="# 知时自编 · CPU 调度\n\n单核 CPU 上，进程 P1、P2、P3 同时到达。忽略切换时间。\n\n按先来先服务算法依次执行 P1、P2、P3。\n\n# 进程执行时间\n\nP1 运行 4 ms，P2 运行 2 ms，P3 运行 3 ms。\n\n先画出时间轴，再计算等待时间。";
const title="408 自编 · CPU 调度";
const raw="三个进程同时到达。按 P1、P2、P3 的顺序运行，耗时见图。";
const sub="（1）进程 P3 从第几毫秒开始执行？\n（2）三个进程的平均等待时间是多少？";
const answers="（1）第 6 毫秒，先执行 P1 和 P2。\n（2）$(0+4+6)/3=10/3$ 毫秒。";
const first=example.questions[0];
assert.equal(JSON.parse(bankFile(example)).version,1);
assert.equal(problemKey(example,first),problemKey(example,{...first,points:5}));
assert.throws(()=>subproblems({...first,question:sub,answer:"不分序号"}));
const two=subproblems({...first,question:raw+"\n"+sub,answer:answers});
assert.ok(two.every(q=>q.question.startsWith(raw)));
const demo={...example,questions:two.map(q=>({...q,points:3}))};
const exam=makePaper(demo,"book",demo.questions.map(q=>problemKey(demo,q)),10);
exam.submitted=exam.started+60000;
Object.assign(exam.answers[0],{work:"解答",rating:"独立完成",score:4});
assert.throws(()=>paperSummary(demo,exam,[],"2027-01-01"));
exam.answers[0].score=2.5;
const result=paperSummary(demo,exam,[],"2027-01-01").report;
assert.deepEqual([result.score,result.maxScore,result.blank],[2.5,6,1]);
await desktop(exe,fixture(),async(start,read,library)=>{
  let p;
  const btn=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first();
  const click=name=>btn(name).click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  const open=async()=>{
    p=await start();p.setDefaultTimeout(9000);
    await click("学习资料");await p.locator(".tb-shelf").waitFor();
  };
  const saved=async test=>{
    for(let i=0;i<55;i++){if(test(read()))return;await wait(100)}
    assert.fail("学习库没有写入预期状态");
  };
  async function stroke(target,pts){
    await target.evaluate(el=>el.scrollIntoView({block:el.matches(".tb-select")?"start":"center",behavior:"instant"}));
    const box=await target.boundingBox();
    for(const [i,[x,y]] of pts.entries()){
      await p.mouse.move(box.x+box.width*x,box.y+box.height*y,{steps:i?5:1});
      if(!i)await p.mouse.down();
    }
    await p.mouse.up();
  }
  try{
    await open();
    await writeFile(join(library,"示例.md"),material);
    await click("导入资料");
    for(const n of [1,2]){
      await p.getByLabel("MD 阅读页 "+n,{exact:true}).waitFor();
      await click("框选摘录");await stroke(p.locator(".tb-select"),[[.035,.02],[.96,.31]]);
      await p.getByAltText("框选原图").waitFor();
      await p.getByLabel("教材摘录").fill(n===1?raw:sub);
      if(n===1){await click("暂存本段");await click("下一页")}
    }
    await p.getByLabel("我的理解",{exact:true}).fill("不随题库分享的私人说明");
    await shot("01 跨页选题");
    await click("合为一题加入题库草稿");await p.getByText(/已加入「教材选题」/).waitFor();
    await click("书架");await click("题库");
    await click("暂存草稿");await click("创建题库");await p.getByLabel("题库名称").fill("自编备用稿");
    await click("保留草稿并返回");await click("继续此稿");
    await p.getByLabel("题库名称").fill(title);
    await p.getByLabel("题号",{exact:true}).fill("41");
    await p.getByLabel("参考答案与解析").fill(answers);
    await click("按小问拆分");await click("确认拆分小问");
    await p.getByLabel("模拟分值").fill("5");await click("为本卷未设分值的题填入 5 分");
    await saved(d=>d.bankDraft?.bank.questions[1]?.points===5&&d.parkedBanks?.length===1);
    await shot("02 拆分小问");
    await click("确认入库");await btn("限时模拟").waitFor();
    const getBank=()=>read().questionBanks?.[0];
    await saved(d=>!!d.questionBanks?.length);
    const payload=bankFile(getBank()),shared=parseBank(payload);
    assert.doesNotMatch(payload,/不随题库|extraRefs|source|自编备用稿/);
    assert.equal(JSON.parse(payload).version,2);
    assert.equal(shared.questions[1].extras.length,1);
    assert.equal(bankRows([shared])[0].initial.more.length,1);
    assert.equal(bankRows([getBank()])[1].refs.length,2);
    await click("限时模拟");await click("开始模拟");
    assert.equal(await p.getByAltText(/模拟题图/).count(),2);
    await click("手写演算");
    await stroke(p.getByLabel("手写演算区"),[[.27,.16],[.18,.25],[.16,.37],[.23,.44],[.30,.37],[.26,.30],[.18,.31]]);
    await click("加一页");await stroke(p.getByLabel("手写演算区"),[[.12,.25],[.36,.26],[.35,.32],[.12,.32],[.12,.25]]);
    await shot("03 手写模拟");await click("保存退出");
    await saved(d=>d.bankPapers?.[0]?.answers[0].ink?.[1]?.length);
    const backup=JSON.parse(previewBackup(encodeBackup(read())).body);
    assert.equal(backup.parkedBanks[0].bank.title,"自编备用稿");
    assert.equal(backup.bankPapers[0].answers[0].ink.length,2);
    await open();await click("题库");await click(/408 自编 · CPU/);await click("继续模拟");
    await p.getByText("演算纸 2 / 2").waitFor();
    await click("交卷");await click("交卷并核对");
    await p.getByLabel("手写记录").waitFor();
    await click("独立完成");await p.getByLabel("本题自评分").fill("4.5");
    await shot("04 分数核对");await click("完成自评");await click("确认保存自评");
    await saved(d=>d.bankReports?.[0]?.score===4.5);
    const rec=read().bookPractice.find(r=>r.noteId.startsWith("bank:"));
    assert.equal(rec.attempts[0].ink.length,2);
    assert.equal(read().bankReports[0].maxScore,10);
    assert.equal(bankFile(getBank()),payload);
    await p.getByText(/近 14 天练习趋势/).click();await shot("05 练习趋势");
    await click("顺序练习");
    const dlg=p.getByRole("dialog",{name:"题集练习"});
    await dlg.getByLabel("我的作答").fill("自编演算记录：4 + 2 = 6 ms");
    await click("核对答案");
    await dlg.getByLabel(/附上我的作答/).check();await click("创建复盘笔记");
    await click("保存笔记");await btn(/回到资料原文/).waitFor();
    const find=d=>d.notes.find(n=>n.document?.section==="题库复盘");
    await saved(d=>!!find(d));
    const note=find(read());
    assert.equal(note.document.bookRefs.length,2);
    assert.equal(Object.keys(note.document.assets).length,2);
    assert.match(note.text,/自编演算记录/);
    await shot("06 复盘笔记");await click(/回到资料原文/);await p.locator(".tb-region").waitFor();
    await shot("07 回到教材");
    if(keep){
      await writeFile(join(out,"进程调度自编题.zqb"),payload);
      await open();await click("备份与迁移");await click("选择文件夹");
      await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:18000});
      await cp(join(library,"知时学习迁移副本"),join(out,"教材与模拟体验"),{recursive:true,force:false,errorOnExist:true});
    }
    console.log("跨页取图、多稿切换、拆题、分享隔离、手写续考、分数、自评趋势、知识笔记与原文定位通过");
  }catch(e){
    if(p&&!p.isClosed()){console.error((await p.locator("body").innerText()).slice(-750));await shot("待检查")}
    throw e;
  }
});
