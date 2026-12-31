// Opt-in integration against the three immutable, project-authored files only.
// The public directory is treated as data. No account, uploads, or personal library.
import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {mkdir,writeFile,readFile,cp} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "./desktop.mjs";
import {fixture} from "./flow.mjs";
import {parseTemplate,templatePatch} from "../src/sharedTemplates.ts";
import {ownScore,planFingerprint,scoreFile} from "../src/planRanking.ts";
import {periodRange} from "../src/review.ts";
import {activitySummary} from "../src/activityTime.ts";
import {date} from "../src/model.ts";
import {parseCatalog} from "../community/schema.ts";
const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const out=resolve("测试输出/线上资料与回顾");
await mkdir(out,{recursive:true});
const files=parseCatalog(await readFile("community/catalog.json","utf8")).filter(x=>x.title.startsWith("咖啡馆排队实验 · "));
assert.equal(files.length,3);
const entry=kind=>files.find(e=>e.kind===kind);
const template=parseTemplate(await readFile("resources/"+entry("plan").url.split("/").at(-1),"utf8"));
const data=fixture();
Object.assign(data,templatePatch(data,template));
const root=data.items.find(i=>i.name===template.title);
data.book=root.id;data.task=root.id;
const startTime=Date.now()-50*60000;
const time=n=>startTime+n*60000;
data.logs=[{bookId:root.id,task:root.id,id:"focus-demo",title:root.name,start:time(0),end:time(26)}];
data.activityTime=[{bookId:root.id,kind:"reading",start:time(6),end:time(16)},
  {bookId:root.id,kind:"practice",start:time(16),end:time(36)},
  {bookId:root.id,kind:"exam",start:time(36),end:time(42)}];
const initial=data.activityTime.length;
const range=periodRange("week",date());
const contest={...range,plan:await planFingerprint(data.items,root.id)};
const score=scoreFile(ownScore(contest,crypto.randomUUID(),"示例同伴",37*60000));
await writeFile(join(out,"虚构同伴本周成绩.zscore"),score);
const saved=async fn=>{for(let i=0;i<70;i++){if(fn())return;await wait(150)}assert.fail("未保存到隔离学习库")};
await desktop(exe,data,async(start,read,library)=>{
 let page;
 const click=label=>page.getByRole("button",{name:label,exact:true}).first().click();
 const shot=title=>page.screenshot({path:join(out,title+".png"),animations:"disabled"});
 async function open(){
   page=await start(undefined,true);page.setDefaultTimeout(16000);
   await page.locator(".growth-strip").waitFor();
   const cdp=await page.context().newCDPSession(page);
   await cdp.send("Emulation.setFocusEmulationEnabled",{enabled:true});
   assert.equal(await page.evaluate(()=>document.hasFocus()),true);
 }
 const progress=kind=>saved(()=>read().activityTime.slice(initial).some(s=>s.kind===kind&&s.end>s.start));
 try{
  await open();await click("学习资料");await click("共享资料");await click("刷新目录");
  const card=kind=>page.locator(".rs article").filter({hasText:entry(kind).title});
  await card("plan").waitFor({timeout:40000});await card("plan").scrollIntoViewIfNeeded();
  await shot("01 在线精选");
  for(const kind of ["plan","note","bank"]){
    const item=entry(kind);
    await card(kind).locator("details").evaluate(node=>node.open=true);
    const details=await card(kind).locator("details").innerText();
    assert.ok(details.includes(item.url)&&details.includes(item.sha256));
    await card(kind).getByRole("button",{name:"下载并预览"}).click();
    if(kind==="bank"){
      await click("安装到我的题库");await saved(()=>read().questionBanks?.some(b=>b.title===item.title));
    }else{
      await click(kind==="plan"?"导入为新计划书":"导入为新笔记");
      await saved(()=>kind==="plan"?read().items.some(i=>i.name===item.title+"（副本）"):read().notes.some(n=>n.document?.title===item.title));
    }
    console.log(kind,"公开目录下载通过");
  }
  await page.context().setOffline(true);
  await click("顺序练习");await page.getByLabel("退出练习").waitFor();await wait(1400);
  await click("退出练习");await progress("practice");
  await click("限时模拟");await click("开始模拟");await page.getByText("保存退出",{exact:true}).waitFor();
  await wait(1300);await click("保存退出");await progress("exam");
  await click("我的书架");
  await writeFile(join(library,"示例.md"),"# 咖啡馆排队实验\n\n虚构阅读材料。\n\n周转时间包括等待和制作时间。\n\n比较先到先服务与短作业优先。");
  await click("导入资料");await page.locator(".tb-ink").first().waitFor();
  await wait(2100);await click("书架");await progress("reading");
  await click("总结回顾");await page.locator(".rv-personal").waitFor();
  const state=read(),sum=activitySummary(state.activityTime,state.logs,state.items,range);
  assert.equal(sum.total,sum.focus+sum.extra);
  assert.ok(sum.overlap>0||date(new Date(time(26)))<range.from);
  await shot("02 去重时长");
  await page.locator(".rank-toggle").click();
  await page.getByLabel("导入同伴成绩").setInputFiles({name:"sample.zscore",mimeType:"application/octet-stream",buffer:Buffer.from(score)});
  await click("加入排行榜");await page.locator(".rank-person").nth(1).waitFor();
  await page.locator(".rv-ranking").scrollIntoViewIfNeeded();await shot("03 同计划对比");
  await open();await click("总结回顾");await page.locator(".rank-toggle").click();
  await page.locator(".rank-person").nth(1).waitFor();
  assert.equal(read().book,root.id);assert.equal(read().activityTime.length,state.activityTime.length);
  await click("学习资料");await click("共享资料");
  await card("bank").waitFor();
  // Exercise the self-hosted author flow. Capture only this isolated page's
  // outgoing JSON blob, so the WebView never opens a personal download folder.
  await page.evaluate(()=>{
    const original=HTMLAnchorElement.prototype.click;
    const create=URL.createObjectURL.bind(URL);
    const files=new Map();
    URL.createObjectURL=blob=>{
      const url=create(blob);
      if(blob instanceof Blob)files.set(url,blob);
      return url;
    };
    HTMLAnchorElement.prototype.click=function(){
      if(this.download.endsWith(".json")&&this.href.startsWith("blob:")){
        window.fixtureDownload=files.get(this.href).text();
        return;
      }
      original.call(this);
    };
  });
  await click("分享与投稿");
  const form=page.locator(".rs");
  await form.locator("select").first().selectOption({index:1});
  await click("预览分享内容");
  await form.locator(".rs-consent input").check();
  const bank=entry("bank");
  for(const [label,value] of [["资料下载直链",bank.url],["公开署名",bank.author],["资料版本",bank.version],
    ["简介与来源",bank.description],["授权说明",bank.license]])await form.getByLabel(label,{exact:true}).fill(value);
  await click("生成投稿单");await click("核对直链并保存");
  await form.getByText(/已请求保存投稿单/).waitFor({timeout:40000});
  assert.deepEqual(JSON.parse(await page.evaluate(()=>window.fixtureDownload)),bank);
  console.log("作者回下载核验及投稿 JSON 与在线目录逐字段一致");
  console.log("阅读、练习、模拟、重启和本机榜单通过",JSON.stringify(sum));
  if(process.argv.includes("--keep-example")){
    await click("备份与迁移");await click("选择文件夹");
    await page.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:25000});
    await cp(join(library,"知时学习迁移副本"),join(out,"独立体验"),{recursive:true,force:false,errorOnExist:true});
  }
 }catch(e){if(page&&!page.isClosed())console.error((await page.locator("body").innerText()).slice(-580));throw e}
});
