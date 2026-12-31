import {strict as assert} from "node:assert";
import {join,resolve} from "node:path";
import {mkdir,readFile,writeFile,cp} from "node:fs/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {parseTemplate,templatePatch} from "../../src/sharedTemplates.ts";
import {planFingerprint,scoreFile,ownScore} from "../../src/planRanking.ts";
import {date,shift} from "../../src/model.ts";

const data=fixture();
const template=parseTemplate(await readFile("resources/plan-7303732cdc79c6ca54bec244.zplan","utf8"));
Object.assign(data,templatePatch(data,template));
const root=data.items.find(i=>i.name===template.title);
data.book=root.id;data.task=root.id;
const from=shift(date(),-1),to=date();
const time=n=>Date.parse(from+"T10:00:00")+n*60000;
data.logs=[{bookId:root.id,task:root.id,id:"example-focus",title:root.name,start:time(0),end:time(26)}];
data.activityTime=[{bookId:root.id,kind:"reading",start:time(6),end:time(16)},
  {bookId:root.id,kind:"practice",start:time(16),end:time(36)},
  {bookId:root.id,kind:"exam",start:time(36),end:time(42)}];
const contest={from,to,plan:await planFingerprint(data.items,root.id)};
const sample=scoreFile(ownScore(contest,crypto.randomUUID(),"示例同伴",37*60000));
const out=resolve("测试输出/回顾切换");
await mkdir(out,{recursive:true});
const file=join(out,"虚构同伴成绩.zscore");
await writeFile(file,sample);
const keep=process.argv.includes("--keep-example");
const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
await desktop(exe,data,async(start,read,library)=>{
  const p=await start();
  p.setDefaultTimeout(9000);
  const click=name=>p.getByRole("button",{name,exact:true}).first().click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  const view=p.getByRole("group",{name:"回顾视图"});
  const choose=async name=>{
    const button=view.getByRole("button",{name,exact:true});
    await button.click();
    assert.equal(await button.getAttribute("aria-pressed"),"true");
  };
  await p.context().setOffline(true);
  try{
    await click("总结回顾");
    assert.equal(await view.getByRole("button",{name:"个人",exact:true}).getAttribute("aria-pressed"),"true");
    assert.equal(await p.locator(".rv-ranking").count(),0);
    await click("自定义");
    await p.getByLabel("开始日期",{exact:true}).fill(from);
    await p.getByLabel("结束日期",{exact:true}).fill(to);
    await p.getByLabel("个人回顾的计划书").selectOption(root.id);
    await p.getByText("42分钟",{exact:true}).first().waitFor();
    await shot("01 个人");
    await choose("排行榜");
    await p.getByText("待开发",{exact:true}).waitFor();
    assert.equal(await p.getByLabel("排行榜的计划书").inputValue(),root.id);
    assert.equal(await p.getByLabel("开始日期",{exact:true}).inputValue(),from);
    for(const selector of [".rv-time-strip",".rv-trend",".rv-kpis",".rv-details",".rv-practice"])
      assert.equal(await p.locator(selector+":visible").count(),0);
    await p.getByLabel("导入同伴成绩").setInputFiles(file);
    await click("加入排行榜");
    await p.locator(".rank-person").nth(1).waitFor();
    await shot("02 排行榜");
    await choose("个人");
    assert.equal(await p.locator(".rank-person").count(),0);
    assert.equal(await p.getByLabel("个人回顾的计划书").inputValue(),root.id);
    assert.equal(await p.getByLabel("开始日期",{exact:true}).inputValue(),from);
    assert.ok(await p.locator(".rv-details").isVisible());
    await choose("排行榜");
    await p.locator(".rank-person").nth(1).waitFor();
    await click("本日");
    await p.getByText(/暂无同伴成绩/).waitFor();
    await click("学习资料");await click("总结回顾");
    await p.getByLabel("个人回顾的计划书").waitFor();
    assert.equal(await p.locator(".rv-ranking").count(),0);
    assert.deepEqual(read().activityTime,data.activityTime);
    if(keep){
      await click("学习资料");await click("备份与迁移");await click("选择文件夹");
      await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:25000});
      await cp(join(library,"知时学习迁移副本"),join(out,"独立体验"),{recursive:true,force:false,errorOnExist:true});
    }
    console.log("通过：默认个人、共享日期和计划、视图互斥、待开发标识、手动导入、切换保留成绩、日期隔离、重新进入默认个人。");
  }catch(e){console.error((await p.locator("body").innerText()).slice(0,530));throw e}
});
