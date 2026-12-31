// node --experimental-strip-types test/integration/lesson-requests.mjs [path-to-exe]
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdir} from "node:fs/promises";
import {resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {teachingExamples} from "../../src/teachingDemos.ts";

const button=(root,name)=>root.getByRole("button",{name,exact:true});
const question="给我出三道题测测我";
const blank="只在输入框出现的虚构填空稿";
const title="虚构标题哨兵";
const passage="先把两边各加三，再比较两个数的大小。";
const opening="为什么两边要加同一个数？";
const response="这样两数的差保持不变。";
const dir=resolve("测试输出","题卡与讲题请求");
const quiz=teachingExamples.find(e=>e.spec.kind==="quiz");
const block=["~~~zhishi-ui",JSON.stringify({zhishi:1,title:quiz.title,...quiz.spec}),"~~~"].join("\n");

async function waitForValue(read,reason){
  for(let i=0;i<100;i++){
    const value=read();
    if(value)return value;
    await delay(75);
  }
  throw Error(reason);
}

export async function checkLessonRequests(exe){
  await mkdir(dir,{recursive:true});
  const prompts=[];
  let rejected=false,stopped=false;
  const server=createServer(async(req,res)=>{
    try{
      if(req.method!=="POST"||req.url!=="/fixture"||
        Object.keys(req.headers).some(key=>/authorization|cookie|api[-_]?key|token|credential/i.test(key)))throw Error();
      const chunks=[];
      for await(const part of req)chunks.push(part);
      const body=JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const prompt=body.messages?.[0]?.content;
      if(body.model!=="fixture"||body.messages.length!==1||typeof prompt!=="string"||
        /"(?:api[_-]?key|token|password|authorization)"\s*:/i.test(JSON.stringify(body)))throw Error();
      const raw=JSON.stringify(body);
      if(raw.includes(blank)||/哨兵|禁止发送的虚构手记/.test(raw))throw Error();
      prompts.push(prompt);
      const index=prompts.length;
      if(index===2){
        // Hold the first partner request open until the app aborts the HTTP stream.
        res.on("close",()=>{stopped=true});
        res.writeHead(200,{"Content-Type":"text/event-stream"});
        res.flushHeaders();
        return;
      }
      if(index>4)throw Error();
      const content=index===1?block:JSON.stringify({
        reply:index===3?opening:"对，两数的差没有变。",
        result:index===3?"继续":"讲清",reason:"两边加同一个数不改变差。",hint:false,
      });
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
    }catch{
      rejected=true;
      res.writeHead(403).end();
    }
  });
  await new Promise((ok,fail)=>server.once("error",fail).listen(0,"127.0.0.1",ok));
  try{
    const data=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
    data.chat.threads=data.chat.threads.slice(0,1);
    data.reviewCards=[];
    data.growth=[];
    const note=(id,name,text)=>({id,kind:"知识笔记",day:"2026-12-30",text,
      document:{version:1,title:name,section:"虚构分区哨兵",tags:["虚构标签哨兵"],pages:[]}});
    data.notes.push(note("example-note",title,passage+"\n\n同篇未选段落哨兵。"),
      note("unrelated","另一篇虚构笔记","未选笔记哨兵。"));
    await desktop(exe,data,async(start,read)=>{
      let page;
      const errors=[];
      async function boot(){
        page=await start();
        page.setDefaultTimeout(12000);
        page.on("pageerror",e=>errors.push(e.name));
        await page.setViewportSize({width:1280,height:980});
        await page.locator(".growth-strip").waitFor();
      }
      const shot=(region,name)=>region.screenshot({path:join(dir,name+".png"),animations:"disabled"});
      try{
        await boot();
        await button(page,"知识问答").click();
        await page.locator('textarea[placeholder^="输入问题"]').fill(question);
        await button(page,"发送").click();
        const card=page.locator(".td-quiz").first();
        await card.waitFor();
        assert.equal(prompts.length,1);
        assert.match(prompts[0],/"kind":"quiz"/);
        assert.doesNotMatch(prompts[0],/zhishi-app|ZHISHI_KNOWLEDGE_|先讲清结论|考研复习/);
        assert.deepEqual(JSON.parse(prompts[0].split("\n当前对话：").at(-1)),[{role:"user",text:question}]);
        assert.equal(await card.locator("fieldset").count(),3);
        assert.equal(await card.locator(".td-right,.td-wrong").count(),0);
        await card.getByRole("radio").first().check();
        await card.getByRole("checkbox").nth(0).check();
        await card.getByRole("checkbox").nth(2).check();
        await card.getByRole("textbox").fill(blank);
        await button(card,"交卷").click();
        await card.locator(".td-score").filter({hasText:/2\s*\/\s*3/}).waitFor();
        assert.equal(await card.locator(".td-wrong").count(),1);
        await shot(card,"01-模拟回答交卷");
        await button(page,"存为笔记").click();
        await button(page,"保存笔记").click();
        const saved=await waitForValue(()=>read().notes.find(n=>n.document?.pages?.some(p=>p.question===question)),
          "未找到新保存的测验笔记");
        assert.ok(!JSON.stringify(read()).includes(blank));
        assert.equal(prompts.length,1);
        await boot();
        await button(page,"知识笔记").click();
        await page.locator(".kn-row").filter({hasText:saved.document.title}).first().click();
        const reopened=page.locator(".kn-reader .td-quiz").first();
        await reopened.waitFor();
        assert.equal(await reopened.locator("fieldset").count(),3);
        assert.ok(!(await reopened.innerText()).includes(blank));
        await shot(reopened,"02-重开测验笔记");

        await page.locator(".kn-row").filter({hasText:title}).click();
        await button(page,"讲给伙伴").click();
        const box=page.locator(".growth-dialog");
        await box.getByLabel("选择一段文字").selectOption("0");
        assert.equal(await box.locator(".teach-card p").textContent(),passage);
        assert.match(await box.locator(".teach-start").innerText(),/fixture/);
        assert.equal(prompts.length,1);
        await button(box,"开始检测").click();
        await waitForValue(()=>prompts.length===2,"未收到伙伴首次提问请求");
        const payload=i=>JSON.parse(prompts[i].split("\n").at(-1));
        assert.deepEqual(payload(1),{选段:passage,本轮:[]});
        await button(box,"停止").click();
        await box.getByText(/这次请求已停止/).waitFor();
        await waitForValue(()=>stopped,"停止后本机模拟连接未断开");
        assert.equal(read().growth?.flatMap(g=>g.lessons).length??0,0);
        await button(box,"开始检测").click();
        await box.getByText(opening,{exact:true}).waitFor();
        assert.equal(prompts[2],prompts[1]);
        await box.locator(".teach-footer textarea").fill(response);
        await button(box,"发送").click();
        await box.getByText("对，两数的差没有变。",{exact:true}).waitFor();
        assert.deepEqual(payload(3),{选段:passage,本轮:[{role:"伙伴",text:opening},{role:"我",text:response}]});
        for(const prompt of prompts.slice(1)){
          assert.ok(!prompt.includes(question)&&!prompt.includes(quiz.title));
          assert.doesNotMatch(prompt,/考研复习|example-note|demo-card/);
        }
        await shot(box,"03-仅选段与本轮");
        assert.equal(prompts.length,4);
        assert.equal(read().reviewCards?.length??0,0);
        assert.ok(!JSON.stringify(read()).includes(blank));
        assert.deepEqual(errors,[]);
      }catch(error){
        if(page&&!page.isClosed())await shot(page,"诊断现场").catch(()=>{});
        throw error;
      }
    },{offlineCatalog:{models:[]}});
    assert.equal(rejected,false,"模拟端点拒绝了非预期请求、凭证或范围外内容");
    return "桌面本机模拟通过。自然语言出题、交卷、重启回看、选段讲题、停止和重试均已核对，填空原文未写入学习库或发送。";
  }finally{
    server.closeAllConnections();
    server.close();
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  console.log(await checkLessonRequests(resolve(process.argv[2]||"知时.exe")));
