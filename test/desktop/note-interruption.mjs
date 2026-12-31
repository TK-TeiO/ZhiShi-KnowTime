// node --experimental-strip-types test/desktop/note-interruption.mjs [executable]
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {setTimeout as delay} from "node:timers/promises";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";

const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const version=execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",
  "(Get-Item -LiteralPath $env:ZHISHI_NOTE_TEST_EXE).VersionInfo.FileVersion"],
  {env:{...process.env,ZHISHI_NOTE_TEST_EXE:exe},windowsHide:true,encoding:"utf8"}).trim();
assert.match(version,/^[\d.]+$/);
const when=new Date().toISOString(),out=resolve("测试输出","笔记中断",version+"-"+when.replace(/\D/g,"").slice(0,17));
await mkdir(out,{recursive:true});
const report={when,version,status:"运行中",passed:[],shots:[]};
const ok=label=>{report.passed.push(label);console.log("通过",label)};
const id="fixture-matrix",title="自编练习 · 矩阵大小",copyTitle="留存草稿 · 重新计数";
const before="图中矩阵有多少个元素？",draft="先数行和列，再算出元素总数。",saved="核对 12 行、24 列的元素总数。";
const answer="每行 24 个元素，共 12 行，所以有 288 个元素。";
const note={id,day:"2026-12-30",kind:"知识笔记",text:"矩阵的元素总数等于行数乘列数。",
  document:{version:1,title,section:"线性代数",pages:[{question:before,answer}]}};
async function draw(){
  // Generate a real, decodable PNG locally, using a second disposable WebView.
  await desktop(exe,fixture(),async start=>{
    const page=await start();
    await page.getByRole("button",{name:"知识笔记",exact:true}).waitFor();
    note.document.pages[0].picture=await page.evaluate(()=>{
      const c=document.createElement("canvas");c.width=1920;c.height=1080;
      const ctx=c.getContext("2d");
      ctx.fillStyle="#f8fbff";ctx.fillRect(0,0,c.width,c.height);
      ctx.fillStyle="#183456";ctx.font="bold 44px sans-serif";ctx.fillText("矩阵 A  ·  自编计数练习",72,88);
      ctx.font="bold 30px sans-serif";ctx.textAlign="center";
      for(let i=0;i<12;i++)for(let j=0;j<24;j++){
        const x=72+j*74,y=132+i*74;
        ctx.fillStyle="hsl("+(164+i*5+j)+" 48% "+(82+((i+j)%3)*4)+"%)";
        ctx.fillRect(x,y,69,69);
        ctx.fillStyle="#183456";ctx.fillText(String((i*23+j*7)%97+1),x+34,y+46);
      }
      return c.toDataURL();
    });
  });
}
async function until(label,predicate){
  const deadline=Date.now()+12000;
  do{if(predicate())return;await delay(15)}while(Date.now()<deadline);
  throw Error("等待超时 · "+label);
}
async function verify(start,read,library){
  const png=note.document.pages[0].picture;
  const rows=kind=>{
    const db=new DatabaseSync(join(library,"zhishi.sqlite3"),{readOnly:true});
    try{
      return db.prepare("SELECT content FROM note_recovery WHERE note=? AND kind=? ORDER BY id DESC")
        .all(id,kind).map(row=>JSON.parse(row.content));
    }finally{db.close()}
  };
  const main=()=>read().notes.find(n=>n.id===id);
  function check(n,question,expectedId=id){
    assert.equal(n?.id,expectedId);
    assert.equal(n.document.title,expectedId===id?title:copyTitle);
    assert.equal(n.text,note.text);
    assert.equal(n.document.pages[0].question,question);
    assert.equal(n.document.pages[0].answer,answer);
    assert.ok(n.document.pages[0].picture===png,"原题图未逐字保留");
  }
  let p;
  const click=(name,root=p)=>root.getByRole("button",{name,exact:typeof name==="string"}).click();
  const snap=async name=>{
    await p.screenshot({path:join(out,name+".png"),animations:"disabled"});
    report.shots.push(name+".png");
  };
  async function open(){
    // start() disconnects CDP and terminates only its own temporary test process.
    // A fresh WebView profile must recover everything from the same SQLite file.
    p=await start();p.setDefaultTimeout(12000);
    await click("知识笔记");
    await p.locator(".kn-summary").waitFor();
  }
  async function image(){
    const src=await p.locator(".ks-image img").evaluate(async img=>{
      await img.decode();return img.naturalWidth===1920&&img.naturalHeight===1080&&img.getAttribute("src");
    });
    assert.ok(src===png,"图片尺寸、解码或内容不符");
  }
  const question=()=>p.getByLabel("直接编辑题目",{exact:true});
  async function original(){
    await p.locator(".kn-row").filter({hasText:title}).click();
    await p.locator(".kn-reader .kn-title").filter({hasText:title}).waitFor();
    await p.getByLabel("笔记页",{exact:true}).selectOption("0");
    await image();
    assert.equal(await question().textContent(),before);
  }
  const dialog=()=>p.getByRole("dialog",{name:"笔记恢复"});
  async function recovery(tab,prior,current){
    await click("笔记恢复");
    await dialog().locator(".rc-list button").first().waitFor();
    await click(tab,dialog());
    const content=dialog().locator(".rc-content");
    await content.getByText(prior,{exact:false}).first().waitFor();
    if(current){
      await click(/只看不同/,dialog());
      const cells=content.locator("section[data-different=true]").filter({hasText:prior}).locator("pre");
      assert.ok((await cells.nth(0).textContent()).includes(prior));
      assert.ok((await cells.nth(1).textContent()).includes(current));
    }
    assert.ok((await content.innerText()).includes("含题图"));
  }
  async function confirm(label){
    await click(label,dialog());
    await click(label,p.getByRole("alertdialog"));
    await dialog().waitFor({state:"hidden"});
  }
  try{
    await open();await original();
    await question().fill("");await question().blur();
    await p.locator(".kn-save-state").getByText("待补全").waitFor();
    await p.getByLabel("保留这张原图").uncheck();
    await p.locator(".ks-image img").waitFor({state:"detached"});
    await click("撤销");await image();
    await click("重做");await p.locator(".ks-image img").waitFor({state:"detached"});
    await click("撤销");await image();
    await p.getByText("本机草稿已留存").waitFor();
    await until("空题干与已还原的图片共同进入草稿",()=>rows("draft")[0]?.document.pages[0].picture===png);
    check(rows("draft")[0],"");check(main(),before);
    await snap("01-撤销重做后保留大图");
    ok("1920 × 1080 题图移除、撤销、重做、再撤销，待补全草稿保留原图，正文未覆盖");

    // Do not wait for UI after this new checkpoint. An older checkpoint can
    // already show “本机草稿已留存” and the normal idle save is still scheduled.
    await question().fill(draft);await question().blur();
    await until("新题干已写入草稿",()=>rows("draft")[0]?.document.pages[0].question===draft);
    await open();
    check(main(),before);check(rows("draft")[0],draft);
    await recovery(/草稿/,draft,before);
    await snap("02-中断重开对照草稿");
    ok("输入完整题干，SQLite 草稿落盘后、自动保存前终止隔离副本，重开原文和草稿均完整");

    await click("继续编辑副本",dialog());
    const field=p.getByLabel("直接编辑标题",{exact:true});
    await field.fill(copyTitle);await field.blur();
    await click("保存笔记");
    await until("草稿副本已保存",()=>read().notes.length===2);
    const copyId=read().notes.find(n=>n.id!==id)?.id;
    assert.ok(copyId&&copyId!==id);
    const copy=()=>read().notes.find(n=>n.id===copyId);
    check(copy(),draft,copyId);check(main(),before);check(rows("draft")[0],draft);
    ok("从草稿继续编辑，另存新编号，原篇和原草稿不变");

    await original();await question().fill(saved);await p.keyboard.press("Control+s");
    await p.locator(".kn-save-state").getByText("已保存",{exact:true}).waitFor();
    check(main(),saved);check(rows("version")[0],before);
    await until("正常存盘后仅留下中断时的草稿",()=>rows("draft").length===1);
    check(rows("draft")[0],draft);
    await open();
    await p.locator(".kn-row").filter({hasText:title}).click();
    await recovery(/历史版本/,before,saved);
    await snap("03-重开对照历史版本");
    await confirm("恢复此版本");
    await until("恢复旧稿",()=>main()?.document.pages[0].question===before);
    check(main(),before);check(rows("version")[0],saved);check(copy(),draft,copyId);
    ok("Ctrl+S 后重开对照并恢复旧版，被替换的内容进入历史，独立副本不变");

    await click("删除笔记",p.locator(".kn-reader"));
    await click("移到回收站",p.getByRole("alertdialog"));
    await until("原篇移入回收站",()=>!main());
    check(rows("trash")[0],before);
    await open();await recovery(/回收站/,before);
    await snap("04-重开还原回收站");
    await confirm("还原笔记");
    await until("原编号还原",()=>!!main());
    await open();await original();
    assert.equal(read().notes.length,2);assert.equal(rows("trash").length,0);
    check(main(),before);check(copy(),draft,copyId);
    check(rows("version")[0],saved);check(rows("draft")[0],draft);
    await snap("05-再重开原篇与副本");
    ok("删除原篇、重开从回收站还原、再重开，原编号、图片、历史、草稿和副本完整");
  }catch(error){
    if(p&&!p.isClosed())await snap("失败现场").catch(()=>{});
    throw error;
  }
}
try{
  await draw();
  report.pngBytes=Buffer.from(note.document.pages[0].picture.split(",")[1],"base64").length;
  await desktop(exe,{...fixture(),notes:[note]},verify);
  report.status="通过";
}catch(error){
  report.status="失败";report.error=String(error.message).slice(0,500);
  throw error;
}finally{
  const lines=["# 笔记编辑中断与恢复","",when+" · Windows 桌面程序 "+version+" · "+report.status,"",
    "仅使用虚构笔记和本地生成的题图。每次重开由 desktop.mjs 终止其临时测试进程，使用全新 WebView2 配置目录和同一隔离学习库。未模拟断电或单独的渲染进程故障。未写入本机草稿之前的输入不在本次验证范围。","",
    ...report.passed.map(label=>"- 通过 · "+label),"",report.error||"",...report.shots.map(file=>"!["+file+"]("+file+")\n")];
  await writeFile(join(out,"实测.md"),lines.join("\n"));
  await writeFile(join(out,"实测.json"),JSON.stringify(report,null,2));
  console.log(out);
}
