import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync} from "node:fs";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {chromium} from "playwright-core";
import {preview} from "vite";
import {fixture,exercise,exampleAnswer,followupAnswer} from "./flow.mjs";
import {desktop} from "./desktop.mjs";
import {checkSlider} from "./demo-slider.mjs";
import {checkTagView} from "./tag-view.mjs";
import {checkContinuedNote} from "./continued-note.mjs";
import {checkManagement} from "./service-management.mjs";
import {checkLibrary} from "./library-evidence.mjs";
import {checkLearning} from "./learning-session.mjs";
import {checkLessonRequests} from "./lesson-requests.mjs";
import {encodeNote,decodeNote} from "../src/noteFormat.ts";

process.chdir(dirname(dirname(fileURLToPath(import.meta.url))));
const flags=new Set(process.argv.slice(2)), live=flags.has("--live"), selectionOnly=flags.has("--selection-only");
const native=flags.has("--desktop")||selectionOnly;
for(const arg of flags)assert.ok(["--desktop","--live","--reuse","--native-only","--selection-only"].includes(arg),"未知测试选项");
if(selectionOnly&&flags.size!==1)throw Error("教材校对专项需单独运行");
if(live&&!native)throw Error("真实联调要求桌面副本");
const reuse=flags.has("--reuse")||selectionOnly;
const onlyNative=flags.has("--native-only");
if(onlyNative&&(!native||!reuse))throw Error("单测桌面界面需复用已有候选程序");
const version=JSON.parse(await readFile("package.json","utf8")).version;
const started=new Date();
const out=resolve("测试输出");
await mkdir(out,{recursive:true});
const buildTemp=resolve(".tools/verify-temp");
await mkdir(buildTemp,{recursive:true});
const reportName=selectionOnly?"教材校对专项":live?"真实问答":onlyNative?"桌面快测":reuse?"界面快测":native?"桌面验收":"前端回归";
const rows=[],shots=[];
let platform="",hash="",stepName="",active;
const html=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
async function snap(page,title){
  const buffer=await page.screenshot({animations:"disabled",type:"jpeg",quality:86,timeout:8000});
  shots.push({title:platform+" · "+title,image:buffer.toString("base64")});
}
async function step(title,fn){
  stepName=platform+" · "+title;
  const time=Date.now();
  console.log("检查",stepName);
  const item={name:stepName,pass:false,detail:""};
  rows.push(item);
  try{
    item.detail=await fn()||"";
    item.pass=true;
  }catch(e){
    item.detail="未通过，检查命令行中的失败位置";
    throw e;
  }finally{item.seconds=((Date.now()-time)/1000).toFixed(1)}
}
async function report(ok){
  const htmlBody='<!doctype html><html lang="zh"><meta charset="utf-8"><title>知时 · '+reportName+'</title>'+
    '<style>body{max-width:980px;margin:auto;padding:36px 6%;background:#f4f7f3;color:#1c4138;font:16px/1.65 system-ui}h1{font-size:28px}b{color:#127157}em{color:#ae351b}section{display:grid;grid-template-columns:5em 1fr 5em;align-items:center;padding:12px;border-bottom:1px solid #dee7e1;background:white}small{color:#65766e}figure{margin:22px 0}img{width:100%;border-radius:12px}figcaption{font-weight:600;margin:8px 0}code{word-break:break-all}</style>'+
    '<h1>知时 '+html(version)+' · '+reportName+'　'+(ok?'<b>通过</b>':'<em>未通过</em>')+'</h1>'+
    '<p>'+started.toLocaleString("zh-CN")+' · 用时 '+((Date.now()-started)/1000).toFixed(1)+' 秒 · 仅虚构资料</p>'+
    '<p>'+(reuse?"复用已有构建，未重跑编译、业务和 Rust 测试。":"")+
    (selectionOnly?"仅运行 Windows 本机 OCR 校对场景，不调用问答服务。":live?"本次含单独的 Codex 真实问答检查。":"本次使用本机模拟问答，未调用真实模型。")+
    (native?"桌面测试只操作临时副本。":"本次未运行 Windows 程序。")+'</p>'+
    rows.map(r=>'<section>'+(r.pass?'<b>通过</b>':'<em>未通过</em>')+'<div>'+html(r.name)+'<br><small>'+html(r.detail)+'</small></div>'+r.seconds+' 秒</section>').join("")+
    (hash?'<p>测试程序 SHA-256<br><code>'+hash+'</code></p>':'')+
    shots.map(s=>'<figure><figcaption>'+html(s.title)+'</figcaption><img alt="'+html(s.title)+'" src="data:image/jpeg;base64,'+s.image+'"></figure>').join("")+
    '</html>';
  await writeFile(resolve(out,reportName+".html"),htmlBody);
  console.log("本地报告 · 测试输出/"+reportName+".html");
}
async function command(cmd,args){
  return new Promise((accept,reject)=>{
    const child=spawn(cmd,args,{windowsHide:true,stdio:["ignore","pipe","pipe"],
      env:{...process.env,TEMP:buildTemp,TMP:buildTemp,TMPDIR:buildTemp}});
    let log="";
    for(const stream of [child.stdout,child.stderr])stream.on("data",chunk=>{log+=chunk});
    child.on("error",reject);
    child.on("close",code=>{
      if(code!==0){console.error(log.slice(-2600));reject(Error("命令失败 "+cmd+" "+code))}
      else accept(log);
    });
  });
}
const node=(...args)=>command(process.execPath,args);
async function build(){
  platform="构建与业务";
  await step("业务规则、记忆卡和数据隔离",async()=>{
    const log=await node("--experimental-strip-types","--test","model.test.mjs","noteSync.test.mjs","petMemory.test.mjs","librarySync.test.mjs","demoProgress.test.mjs","nativeDemoState.test.mjs","programReplay.test.mjs","knowledgeRetrieval.test.mjs","librarySelection.test.mjs","libraryEvidence.test.mjs","growthPractice.test.mjs","libraryBackup.test.mjs","sharedTemplates.test.mjs","community/catalog.test.mjs","activityTime.test.mjs","planRanking.test.mjs");
    const passed=log.match(/# pass (\d+)/)?.[1];
    assert.ok(Number(passed)>0);
    return passed+" 项通过，"+(log.match(/# skipped (\d+)/)?.[1]??0)+" 项跳过";
  });
  await step("TypeScript、生产构建和资源清单",async()=>{
    await node("node_modules/typescript/bin/tsc","--noEmit");
    await node("node_modules/vite/bin/vite.js","build","--logLevel","warn");
    return (await node("check-assets.mjs","--dist")).trim();
  });
}
const exe=resolve(".tools/desktop-build/debug/zhishi.exe");
async function rust(){
  platform="桌面构建";
  const args=["--manifest-path","src-tauri/Cargo.toml","--locked","--features","custom-protocol","--target-dir",".tools/desktop-build"];
  const cargo=async(action,...extra)=>{
    const all=[action,...args,...extra];
    if(!existsSync(".tools/cargo/bin/cargo.exe"))return command("cargo",all);
    // Fixed project commands, no interpolated user paths or shell arguments.
    return command("pwsh",["-NoProfile","-Command",". ./环境.ps1; cargo "+all.join(" ")+"; exit $LASTEXITCODE"]);
  };
  await step("Rust 本机存储和服务测试",async()=>{
    const log=await cargo("test","--quiet");
    const result=log.match(/test result: ok\. (\d+) passed; 0 failed; (\d+) ignored/);
    assert.ok(result&&Number(result[1])>0);
    return result[1]+" 项通过，"+result[2]+" 项按配置跳过";
  });
  await step("生成 Windows 候选程序",async()=>{await cargo("build","--bin","zhishi")});
}

// The endpoint only accepts the invented model name and never uses a real credential.
async function modelServer(){
  const state={requests:[],mode:"ok",attachments:0,clips:0,readings:[],named:[],probes:[]};
  const server=createServer(async(req,res)=>{
    const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type","Access-Control-Allow-Methods":"POST, OPTIONS"};
    if(req.method==="OPTIONS"){res.writeHead(204,headers);res.end();return}
    try{
      if(req.method==="POST"&&req.url==="/fixture/tts"&&!req.headers.authorization){
        let body="";
        for await(const chunk of req)body+=chunk;
        const sample=JSON.parse(body);
        assert.equal(sample.model,"test-speech");
        assert.equal(sample.voice,"test-voice");
        assert.equal(sample.response_format,"wav");
        assert.ok(["moon","Why does the moon look different every night?"].includes(sample.input));
        state.readings.push(sample.input);
        const wav=Buffer.alloc(3244);
        wav.write("RIFF");wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);
        [16,65537,16000,32000,1048578].forEach((v,i)=>wav.writeUInt32LE(v,16+i*4));
        wav.write("data",36);wav.writeUInt32LE(wav.length-44,40);
        res.writeHead(200,{"Content-Type":"audio/wav"});res.end(wav);return;
      }
      if(req.method==="POST"&&req.url==="/fixture/named"&&!req.headers.authorization){
        let body="";
        for await(const chunk of req)body+=chunk;
        const sample=JSON.parse(body);
        if(sample.stream===false){
          assert.deepEqual(sample.messages,[{role:"user",content:"请只回答 OK"}]);
          state.probes.push(sample.model);
          if(sample.model==="local-math:large"){res.writeHead(404);res.end();return;}
          res.writeHead(200,{"Content-Type":"application/json"});
          res.end(JSON.stringify({choices:[{message:{content:"OK"}}]}));return;
        }
        assert.equal(sample.model,"local-math:small");
        state.named.push(sample.model);
        res.writeHead(200,{"Content-Type":"text/event-stream"});
        res.end("data: "+JSON.stringify({choices:[{delta:{content:"本机模拟回答成功。"}}]})+"\n\ndata: [DONE]\n\n");return;
      }
      if(req.method==="POST"&&req.url==="/fixture/clip"&&!req.headers.authorization){
        const chunks=[];
        for await (const chunk of req) chunks.push(chunk);
        const data=Buffer.concat(chunks);
        if(!String(req.headers["content-type"]).includes("multipart/form-data")||
          !data.includes("fixture-clip")||!data.includes("RIFF")||data.includes("Why does xxx"))throw Error();
        state.clips++;
        res.writeHead(200,{"Content-Type":"application/json"});
        res.end(JSON.stringify({text:"the moon looks diffrent"}));
        return;
      }
      if(req.method!=="POST"||req.url!=="/fixture"||req.headers.authorization)throw Error();
      let payload="";
      for await(const chunk of req)payload+=chunk;
      const body=JSON.parse(payload);
      if(body.model!=="fixture")throw Error();
      const contentParts=body.messages[0].content;
      const prompt=typeof contentParts==="string"?contentParts:contentParts[0].text;
      if(Array.isArray(contentParts)){
        state.attachment=contentParts[1]?.image_url?.url;
        if(state.attachment)state.attachments++;
      }
      state.requests.push(prompt);
      if(state.mode==="reject"){res.writeHead(400,headers);res.end("模拟问答失败");return}
      const source=prompt.includes("本次是查阅笔记");
      const follow=prompt.includes("多一个页框会怎样");
      const qa=source||follow||state.answer||prompt.includes("408 页面置换对照");
      const data=qa?{本轮:[]}:JSON.parse(prompt.split("\n").at(-1));
      const count=data.本轮.filter(t=>t.role==="我").length;
      const variant=prompt.includes("改变条件的新题");
      const result=count===0?"继续":variant?"独立正确":count===1?"继续":"讲清";
      const reply=variant?(count?"核对通过，淘汰 1 和 3。":"访问 1、2、3、1、2、4 时两种算法各淘汰谁？"):
        count===0?"我把 FIFO 和 LRU 弄混了。命中时怎么排？":count===1?"两条队列都挪吗？":"第四次访问后 FIFO 仍是 1、2、3，LRU 为 2、3、1。";
      const content=state.answer||(source?"第 5 步无需淘汰【1】。":follow?followupAnswer:qa?exampleAnswer:state.mode==="invalid"?"{}":JSON.stringify({reply,result,reason:"命中后只更新 LRU。",hint:false}));
      if(state.mode==="delay")await new Promise(r=>setTimeout(r,1200));
      const chunk=JSON.stringify({choices:[{delta:{content}}]});
      res.writeHead(200,{...headers,"Content-Type":"text/event-stream"});
      res.end("data: "+chunk+"\n\ndata: [DONE]\n\n");
    }catch{res.writeHead(400,headers);res.end()}
  });
  await new Promise((ok,fail)=>server.once("error",fail).listen(0,"127.0.0.1",ok));
  state.endpoint="http://127.0.0.1:"+server.address().port+"/fixture";
  state.close=()=>{if(server.listening)server.close();server.closeAllConnections()};
  return state;
}
async function saveExample(note){
  // Only the synthetic offline scenario reaches here. Live model output remains outside the file.
  if(note.text.includes('"page-replacement"')){
    const payload=encodeNote({...note,document:{...note.document,title:"验证示例 · 第 5 步为什么没有换出页？"}});
    const reopened=decodeNote(payload,note.day);
    assert.match(reopened.text,/保存时的演算/);
    await writeFile(resolve(out,"验证示例-页面置换四页框.zsn"),payload);
    return;
  }
  const payload=encodeNote({...note,document:{...note.document,title:"验证示例 · 408 页面置换"}});
  const reopened=decodeNote(payload,note.day);
  assert.ok(reopened.document.pages.some(p=>p.picture&&p.answer.includes("FIFO 淘汰 1，LRU 淘汰 2。")));
  await writeFile(resolve(out,"验证示例-408页面置换.zsn"),payload);
}
async function run(start,read,mock,isLive=false){
  active=null;
  try{
    await exercise({start:async(...args)=>active=await start(...args),read,step,snap,saveExample,mock,live:isLive});
  }catch(e){
    if(active&&!active.isClosed()&&!isLive)await snap(active,"失败现场 · "+stepName).catch(()=>{});
    throw e;
  }finally{active=null}
}
async function web(){
  platform="无头浏览器";
  const mock=await modelServer();
  let server,browser;
  try{
    // The Windows ephemeral range can contain ports blocked by Chromium.
    server=await preview({preview:{host:"127.0.0.1",port:4173,strictPort:false,open:false},logLevel:"error"});
    const url="http://127.0.0.1:"+server.httpServer.address().port;
    browser=await chromium.launch({channel:"msedge",headless:true});
    const context=await browser.newContext({viewport:{width:1180,height:790},locale:"zh-CN"});
    await context.route("**/*",route=>{
      const u=route.request().url();
      if(u.startsWith(url+"/")||u===mock.endpoint)return route.continue();
      return route.abort();
    });
    await context.addInitScript(data=>{
      if(!localStorage.getItem("zhishi-v1"))localStorage.setItem("zhishi-v1",JSON.stringify({revision:1,body:data}));
    },fixture(mock.endpoint));
    const page=await context.newPage();
    await run(async()=>{await page.goto(url);return page},()=>page.evaluate(()=>JSON.parse(localStorage.getItem("zhishi-v1")).body),mock);
    await step("空白学习库不指定厂商，先写草稿再连接服务也能继续",async()=>{
      // Reopen an empty journal in the disposable browser, with no real key.
      const blank=await context.newPage();
      blank.setDefaultTimeout(7000);
      const click=name=>blank.getByRole("button",{name,exact:true}).click();
      const sends=mock.requests.length;
      await blank.addInitScript(()=>localStorage.setItem("zhishi-v1",JSON.stringify({revision:0,body:null})));
      await blank.goto(url);
      await click("知识问答");
      await blank.locator(".servicePick").filter({hasText:"未选择模型"}).waitFor();
      const draft=blank.locator(".composer textarea");
      await draft.fill("虚构练习 · 比较两个算法");
      await click("发送");
      await blank.getByRole("alert").filter({hasText:"内容还没有发送"}).waitFor();
      await click("配置问答服务");
      await click("本地模型");
      await click("添加本机接口");
      await click("本机问答");
      await blank.getByLabel("完整接口地址").fill(mock.endpoint);
      await blank.getByLabel("模型名称",{exact:true}).fill("fixture");
      await click("保存接口");
      await click("设为默认");
      await click("功能分配");
      await snap(blank,"新用户 · 配置一次，各项跟随默认");
      await click("完成");
      await blank.locator(".servicePick").filter({hasText:"fixture"}).waitFor();
      assert.equal(await draft.inputValue(),"虚构练习 · 比较两个算法");
      assert.equal(mock.requests.length,sends);
      await blank.close();
    });
  }finally{await browser?.close();await server?.close();mock.close()}
}
async function selectionChecks(){
  for(const columns of [false,true]){
    const title=columns?"双栏摘录重开，同页两处高亮分别回到原选区":"单栏公式校正、撤销、写入题库和笔记、原文定位";
    await step(title,async()=>{
      const log=await node("--experimental-strip-types","test/selection-proof.mjs",exe,...(columns?["--columns"]:[]));
      const line=log.split(/\r?\n/).find(s=>s.startsWith("selection-proof-ok "));
      assert.ok(line,"缺少校对完成记录");
      const proof=JSON.parse(line.slice("selection-proof-ok ".length));
      assert.equal(proof.columns,columns);
      assert.equal(proof.regions,columns?3:1);
      return "已核对 "+proof.regions+" 次原文位置 · 测试输出/"+proof.path+"/实测.json";
    });
  }
}
async function windows(){
  platform="Windows 程序";
  hash=createHash("sha256").update(await readFile(exe)).digest("hex");
  if(selectionOnly)return selectionChecks();
  const mock=await modelServer();
  const offlineCatalog={models:[
    {slug:"example-math",visibility:"list",default_reasoning_level:"medium",
      supported_reasoning_levels:[{effort:"medium"},{effort:"xhigh"}]},
    {slug:"example-quick",visibility:"list",default_reasoning_level:"low",
      supported_reasoning_levels:[{effort:"low"},{effort:"persistent"}]},
    {slug:"example-hidden",visibility:"hide"}
  ]};
  try{await desktop(exe,fixture(mock.endpoint),(start,read)=>run(start,read,mock),{offlineCatalog})}
  finally{mock.close()}
  if(!live)await step("问答演示拖动、保存和离线续学",()=>checkSlider(exe));
  if(!live)await step("问答和笔记的标签列表、筛选和图谱",()=>checkTagView(exe));
  if(!live)await step("整理演示追加、分栏续学和导出重开",()=>checkContinuedNote(exe));
  if(!live)await step("多模型账户、参数生效、隔离与重启",()=>checkManagement(exe));
  if(!live)await step("查笔记、同页补选、节选和原文核对",()=>checkLibrary(exe));
  if(!live)await step("关联检索、随堂测验、函数与排序、伙伴再练",()=>checkLearning(exe));
  if(!live)await step("模拟模型出题、题卡保存和笔记检测发送范围",()=>checkLessonRequests(exe));
  if(!live&&!onlyNative)await selectionChecks();
  if(live)await desktop(exe,fixture(),(start,read)=>run(start,read,null,true));
}
let ok=false;
try{
  if(!reuse)await build();
  if(!onlyNative&&!selectionOnly)await web();
  if(native){
    if(!reuse)await rust();
    await windows();
  }
  ok=true;
}catch(e){
  process.exitCode=1;
  console.error("失败",stepName,String(e.message).slice(0,620),e.stack?.split("\n").find(l=>l.includes("flow.mjs"))??"");
}finally{await report(ok)}
