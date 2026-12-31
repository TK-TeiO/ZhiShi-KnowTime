// Two separate WebViews and libraries. Sample data only, no AI account or network.
import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {cp,mkdir,writeFile} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {bankFile,parseBank,problemKey} from "../../src/questionBank.ts";
import {example} from "../../src/bankImport.ts";
import {extractVolume} from "../../src/bankVolumes.ts";
import {makeCorrection,parseCorrection,correctionFile,adopt,addCorrections} from "../../src/bankCorrections.ts";
import {encodeBackup,previewBackup} from "../../src/libraryBackup.ts";

const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
const out=resolve("测试输出/协作纠错");
await mkdir(out,{recursive:true});
const bank={...example,id:"zs-408-feedback",title:"408 自编 · 同学互校",questions:example.questions.map((q,i)=>({
  ...q,number:String(i<2?i+1:i-1),volume:i<2?"甲卷":"乙卷"
}))};
const volume=extractVolume(bank,"甲卷");
const reason="建议补充缺页发生的访问位置。";
const suggestion="换出页面 2。第 1、2、3、5 次访问缺页，一共 4 次。第 4 次命中 1 后，页面 2 最久没有访问。";
const target={bankId:volume.id,edition:1,q:volume.questions[0]};
const alt=makeCorrection(target,"answer","另一位同学的建议","命中页面 1 后，页面 2 最久未访问，应换出 2。共缺页 4 次。");
const invalid={...alt,bankId:"another-bank"};
assert.throws(()=>addCorrections(bank,[],[invalid]));
assert.throws(()=>parseCorrection(correctionFile(alt).replace('"answer"','"__proto__"')));
assert.throws(()=>adopt({...bank,questions:bank.questions.slice(1)},alt));
assert.throws(()=>adopt(adopt(bank,alt),alt));
const typed=makeCorrection(target,"topic","","LRU 置换");
assert.equal(problemKey(bank,adopt(bank,typed).questions[0]),problemKey(bank,bank.questions[0]));
const file=(raw,name="test.zqc")=>({name,mimeType:"application/octet-stream",buffer:Buffer.from(raw)});
let report;
async function saved(check){
  for(let i=0;i<65;i++){if(check())return;await wait(100)}
  assert.fail("学习库未及时保存");
}
async function open(start){
  const p=await start();p.setDefaultTimeout(10000);
  const click=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first().click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  await click("学习资料");await click("题库");
  await p.evaluate(()=>{
    const make=URL.createObjectURL.bind(URL),blobs=new Map();
    URL.createObjectURL=blob=>{const url=make(blob);blobs.set(url,blob);return url};
    const original=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){
      if(this.download.endsWith(".zqc")||this.download.endsWith(".zqb")){
        window.capture=blobs.get(this.href).text();blobs.delete(this.href);return;
      }
      original.call(this);
    };
  });
  const load=async b=>{
    await p.getByLabel("导入题库文件").setInputFiles(file(bankFile(b),"demo.zqb"));
    await click("安装到我的题库");
  };
  return {p,click,shot,load};
}

await desktop(exe,fixture(),async(start)=>{
  const {p,click,shot,load}=await open(start);
  await load(volume);
  await click("顺序练习");
  await p.getByLabel("我的作答").fill("这里是私人作答");
  assert.equal(await p.locator(".qc-form").count(),0);
  await click("核对答案");
  await p.locator(".qc-form summary").click();
  await p.getByLabel("问题说明").fill(reason);
  await p.getByLabel("建议替换为").fill(suggestion);
  await click("预览纠错单");
  await p.locator(".qc-form").evaluate(el=>el.scrollIntoView({block:"center"}));
  await shot("01 学生预览");
  await click("导出纠错单");
  report=await p.evaluate(()=>window.capture);
  assert.equal(parseCorrection(report).suggestion,suggestion);
  assert.doesNotMatch(report,/私人作答|attempts|setup|bookId|source|title|questionBanks|三个页框起初为空/);
  console.log("从单卷练习反馈，导出内容不含题库原文、个人作答或练习记录");
});

await desktop(exe,fixture(),async(start,read,library)=>{
  let {p,click,shot,load}=await open(start);
  await load(bank);
  await click("编辑题库");
  const input=p.getByLabel("导入纠错单");
  await input.setInputFiles([file(report),file(correctionFile(invalid),"other.zqc")]);
  await p.getByText(/本批未修改/).waitFor();
  assert.equal(await p.locator(".qc-review").count(),0);
  await input.setInputFiles([file(report),file(report,"again.zqc"),file(correctionFile(alt),"alt.zqc")]);
  await p.getByText(/新增 2 条，重复或已采用 1 条/).waitFor();
  await saved(()=>read().bankDraft?.corrections?.length===2);
  assert.equal(JSON.parse(previewBackup(encodeBackup(read())).body).bankDraft.corrections.length,2);
  ({p,click,shot}=await open(start));
  await click("继续整理");
  await p.locator(".qc-inbox").evaluate(el=>el.scrollIntoView({block:"center"}));
  await shot("02 整理者核对");
  await click("采纳到草稿");
  await p.getByText("题目已改变",{exact:true}).waitFor();
  assert.equal(await p.getByRole("button",{name:"采纳到草稿"}).count(),0);
  await saved(()=>read().bankDraft.bank.questions[0].answer===suggestion);
  assert.notEqual(read().questionBanks[0].questions[0].answer,suggestion);
  await p.locator(".qc-inbox").evaluate(el=>el.scrollIntoView({block:"center"}));
  await shot("03 变更冲突");
  await click("略过这条");
  await p.getByLabel("版本说明").fill("甲卷第 1 题补充了缺页时刻。");
  await click("确认入库");await click("应用更新");
  await saved(()=>read().questionBanks[0].edition===2&&!read().bankDraft);
  await click("导出分享");await click("导出题库");
  await p.getByText(/已请求保存/).waitFor();
  const updated=await p.evaluate(()=>window.capture);
  assert.equal(parseBank(updated).questions[0].answer,suggestion);
  assert.equal(parseBank(updated).questions[2].answer,bank.questions[2].answer);
  assert.doesNotMatch(updated,/另一位同学|建议补充|corrections|previous|私人作答/);
  await click("切换版本");await click("恢复这一版");
  await saved(()=>read().questionBanks[0].edition===1);
  if(keep){
    await writeFile(join(out,"甲卷第1题.zqc"),report);
    await writeFile(join(out,"另一条建议.zqc"),correctionFile(alt));
    await writeFile(join(out,"自编互校第1版.zqb"),bankFile(bank));
    await writeFile(join(out,"自编互校第2版.zqb"),updated);
    await click("备份与迁移");await click("选择文件夹");
    await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:18000});
    await cp(join(library,"知时学习迁移副本"),join(out,"408 互校体验"),{recursive:true,force:false,errorOnExist:true});
  }
  console.log("跨库拦截、去重、备份和重启、冲突保护、采纳、新版分享隔离与回退通过");
});
