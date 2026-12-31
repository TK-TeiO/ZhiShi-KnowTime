// Real local stdio, separate child processes. Only use the disposable desktop harness.
import {spawn} from "node:child_process";
import {join,dirname,basename} from "node:path";
import {createInterface} from "node:readline";
import {once} from "node:events";
import assert from "node:assert/strict";

async function assistant(library){
  const dir=dirname(library);
  assert.match(basename(dir),/^zhishi-ui-/);
  const child=spawn(join(dir,"zhishi-ui-test.exe"),["--notes-mcp"],{
    cwd:dir,windowsHide:true,stdio:["pipe","pipe","ignore"]
  });
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
  let serial=0;
  const send=async(method,params,notify=false)=>{
    const reply=notify?undefined:once(lines,"line",{signal:AbortSignal.timeout(6000)});
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",method,params,...(notify?{}:{id:++serial})})+"\n");
    if(!reply)return;
    const msg=JSON.parse((await reply)[0]);assert.equal(msg.id,serial);
    assert.equal(msg.error,undefined);return msg.result;
  };
  await send("initialize",{protocolVersion:"2025-06-18",clientInfo:{name:"fixture",version:"1"}});
  await send("notifications/initialized",{},true);
  const catalog=await send("tools/list",{});
  assert.ok(catalog.tools.some(t=>t.name==="request_material_access"));
  return {
    async call(name,args={},denied=false){
      const result=await send("tools/call",{name,arguments:args});
      assert.equal(result.isError,denied,denied?"意外返回了资料":result.content[0].text.slice(0,80));
      return denied?null:JSON.parse(result.content[0].text);
    },
    close(){child.stdin.end();lines.close()}
  };
}

export async function exerciseAccess(page,library,read,shot){
  const button=name=>page.getByRole("button",{name,exact:typeof name==="string"}).first();
  const click=name=>button(name).click();
  const review=page.locator(".rv-practice");
  const proof=review.locator(".pr-proof").first();
  await proof.locator("summary").click();
  await proof.getByText(/错因或提醒/).waitFor();
  await review.scrollIntoViewIfNeeded();await shot("23 复盘依据");
  await click("安排明日复习");
  const plan=page.getByRole("dialog",{name:"安排明日复习"});
  await plan.getByText(/这个时段已有安排/).waitFor();
  assert.ok(await button("确认加入周历").isDisabled());
  await click("查找空档");
  assert.equal(await plan.getByLabel("开始时间").inputValue(),"19:30");
  await plan.getByLabel("计入任务").selectOption("demo3");
  await shot("24 明日复习");
  await click("确认加入周历");
  await button("查看周历").waitFor();
  const linked=read().schedule.find(s=>s.start===1170);
  assert.equal(linked.weekly,false);assert.equal(linked.end,1195);
  assert.equal(read().bookPractice.filter(r=>r.reviewSlots?.includes(linked.id)).length,1);
  await click("查看周历");await page.locator('.wk-card[data-start="1170"] .wk-edit').click();
  await click(/打开关联练习/);
  await page.getByRole("dialog",{name:"题集练习"}).getByText(/三个页框，依次访问/).waitFor();
  await click("退出练习");

  const a=await assistant(library);
  let b;
  try{
    b=await assistant(library);
    await a.call("search_materials",{},true);
    const receipt=await a.call("request_material_access");
    assert.equal(receipt.status,"waiting");
    await a.call("read_material",{ref:"S1",version:"none"},true);
    await click("知识问答");await click("打开 MCP 收件箱");await click("本机自检");
    await page.getByText(/工具目录完整/).waitFor();
    await click("资料授权");
    const panel=page.locator(".ma");
    await panel.getByText(receipt.code,{exact:true}).waitFor();
    await click("选择此连接");
    const option=q=>panel.locator(".ma-options").getByRole("checkbox",{name:q}).first();
    await option(/LRU 命中后/).check();
    await click("教材");await option(/408 体验课件/).check();
    await panel.getByLabel("起始页").fill("3");await panel.getByLabel("结束页").fill("3");
    await click("作答");await option(/LRU 命中后/).check();await option(/FIFO · 命中/).check();
    await click("复习卡");await option(/3 个页框/).check();
    await click("预览所选 5 项");
    await panel.locator(".ma-preview").waitFor();
    assert.ok(await button("确认限时授权").isDisabled());
    await panel.getByRole("checkbox",{name:/允许基于所选作答/}).check();
    await panel.getByRole("checkbox",{name:/已核对连接码/}).check();
    await button("确认限时授权").scrollIntoViewIfNeeded();
    await shot("25 限时共享预览");
    await click("确认限时授权");await button("立即撤销").waitFor();
    await b.call("search_materials",{},true);
    const result=await a.call("search_materials");
    assert.deepEqual(result.hits.map(h=>h.kind),["note","book","practice","practice","card"]);
    assert.ok(result.canProposeReview);
    const pageHit=await a.call("search_materials",{kind:"book",query:"更新顺序"});
    assert.match(pageHit.hits[0].at,/第 3 页 · 手动校正/);
    assert.equal((await a.call("search_materials",{query:"禁止发送"})).hits.length,0);
    const mistakes=await a.call("search_materials",{kind:"practice",query:"误用了 FIFO"});
    assert.ok(mistakes.hits.length);
    const {ref,start}=mistakes.hits[0];
    const detail=await a.call("read_material",{ref,start,version:mistakes.version});
    assert.match(detail.parts[0].text,/误用了 FIFO/);
    await a.call("read_material",{ref,start,version:"wrong"},true);
    await a.call("read_material",{ref:"S6",version:mistakes.version},true);
    const proposal={time:"19:30",minutes:15,refs:["S4"],version:mistakes.version};
    await a.call("propose_review",{...proposal,refs:["S1"]},true);
    assert.equal((await a.call("propose_review",proposal)).status,"waiting_for_user");
    assert.equal((await a.call("propose_review",proposal)).status,"waiting_for_user");
    await a.call("propose_review",{...proposal,minutes:30},true);
    assert.equal(read().schedule.length,2);
    await click("刷新连接");await click("核对复习建议");
    await plan.getByText(/这个时段已有安排/).waitFor();
    await click("查找空档");
    assert.equal(await plan.getByLabel("开始时间").inputValue(),"19:55");
    await plan.getByLabel("计入任务").selectOption("demo3");
    await shot("27 核对助手建议");
    if(process.argv.includes("--keep-example")){
      await plan.getByRole("button",{name:"取消",exact:true}).click();
      await click("拒绝建议");await panel.getByText(/已拒绝建议/).waitFor();
      assert.equal(read().schedule.length,2);
    }else{
      await click("确认加入周历");
      await panel.getByText(/已将你确认的复习时段/).waitFor();
      assert.equal(read().schedule.length,3);
      assert.ok(read().schedule.some(s=>!s.weekly&&s.start===1195&&s.end===1210));
    }
    await a.call("propose_review",proposal,true);
    await click("立即撤销");await panel.getByText(/该连接已停止访问/).waitFor();
    await a.call("search_materials",{},true);
    await panel.locator("summary").filter({hasText:"本机访问记录"}).click();
    assert.doesNotMatch(await panel.innerText(),/误用了 FIFO/);
    await shot("26 访问记录");
    await click("关闭导入");await click("总结回顾");
    console.log("复盘来源、排期冲突、空档、周历回题、两条独立 MCP 连接与四类授权通过");
  }finally{a.close();b?.close()}
}
