// node --experimental-strip-types test/integration/service-management.mjs [path-to-exe]
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";

const out=resolve("测试输出","模型管理");
const button=(root,name)=>root.getByRole("button",{name,exact:true});
const label=(root,name)=>root.getByLabel(name,{exact:!["默认思考模式","从列表选择模型"].includes(name)});
const first="fixture-for-study-only",second="example-rotation-only";

export async function checkManagement(exe){
  await mkdir(out,{recursive:true});
  const events=[];
  let n=0;
  const server=createServer(async(req,res)=>{
    const auth=req.headers.authorization;
    const event={path:req.url,auth:auth==="Bearer "+first?"first":auth==="Bearer "+second?"second":auth?"unexpected":"none"};
    events.push(event);
    res.setHeader("Content-Type","application/json");
    if(req.url==="/v1/models"&&req.method==="GET"){
      return res.end(JSON.stringify({data:[{id:"study-fast"},{id:"study-math"},{id:"study-math"},{id:first}]}));
    }
    if(req.url!=="/v1/chat/completions"||req.method!=="POST"){res.statusCode=404;return res.end("{}");}
    let source="";
    for await(const chunk of req)source+=chunk;
    const body=JSON.parse(source);
    event.body=body;
    const test=body.messages[0].content==="请只回答 OK";
    const content=test?"OK":"这是本机模拟解答第"+(++n)+"次。";
    if(body.stream){
      res.setHeader("Content-Type","text/event-stream");
      return res.end("data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\ndata: [DONE]\n\n");
    }
    res.end(JSON.stringify({choices:[{message:{content}}]}));
  });
  await new Promise((ok,fail)=>server.once("error",fail).listen(0,"127.0.0.1",ok));
  const base="http://127.0.0.1:"+server.address().port;
  const data=fixture(base+"/unused");
  data.aiRoutes={};
  data.newChatMode="default";
  try{
    await desktop(exe,data,async(start,read)=>{
      let page,center;
      const faults=[];
      const boot=async()=>{
        page=await start();
        page.on("pageerror",e=>faults.push(e.message));
        page.setDefaultTimeout(8500);
        await page.setViewportSize({width:1460,height:1520});
        await page.locator(".growth-strip").waitFor();
        center=page.locator(".sc-center");
      };
      const click=async name=>button(center,name).click();
      const open=async()=>{
        await button(page,"设置").click();
        await button(page,"AI 服务中心").click();
      };
      const local=async()=>button(center.locator("nav"),"本地模型").click();
      const confirm=async name=>button(page.getByRole("alertdialog"),name).click();
      const shot=async name=>{
        await center.screenshot({path:join(out,name+".png"),animations:"disabled"});
      };
      const chosen=async()=>label(center,"管理模型").inputValue();
      const secret=()=>label(center,"API 密钥");
      const pick=async id=>label(center,"管理模型").selectOption(id);
      const detail=()=>center.locator(".sm-options summary").click();
      const until=async ok=>{
        for(let i=0;i<80;i++){if(ok(read()))return;await delay(90);}
        throw Error("未等到服务偏好保存");
      };
      await boot();
      try{
        await open();
        await click("我的服务"); await click("添加服务");await click("自定义 API");
        await center.locator(".sm-presets summary").click();await click("DeepSeek 官方");
        assert.equal(await label(center,"模型名称").isEditable(),false);
        await detail();
        await label(center,"默认思考模式").selectOption("high");
        await center.getByLabel(/显示名称/).fill("推导讲解");
        await click("保存更改");
        await center.getByText(/已保存。原有分配/).waitFor();
        await detail();
        assert.equal(await label(center,"默认思考模式").inputValue(),"high");
        await shot("01-官方预设");
        await local();
        await click("添加本机接口");await click("本机问答");
        await label(center,"完整接口地址").fill(base+"/v1/chat/completions");
        await label(center,"模型名称").fill("study-fast");
        await center.getByLabel(/显示名称/).fill("日常问答");
        await secret().fill(first);
        await click("保存接口");
        const primary="本机 · 日常问答";
        await click(primary);
        const a=await chosen();
        assert.equal(await secret().inputValue(),"");
        assert.equal(events.length,0);
        await click("获取模型列表");
        await center.getByText(/已读取 2 个模型/).waitFor();
        assert.deepEqual(events,[{path:"/v1/models",auth:"first"}]);
        await click("添加模型");
        await label(center,"从列表选择模型").selectOption("study-math");
        assert.equal(await secret().count(),0);
        await center.getByLabel(/显示名称/).fill("高数精讲");
        await detail();
        await label(center,"附带历史轮数").fill("0");
        await label(center,"最大输出 Token").fill("1024");
        await label(center,"请求超时（秒）").fill("65");
        await label(center,"随机性（Temperature）").fill("0.3");
        await label(center,"流式显示回答").uncheck();
        await label(center,"允许发送图片").uncheck();
        const extra=center.locator(".sm-options textarea");
        await extra.fill('{"model":"other"}');
        await click("保存新模型");await center.getByText(/附加参数的名称/).waitFor();
        await extra.fill('{"top_p":0.85}');
        await shot("02-添加同账户模型");
        await click("保存新模型");
        await center.getByText(/已保存。原有分配/).waitFor();
        const b=await chosen();
        assert.notEqual(a,b);
        assert.equal(events.length,1);
        await click("试用模型");await confirm("发送测试");
        await center.getByText("测试通过",{exact:true}).waitFor();
        const trial=events.at(-1);
        assert.equal(trial.auth,"first");
        assert.deepEqual(trial.body,{model:"study-math",stream:false,max_tokens:1024,temperature:0.3,top_p:0.85,
          messages:[{role:"user",content:"请只回答 OK"}]});
        await click("设为默认");
        await until(d=>d.aiRoutes?.ai===b);
        await detail();await shot("03-参数与试用");
        await pick(a);
        assert.equal(await button(center,"移除服务").isDisabled(),true);
        await secret().fill(second);
        await click("保存更改");await confirm("替换密钥");
        await center.getByText(/已保存。原有分配/).waitFor();
        await click("复制配置");
        assert.equal(await secret().inputValue(),"");
        await secret().fill("discard-when-url-changes");
        await label(center,"完整接口地址").fill(base+"/other/chat/completions");
        assert.equal(await secret().inputValue(),"");
        await click("取消");
        await secret().fill("discard-when-url-changes");
        await label(center,"完整接口地址").fill(base+"/v2/chat/completions");
        assert.equal(await secret().inputValue(),"");
        await center.getByLabel(/显示名称/).fill("另一个接口");
        await click("另存为新服务");await confirm("另存服务");
        await button(center,"本机 · 另一个接口").waitFor();
        assert.equal(events.length,2);
        await center.getByText(/2 个模型 · 默认使用 高数精讲/).waitFor();
        await shot("04-按账户管理");
        await button(page,"知识问答").click();
        await button(page,"新对话").first().click();
        await page.locator(".servicePick").filter({hasText:"高数精讲"}).waitFor();
        for(let i=1;i<=2;i++){
          await page.locator(".composer textarea").fill(i===1?"第一道虚构的例题，什么是极限？":"第二道虚构的例题，什么是导数？");
          await button(page,"发送").click();
          await page.getByText("这是本机模拟解答第"+i+"次。",{exact:true}).waitFor();
          assert.equal(events.at(-1).auth,"second");
          assert.equal(events.at(-1).body.stream,false);
          assert.equal(events.at(-1).body.model,"study-math");
        }
        assert.doesNotMatch(events.at(-1).body.messages[0].content,/第一道虚构|手记禁止发送|本机模拟解答第1次/);
        const hasThread=d=>d.chat.threads.some(t=>t.provider===b&&t.messages.length===4);
        await until(hasThread);
        await boot();await open();await local();
        await click(primary);
        await pick(b);
        await detail();
        assert.equal(await label(center,"请求超时（秒）").inputValue(),"65");
        assert.equal(await label(center,"流式显示回答").isChecked(),false);
        assert.equal(await label(center,"附带历史轮数").inputValue(),"0");
        await click("试用模型");await confirm("发送测试");
        await center.getByText("测试通过",{exact:true}).waitFor();
        assert.equal(events.at(-1).auth,"second");
        await click("移除模型");await confirm("移除");
        await center.getByText(/已移除模型/).waitFor();
        assert.equal(await chosen(),a);
        await click("去分配");
        const selected=label(center,"默认 AI 模型");
        assert.equal(await selected.inputValue(),b);
        assert.match(await selected.locator("option:checked").innerText(),/未连接|服务不可用/);
        assert.ok(hasThread(read()));
        assert.doesNotMatch(JSON.stringify(read()),new RegExp(first+"|"+second+"|discard-when-url-changes"));
        assert.deepEqual(faults,[]);
        assert.equal(events.length,5);
      }catch(error){
        await center.screenshot({path:join(out,"diagnostic.png"),timeout:1600}).catch(()=>{});
        throw error;
      }
    },{offlineCatalog:{models:[]}});
    await writeFile(join(out,"打开示例.html"),'<!DOCTYPE html><html lang="zh"><meta charset="utf-8"><title>知时 · 模型管理</title><style>body{background:#f0f5f4;margin:36px auto;padding:0 24px;max-width:1024px;font:16px/1.8 "Microsoft YaHei",sans-serif;color:#173b37}img{width:100%;border-radius:14px;border:1px solid #cddedc}h2{margin-top:36px}</style><h1>同一份密钥，两个学习模型</h1><p>以下是隔离测试库的实际操作画面。示例接口只在测试时运行。没有连接真实账户。</p>'+
      ["01-官方预设","02-添加同账户模型","03-参数与试用","04-按账户管理"].map((id,i)=>'<h2>'+["官方地址固定，给模型取个好记的名字","添加另一个模型，沿用当前账户的密钥","试用高数精讲，给后续问答设独立参数","回到服务列表，按账户查看模型"][i]+'</h2><img src="'+id+'.png" alt="'+id+'">').join("")+
      '<p>实测通过。日常问答与高数精讲共用一份凭据。换密钥后发送两轮虚构题，第二轮没有携带第一轮内容。重启后再试用成功，移除模型后历史对话保留，默认服务显示未连接。</p></html>');
    return "官方预设、同一凭据的两个模型、读取列表、轮换密钥、改地址不带旧凭据、按配置发送两轮虚构题、重启与移除。";
  }finally{server.close();}
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(await checkManagement(resolve(process.argv[2]||"知时.exe")));
}
