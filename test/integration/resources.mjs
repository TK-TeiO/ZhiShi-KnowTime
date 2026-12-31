// Run against an isolated copy only. No real accounts, network submissions or personal records.
import {strict as assert} from "node:assert";
import {resolve,join} from "node:path";
import {mkdir,writeFile,cp} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {prepare,readAsset,submission,ext} from "../../src/resourceFiles.ts";
import {parseCatalog} from "../../community/schema.ts";
import {example} from "../../src/bankImport.ts";
const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
const out=resolve("测试输出/共享资料");
await mkdir(out,{recursive:true});
const data=fixture();
const header={format:"zhishi-template",version:1};
const records=[
  {kind:"bank",bank:{...example,title:"自编练习 · 页面置换",questions:example.questions.map(q=>({...q,points:2}))}},
  {kind:"plan",value:{...header,kind:"plan",title:"虚构计划 · 三天学会页面置换",target:120,rows:[
    {name:"第一天　理解缺页与换出",level:0,target:30},{name:"画出三个页框",level:1,target:15},
    {name:"第二天　比较 FIFO 和 LRU",level:0,target:45},{name:"第三天　闭卷重做",level:0,target:45}]}},
  {kind:"note",value:{...header,kind:"note",title:"虚构笔记 · 命中后谁会移动",text:"FIFO 按进入时间排队。LRU 在命中时会更新最近使用顺序。\n\n试着写出 1、2、3、1、4 在三个页框中的变化。",pictures:[]}}
];
const items=[],files=[];
for(const rec of records){
  const pack=await prepare(rec);
  const item=submission(pack,{url:"https://example.org/"+pack.fileName,author:"示例学习小组",description:
    ["三道自编题，先练习再订正。","三天共两小时，导入后可自行调整。","对照两种算法，解释为什么结果不同。"][items.length],
    version:"1.0",license:"自编虚构示例 · 仅供离线测试"});
  items.push(item);
  const name=item.title+ext[item.kind];
  await writeFile(join(out,name),pack.raw);
  files.push({name,buffer:Buffer.from(pack.raw),mimeType:"application/octet-stream"});
  await readAsset(item.kind,pack.raw,item);
  await assert.rejects(readAsset(item.kind,pack.raw+" ",item),/校验值/);
}
const catalog=JSON.stringify({format:"zhishi-catalog",version:1,items},null,2);
assert.equal(parseCatalog(catalog).length,3);
await writeFile(join(out,"示例目录.json"),catalog);
const saved=async fn=>{for(let i=0;i<60;i++){if(fn())return;await wait(180)}assert.fail("没有保存")};
await desktop(exe,data,async(start,read,library)=>{
  let p;
  const click=label=>p.getByRole("button",{name:label,exact:true}).first().click();
  const hub=()=>p.locator(".rs");
  const button=name=>hub().getByRole("button",{name,exact:true}).click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  async function open(){
    p=await start();p.setDefaultTimeout(10000);
    await p.locator(".growth-strip").waitFor();await p.context().setOffline(true);
    await click("学习资料");await click("共享资料");
  }
  async function list(){
    await hub().getByText("目录地址与本地审核").click();
    await hub().getByLabel("打开本地目录").setInputFiles({name:"demo.json",buffer:Buffer.from(catalog),mimeType:"application/json"});
    await hub().locator("article").nth(2).waitFor();
    await hub().getByText("目录地址与本地审核").click();
  }
  try{
    await open();await list();await hub().locator("article").first().scrollIntoViewIfNeeded();await shot("01 发现资料");
    await button("笔记");assert.equal(await hub().locator("article").count(),1);
    await hub().getByLabel("核对本地文件").setInputFiles(files[1]);
    await hub().getByText(/与目录不一致/).waitFor();
    await hub().getByLabel("核对本地文件").setInputFiles(files[2]);
    await button("导入为新笔记");
    await saved(()=>read().notes.some(n=>n.document?.title===items[2].title));
    await button("计划书");await hub().getByLabel("核对本地文件").setInputFiles(files[1]);
    await hub().getByText("画出三个页框",{exact:false}).waitFor();await shot("02 独立计划");
    await button("导入为新计划书");
    await saved(()=>read().items.some(n=>n.name===items[1].title));
    await button("题库");await hub().getByLabel("核对本地文件").setInputFiles(files[0]);
    await click("安装到我的题库");
    await saved(()=>read().questionBanks?.some(n=>n.title===items[0].title));
    await open();
    await button("分享与投稿");
    await hub().locator("select").first().selectOption({index:1});
    await button("预览分享内容");await hub().getByLabel("逐题检查").waitFor();await button("返回修改");
    await button("计划书");
    await hub().getByLabel("我的计划书或任务分支").selectOption({label:items[1].title});
    await button("预览分享内容");await hub().locator(".st-preview").getByText("画出三个页框",{exact:false}).waitFor();await button("返回修改");
    await button("笔记");await hub().getByLabel("我的知识笔记").selectOption({index:1});
    await hub().getByLabel("公开正文").fill("只发布这段虚构摘记");
    await button("预览分享内容");
    await hub().getByText("只发布这段虚构摘记",{exact:true}).last().waitFor();
    await shot("03 投稿预览");
    assert.equal(read().notes.find(n=>n.document?.title===items[2].title).text,records[2].value.text);
    await hub().getByText("上传到我的 GitHub 仓库",{exact:true}).click();
    assert.equal(await hub().getByRole("button",{name:"公开上传"}).isDisabled(),true);
    await hub().locator(".rs-consent input").check();
    await hub().getByLabel("公开仓库",{exact:true}).fill("fictional/fixture");
    await hub().getByLabel("本次上传令牌").fill("invalid");
    await button("公开上传");await click("取消");
    assert.equal(await hub().getByLabel("本次上传令牌").inputValue(),"");
    assert.ok(!JSON.stringify(read()).includes("fictional/fixture"));
    await button("发现资料");
    await hub().getByLabel("资料直链").fill("https://127.0.0.1/test.znote");await button("从链接预览");
    await hub().getByRole("alert").waitFor();
    if(keep){
      await click("备份与迁移");await click("选择文件夹");
      await p.locator(".tb-shelf [role=status]").filter({hasText:"复制完成"}).waitFor({timeout:25000});
      await cp(join(library,"知时学习迁移副本"),join(out,"独立体验"),{recursive:true,force:false,errorOnExist:true});
    }
    console.log("三类离线资料、摘要不符拦截、导入重开、公开副本改写、上传取消和地址校验通过。");
  }catch(e){if(!p?.isClosed())console.error((await p.locator("body").innerText()).slice(-690));throw e}
});
