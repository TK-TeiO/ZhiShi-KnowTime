// Run after npm run build. Use synthetic pages and a fake transport only.
import assert from "node:assert/strict";
import {preview} from "vite";
import {chromium} from "playwright-core";
import {fixture} from "./flow.mjs";

function mockTransport(){
  function pdf(n,content){
    const stream="BT /F1 10 Tf 60 700 Td ("+content+") Tj ET";
    const objects=["<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count "+n+" /Kids ["+Array.from({length:n},(_,i)=>(i+5)+" 0 R").join(" ")+"] >>",
      "<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      ...Array(n).fill("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 3 0 R >>")];
    let raw="%PDF-1.5\n",xref="0000000000 65535 f \n";
    objects.forEach((obj,i)=>{xref+=String(raw.length).padStart(10,"0")+" 00000 n \n";raw+=(i+1)+" 0 obj\n"+obj+"\nendobj\n"});
    return new TextEncoder().encode(raw+"xref\n0 "+(n+5)+"\n"+xref+"trailer\n<< /Root 1 0 R /Size "+(n+5)+" >>\nstartxref\n"+raw.length+"\n%%EOF").buffer;
  }
  window.asked=[];
  window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
    if(cmd==="fetch_paper"){
      window.asked.push(args.name);
      if(args.name.endsWith(".zip"))return new ArrayBuffer(1);
      return args.name.includes("answers")?pdf(52,"ABCD".repeat(10)):pdf(204,"Test question");
    }
    if(cmd!=="unpack_paper")throw Error(cmd);
    const a=pdf(30,"Synthetic paper"),b=pdf(2,"ABCD".repeat(10));
    const packed=new Uint8Array(a.byteLength+b.byteLength+8),view=new DataView(packed.buffer);
    view.setUint32(0,a.byteLength,true);packed.set(new Uint8Array(a),4);
    view.setUint32(4+a.byteLength,b.byteLength,true);packed.set(new Uint8Array(b),8+a.byteLength);
    return packed.buffer;
  }};
}

const server=await preview({configFile:false,preview:{host:"127.0.0.1",port:4173,open:false},logLevel:"error"});
const url="http://127.0.0.1:"+server.httpServer.address().port;
let browser;
try{
  browser=await chromium.launch({channel:"msedge",headless:true});
  const p=await browser.newPage({locale:"zh-CN"});
  await p.route("**/*",r=>r.request().url().startsWith(url+"/")?r.continue():r.abort());
  await p.addInitScript(mockTransport);
  await p.addInitScript(data=>{
    if(!localStorage.getItem("zhishi-v1"))localStorage.setItem("zhishi-v1",JSON.stringify({revision:1,body:data}));
  },fixture());
  p.setDefaultTimeout(15000);
  const click=name=>p.getByRole("button",{name,exact:typeof name==="string"}).first().click();
  const open=async()=>{await p.goto(url);await click("学习资料");await click("题库")};
  const picker=p.locator("details.qb-panel").filter({hasText:"历年真题 · 选科下载"});
  const installed=n=>p.waitForFunction(n=>(JSON.parse(localStorage.getItem("zhishi-v1")).body.questionBanks??[]).length===n,n);
  await open();await picker.locator("summary").first().click();
  assert.equal(await picker.locator(".qb-subjects button").count(),6);
  await click("整科下载并预览");
  const select=p.getByLabel("按年预览");
  await select.waitFor({timeout:120000});
  assert.equal(await select.locator("option").count(),19);
  await select.selectOption({index:18});
  assert.match(await p.locator(".qb h2").innerText(),/2009/);
  assert.deepEqual(await p.evaluate(()=>window.asked),["2027-408.zip","all-cs408-questions.pdf","all-cs408-answers.pdf"]);
  await installed(0);await click("确认安装 · 19 个年份");await installed(19);
  await open();
  await p.locator("summary").filter({hasText:"408 计算机 · 历年真题"}).click();
  await click(/408 计算机 · 2027/);await click("顺序练习");
  await p.getByAltText("练习题图").first().waitFor();await click("退出练习");
  await click("移除题库");await click("确认移除");await installed(18);
  await picker.locator("summary").first().click();
  await click("补齐缺少年份并预览");await click("确认安装 · 1 个年份");await installed(19);
  assert.deepEqual(await p.evaluate(()=>window.asked),["2027-408.zip"]);
  await picker.locator("summary").first().click();
  await picker.getByText(/已装齐 19 个年份/).waitFor();
  console.log("六科选择、整科只取三份原件、切换预览、确认前不入库、重开练习、只补缺年与防重复通过");
}finally{await browser?.close();server.httpServer.close()}
