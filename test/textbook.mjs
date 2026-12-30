// Desktop regression with a self-authored 3-page PDF. No private library or AI calls.
import {desktop} from "./desktop.mjs";
import {fixture} from "./flow.mjs";
import {resolve,join} from "node:path";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import assert from "node:assert/strict";
const out=resolve("测试输出/学习资料/独立工作区");
const path=resolve("测试输出/学习资料/408 页面置换 · 书架体验.pdf");
// A clean checkout can build its own document. The optional local illustrated
// edition stays in the private test output and is never part of a release.
async function makeFixture(page){
  const jpeg=await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=1200;c.height=1460;
    const g=c.getContext("2d");g.fillStyle="white";g.fillRect(0,0,c.width,c.height);
    g.fillStyle="#173847";g.font="64px sans-serif";
    g.fillText("缺页中断",100,220);g.font="44px sans-serif";g.fillText("缺页中断与页面置换",100,430);
    return c.toDataURL("image/jpeg").split(",")[1];
  });
  const raw=Buffer.from(jpeg,"base64").toString("latin1");
  const stream=(s,options="")=>"<< /Length "+s.length+" "+options+" >>\nstream\n"+s+"\nendstream";
  const sheet=n=>"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 730] /Resources << /Font << /F1 9 0 R >> /XObject << /Photo 10 0 R >> >> /Contents "+n+" 0 R >>";
  const title=Buffer.from("页面置换的两种策略","utf16le").swap16().toString("hex");
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R /Outlines 11 0 R >>",
    "<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] >>",sheet(6),sheet(7),sheet(8),
    stream("BT /F1 20 Tf 50 620 Td (408 - Test document) Tj ET"),
    stream("BT /F1 20 Tf 50 620 Td (FIFO and LRU) Tj ET"),
    stream("q 600 0 0 730 0 0 cm /Photo Do Q"),"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream(raw,"/Type /XObject /Subtype /Image /Filter /DCTDecode /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1200 /Height 1460"),
    "<< /Type /Outlines /First 12 0 R /Last 12 0 R /Count 1 >>",
    "<< /Title <FEFF"+title+"> /Parent 11 0 R /Dest [4 0 R /Fit] >>"
  ];
  let pdf="%PDF-1.5\n",xref="0000000000 65535 f \n";
  for(const [i,obj] of objects.entries()){
    xref+=String(pdf.length).padStart(10,"0")+" 00000 n \n";
    pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
  }
  const start=pdf.length;
  pdf+="xref\n0 13\n"+xref+"trailer\n<< /Root 1 0 R /Size 13 >>\nstartxref\n"+start+"\n%%EOF";
  return Buffer.from(pdf,"latin1");
}
await mkdir(out,{recursive:true});
await desktop(resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe"),fixture(),async(start,read,library)=>{
 let page;
 const btn=name=>page.getByRole("button",{name,exact:typeof name==="string"}).first();
 const click=name=>btn(name).click();
 const shot=name=>page.screenshot({path:join(out,name+".png")});
 const open=async()=>{
   page=await start();page.setDefaultTimeout(8500);
   page.on("pageerror",e=>console.error(e.message.slice(0,200)));
   page.on("console",m=>{if(m.type()==="error"||/PDF|worker/i.test(m.text()))console.log(m.text().slice(0,210))});
   await page.getByRole("navigation",{name:"主导航"}).getByRole("button",{name:"学习资料",exact:true}).click();
   await page.locator(".tb-shelf").waitFor();
   assert.equal(await page.locator("dialog.tb").count(),0);
   assert.equal(await page.locator(".topbar nav [aria-current=page]").innerText(),"学习资料");
   assert.ok(await page.locator(".tb-main").evaluate(el=>el.clientWidth>=innerWidth-5));
 };
 try{
   await open();
   const session=await page.context().newCDPSession(page);
   const clipped=[];
   for(const width of [890,921,990,1031,1061,1070,1151,1180,1201,1366,1371,1421,1520,1661]){
     await session.send("Emulation.setDeviceMetricsOverride",{width,height:720,deviceScaleFactor:1,mobile:false});
     const overflow=await page.locator(".topbar nav").evaluate(el=>el.scrollWidth-el.clientWidth);
     if(overflow>1)clipped.push({width,overflow});
   }
   await session.send("Emulation.clearDeviceMetricsOverride");
   await session.detach();
   const pdf=process.argv.includes("--illustrated")?await readFile(path):await makeFixture(page);
   await writeFile(join(library,"408 体验样书.pdf"),pdf);
   const upload=()=>click("导入 PDF");
   await upload();
   await btn(/页面置换的两种策略/).waitFor();
   await click("索引");await click("选择整本");
   await page.getByRole("checkbox",{name:/扫描页同时/}).uncheck();
   await click(/处理所选页/);await page.getByText(/本次完成/).waitFor();
   await click("目录");
   await click(/页面置换的两种策略/);
   await page.locator(".tb-page canvas[aria-label='PDF 第 2 页']").waitFor();
   await click("收起侧栏");
   await page.locator(".tb aside").waitFor({state:"hidden"});
   assert.ok(await page.locator(".tb-right").evaluate(el=>el.clientWidth>=innerWidth-5));
   await shot("04 收起目录");
   await click("展开侧栏");
   await click("查找");
   const search=async text=>{
     await page.getByLabel("查找书内文字").fill(text);
     await page.locator(".tb-hit").filter({hasText:text==="LRU"?"第 2 页":"第 3 页"}).first().click();
     await page.locator(".tb-page mark").first().waitFor();
   };
   await search("LRU");await click("放大");
   await page.getByText("125%",{exact:true}).waitFor();
   await shot("01 文字定位");
   await click("下一页");await page.locator(".tb-page canvas[aria-label='PDF 第 3 页']").waitFor();
   await click("识别本页");
   await btn("重新识别").waitFor({timeout:20000});
   await search("缺页中断");await page.getByText(/命中 2 次/).waitFor();await shot("02 扫描页识别");
   await click("书架");await upload();
   await page.getByText(/书架已有/).waitFor();
   assert.equal(await page.locator(".tb-book").count(),1);
   await open();await page.locator(".tb-book").first().waitFor();
   await shot("03 书架");
   await page.locator(".tb-book").first().click();
   await page.locator(".tb-page canvas[aria-label='PDF 第 3 页']").waitFor();
   await page.locator(".tb-page mark").first().waitFor();
   assert.equal(await page.getByLabel("查找书内文字").inputValue(),"缺页中断");
   await click("摘录 / 提问");
   assert.match(await page.getByLabel("教材摘录").inputValue(),/缺页中断/);
   await page.getByLabel("教材摘录").fill("缺页中断未必需要置换。");
   await click("知识笔记");
   assert.equal(await page.locator(".kn-list").getByRole("button",{name:/学习资料/}).count(),0);
   await click("学习资料");
   assert.equal(await page.getByLabel("教材摘录").inputValue(),"缺页中断未必需要置换。");
   await click("带入知识问答");
   await page.locator(".chat textarea").first().waitFor();
   assert.match(await page.locator(".chat textarea").first().inputValue(),/PDF 第 3 页/);
   assert.equal(read().notes.length,1);
   await click("学习资料");
   await page.locator(".tb-page canvas[aria-label='PDF 第 3 页']").waitFor();
   await click("书架");
   await page.getByLabel("搜索书架").fill("LRU");
   await page.locator(".tb-hit").filter({hasText:"第 2 页"}).first().click();
   await page.locator(".tb-page canvas[aria-label='PDF 第 2 页']").waitFor();
   await page.locator(".tb-page mark").first().waitFor();
   await click("摘录 / 提问");await click("创建笔记草稿");
   await click("保存笔记");
   for(let i=0;i<40&&!read().notes.some(n=>n.text.includes("PDF 第 2 页"));i++)await page.waitForTimeout(100);
   assert.ok(read().notes.some(n=>n.text.includes("PDF 第 2 页")));
   await click("学习资料");
   await page.locator(".tb-page canvas[aria-label='PDF 第 2 页']").waitFor();
   await click("书架");await page.getByLabel("搜索书架").fill("");
   await click(/移除 408/);await click("确认移除");await page.locator(".tb-empty").waitFor();
   assert.deepEqual(await readFile(join(library,"408 体验样书.pdf")),pdf);
   assert.deepEqual(clipped,[],"主导航在这些宽度溢出 "+JSON.stringify(clipped));
   assert.ok(read().notes.some(n=>n.text.includes("PDF 第 2 页")));
   console.log("PDF 目录、文字查找、OCR、跨重启恢复、去重、问答草稿、搜索、笔记及移除通过");
 }catch(e){
   if(page&&!page.isClosed()){
     console.error((await page.locator("body").innerText()).slice(-540));
     await shot("检查中");
   }
   throw e;
 }
});
