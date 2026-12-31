// node --experimental-strip-types test/integration/learning-session.mjs [path-to-exe]
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {blank,date} from "../../src/model.ts";
import {teachingExamples} from "../../src/teachingDemos.ts";
import {encodeNote,decodeNote} from "../../src/noteFormat.ts";

const dir=resolve("测试输出","一起练习");
const button=(root,name)=>root.getByRole("button",{name,exact:true});
const shot=(region,name)=>region.screenshot({path:join(dir,name+".png"),animations:"disabled"});
const title="操作系统 · 命中以后";
const body="LRU 命中后把这一页移到队尾。空间不足时换出最久未访问的页。";
const note=(id,title,section,text,question)=>({
  id,day:date(),kind:"知识笔记",text,question,
  document:{version:1,title,section,pages:[]},
});
export function learningLibrary(){
  const data=blank();
  data.items[0].name="虚构练习 · 一起学 408 和高数";
  Object.assign(data,{autoPet:false,provider:"none",model:"",endpoint:"",newChatMode:"fixed"});
  data.notes=[note("policy",title,"408/操作系统",body+"\n\nFIFO 只看装入顺序，命中时不动。\n\n带着问题读一遍，再试着讲给伙伴听。")];
  data.notes.push(note("related","缺页时的选择","408/操作系统","最近最少使用的做法是记录每页上次访问的时刻，优先换出时间最早的一页。"));
  for(const [i,s] of teachingExamples.entries()){
    const content="~~~zhishi-ui\n"+JSON.stringify({zhishi:1,title:s.title,...s.spec})+"\n~~~";
    const id="lesson-"+i;
    data.chat.threads.push({id,title:s.name+" · 示例",provider:"none",updated:Date.now()-i*1000,
      messages:[{role:"user",text:s.question},{role:"assistant",text:content,serviceLabel:"本机练习 · 虚构示例"}]});
    data.notes.push(note(id+"-note",s.title,s.section,content,s.question));
    if(s.spec.kind==="quiz")data.chat.selected=id;
  }
  return data;
}
async function saved(test){
  for(let n=0;n<75;n++){if(test())return;await delay(100)}
  assert.fail("学习库未在限时内保存本轮进度");
}
async function checkSearch(page){
  await button(page,"查我的笔记").click();
  const d=page.getByRole("dialog",{name:"查我的笔记"});
  await d.getByLabel("检索范围").selectOption(JSON.stringify({note:"policy"}));
  const field=d.getByLabel("检索关键词");
  await field.fill("最近最少使用");
  const related=d.locator('article[data-match="related"]').filter({hasText:"LRU"}).first();
  await related.waitFor();
  assert.equal(await related.getByRole("checkbox").isChecked(),false);
  assert.match(await related.innerText(),/关联命中/);
  await button(d,"只按关键词").click();
  assert.equal(await related.count(),0);
  await button(d,"关键词 + 关联").click();
  await field.fill("哪一页会先被淘汰？");
  await related.waitFor();
  await shot(d,"01-找回旧笔记");
  await related.getByRole("checkbox").check();
  await button(d,"只看已选").click();
  assert.equal(await d.locator('.zb-results[data-view="selected"] article').count(),1);
  await button(d,"查看原文").click();
  await page.locator('.zb-original [data-evidence="true"]').filter({hasText:"LRU"}).first().waitFor();
  await button(page,"返回选材").click();
  await button(d,"关闭查找").click();
}
async function checkExamples(page,read){
  await button(page,"新对话").first().click();
  await button(page,"智能 UI 示例").click();
  const d=page.getByRole("dialog",{name:"智能 UI 示例"});
  await button(d,"随堂测验").click();
  const quiz=d.locator(".td-quiz");
  const fill=quiz.getByRole("textbox").first();
  await quiz.getByRole("radio").first().check();
  await quiz.getByRole("checkbox").nth(0).check();
  await quiz.getByRole("checkbox").nth(2).check();
  await fill.fill("４");
  await button(quiz,"交卷").click();
  await quiz.locator(".td-score").filter({hasText:/3\s*\/\s*3/}).waitFor();
  await shot(quiz,"02-随堂测验");
  await button(quiz,"重做").click();
  assert.equal(await fill.inputValue(),"");
  await fill.fill("不应保留的练习草稿");
  await button(d,"函数图像").click();
  const plot=d.locator(".td-function");
  const coef=plot.getByLabel("a",{exact:true});
  const prior=await coef.inputValue();
  await coef.press("ArrowLeft");
  if(prior===await coef.inputValue())await coef.press("ArrowRight");
  assert.notEqual(prior,await coef.inputValue());
  await plot.locator("svg").first().waitFor();
  await shot(plot,"03-函数切线");
  await button(plot,"恢复原题").click();
  assert.equal(await coef.inputValue(),prior);
  await button(d,"排序演示").click();
  const sort=d.locator(".td-sort");
  await sort.getByLabel("排序算法").selectOption("insertion");
  await sort.getByLabel("排序数据").fill("5,2,5,1,3");
  await button(sort,"重新计算").click();
  await button(sort,"下一步").click();
  await button(sort,"下一步").click();
  await button(sort,"上一步").click();
  await button(sort,"下一步").click();
  await shot(sort,"04-插入排序");
  await button(d,"存为笔记").click();
  await button(page,"保存笔记").click();
  const find=()=>read().notes.find(n=>n.document?.demoProgress?.some(p=>p.value?.kind==="sorting"));
  await saved(find);
  const n=find();
  assert.ok(!JSON.stringify(read()).includes("不应保留的练习草稿"));
  const raw=encodeNote(n);
  assert.deepEqual(decodeNote(raw,n.day).document.demoProgress,n.document.demoProgress);
  await writeFile(join(dir,"插入排序 · 接着练.zsn"),raw);
  return n;
}

const firstSummary="下次要说清楚，命中时队列为什么会变。";
const secondSummary="对照上次访问的时间，我能独立判断了。";
async function checkOtherNotes(page){
  const block=page.locator(".zs-live[data-from]").filter({hasText:"LRU"}).first();
  await block.waitFor();
  // Select a visible word in this isolated WebView, without using the Windows clipboard.
  await block.evaluate(el=>{
    const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
    for(let n=walk.nextNode();n;n=walk.nextNode()){
      const i=n.data.indexOf("LRU");
      if(i<0)continue;
      const r=new Range();
      r.setStart(n,i);r.setEnd(n,i+3);
      const s=window.getSelection();
      s.removeAllRanges();s.addRange(r);return;
    }
    throw Error("没有找到练习术语");
  });
  await button(page.locator(".np-float"),"查其他笔记").click();
  const found=page.getByRole("dialog",{name:"查其他笔记"});
  const other=found.locator("article").filter({hasText:"最近最少使用"}).first();
  await other.waitFor();
  assert.equal(await found.locator("article").filter({hasText:title}).count(),0);
  await shot(found,"09-跨篇查证");
  await button(other,"查看原文").click();
  await page.locator('.zb-original [data-evidence="true"]').filter({hasText:"最近最少使用"}).first().waitFor();
  await button(page,"返回查证").click();
  await button(found,"返回阅读").click();
}
async function checkRecovery(page,read,folder){
  const {encodeBackup,previewBackup}=await import("../../src/libraryBackup.ts");
  const before=read();
  const raw=encodeBackup(before);
  assert.ok(!JSON.parse(raw).data.endpoint);
  assert.equal(JSON.parse(previewBackup(raw).body).notes.length,before.notes.length);
  await button(page,"设置").click();
  await button(page,"数据与备份").click();
  const section=page.locator(".storagePrefs");
  await section.locator("input[type=file]").setInputFiles({
    name:"虚构备份.json",mimeType:"application/json",buffer:Buffer.from(raw),
  });
  await section.locator("[data-backup-preview]").waitFor();
  await shot(section.locator("[data-backup-preview]"),"10-恢复预览");
  // Native folder dialogs aren't controlled by Playwright. Use the same
  // validated body and real command with a disposable directory.
  const restored=await page.evaluate(({directory,body})=>
    window.__TAURI_INTERNALS__.invoke("restore_library_backup",{directory,body}),
    {directory:folder,body:previewBackup(raw).body});
  assert.equal(resolve(restored),resolve(folder,"知时恢复副本","知时.exe"));
  assert.deepEqual(read().notes,before.notes);
  assert.deepEqual(read().growth,before.growth);
}
async function practice(page,again=false){
  const box=page.locator(".growth-dialog");
  if(again){
    await page.locator(".growth-strip").click();
    await button(box,"再练变式").click();
    assert.equal(await box.getByLabel("怎么练").inputValue(),"做变式");
  }else{
    await button(page,"知识笔记").click();
    await page.locator(".kn-row").filter({hasText:title}).first().click();
    await checkOtherNotes(page);
    await button(page,"讲给伙伴").click();
    const list=box.getByLabel("选择一段文字");
    assert.equal(await list.inputValue(),"");
    await list.selectOption("0");
  }
  await box.getByLabel("由谁核对").selectOption({label:"自己核对"});
  if(again)await box.getByLabel("另一道同专题的新题").fill("两个页框按 1、2、1、3 访问，最后换出谁？");
  else await shot(box,"05-从选段开始");
  await button(box,"开始检测").click();
  await box.locator(".teach-footer textarea").first().fill(again?"换出 2，因为 1 刚刚被访问过。":"我还拿不准命中时是否移动。");
  await button(box,"提交并核对").click();
  await box.locator(".teach-end textarea").fill(again?secondSummary:firstSummary);
  await box.getByRole("checkbox",{name:again?/已核对，确实首次独立/:/想再练/}).check();
  await button(box,"只留小结").click();
  const item=box.locator(".growth-record").filter({hasText:again?"已突破":"想再练"}).first();
  await item.scrollIntoViewIfNeeded();
  assert.ok((await item.innerText()).includes(again?secondSummary:firstSummary));
  await shot(box,again?"07-独立完成":"06-下次再练");
}
export async function checkLearning(exe){
  await mkdir(dir,{recursive:true});
  const demo=learningLibrary();
  for(const n of demo.notes)await writeFile(join(dir,n.document.title+".zsn"),encodeNote(n));
  await desktop(exe,demo,async(start,read,library)=>{
    const errors=[];
    let page;
    async function boot(file,restored=false){
      page=await start(file,false,restored);
      page.setDefaultTimeout(10000);
      page.on("pageerror",e=>errors.push(e.message));
      await page.setViewportSize({width:1330,height:1010});
      if(!file)await page.locator(".growth-strip").waitFor();
      await page.context().setOffline(true);
    }
    try{
      await boot();
      await button(page,"知识问答").click();
      await checkSearch(page);
      const savedNote=await checkExamples(page,read);
      await boot();
      await practice(page);
      const lessons=()=>read().growth?.find(g=>g.bookId===demo.book)?.lessons??[];
      await saved(()=>lessons().length===1);
      assert.equal(lessons()[0].retry,true);
      assert.equal(lessons()[0].passage.noteId,"policy");
      await boot();
      await practice(page,true);
      await saved(()=>lessons().length===2);
      assert.equal(lessons()[0].outcome,"独立变式");
      assert.equal(read().reviewCards?.length??0,0);
      assert.doesNotMatch(JSON.stringify(lessons()),/换出最久未访问|因为 1 刚刚被访问过/);
      const view=savedNote.document.demoProgress[0].value;
      assert.equal(view.algorithm,"insertion");
      await boot(join(dir,"插入排序 · 接着练.zsn"));
      await page.getByText(/导入预览/).first().waitFor();
      const sort=page.locator(".kn-reader .td-sort").first();
      await sort.waitFor();
      assert.equal(await sort.getByLabel("排序算法").inputValue(),"insertion");
      assert.ok(await button(sort,"上一步").isEnabled());
      await button(sort,"下一步").click();
      await button(page,"回到保存处").first().click();
      await shot(sort,"08-重开续学");
      await boot();
      await checkRecovery(page,read,dirname(library));
      await boot(undefined,true);
      await page.locator(".growth-strip").click();
      await page.locator(".growth-record").filter({hasText:"已突破"}).first().waitFor();
      await button(page.locator(".growth-dialog"),"关闭").click();
      await button(page,"知识笔记").click();
      await page.locator(".kn-row").filter({hasText:title}).first().waitFor();
      assert.deepEqual(errors,[]);
    }catch(err){
      if(page&&!page.isClosed())await shot(page,"诊断现场").catch(()=>{});
      throw err;
    }
  },{offlineCatalog:{models:[]}});
  return "离线找回 LRU、测验核对与重做、调参画图、排序保存重开、笔记选段讲题、重启再练并突破，预览备份并经本机命令恢复、启动独立副本。";
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  console.log(await checkLearning(resolve(process.argv[2]||"知时.exe")));
