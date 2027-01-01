import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {blank,date} from "../../src/model.ts";
import {demoBook} from "../../src/teaching.ts";
import {checkDictation} from "./dictation.mjs";
const question="408 页面置换对照。3 个页框，访问 1、2、3、1、4，逐步演示 FIFO 和 LRU。";
export const followupAnswer="4 个页框时，第 5 步有空位，无需淘汰。两种算法的缺页率均为 $4/5$。";
export const exampleAnswer=[
  "命中已有页后，FIFO 保持顺序，LRU 更新访问次序。命中率 $1/5$。",
  "~~~zhishi-steps",
  JSON.stringify({title:"页面置换 · 三个页框",steps:[
    {label:"装入前三页",detail:"队列都是 1、2、3。",cells:["1","2","3"]},
    {label:"再次命中 1",detail:"LRU 更新为 2、3、1，FIFO 保持原序。",cells:["2","3","1"]},
    {label:"访问 4",detail:"FIFO 淘汰 1，LRU 淘汰 2。",cells:["3","1","4"]}
  ]}),
  "~~~"
].join("\n");

export function fixture(endpoint){
  const d=demoBook(date());
  d.items.unshift(blank().items[0]);
  d.autoPet=false;
  d.notes=[{id:"untouched",day:date(),text:"禁止发送的虚构手记",kind:"手记"}];
  if(endpoint){
    Object.assign(d,{provider:"api",model:"fixture",endpoint,newChatMode:"fixed"});
    d.chat={selected:"initial",folders:[],threads:[
      {id:"initial",title:"",messages:[],updated:Date.now()},
      {id:"reasoning",title:"推理模型示例",provider:"codex",messages:[],updated:Date.now()},
      {id:"glm",title:"智谱 · 截图提问示例",provider:"glm",updated:Date.now(),
        messages:[{role:"user",text:"模拟题 · 有三个空页框，怎样比较 FIFO 和 LRU？"},
          {role:"assistant",text:"示例回答 · 先列出页面访问序列，再检查每次命中后队列有没有变化。"}]},
      {id:"router",title:"免费 GLM · 文字示例",provider:"openrouter",updated:Date.now(),
        messages:[{role:"user",text:"模拟题 · 缺页一定需要换出吗？"},
          {role:"assistant",text:"示例回答 · 有空页框时，可以直接装入，不必换出已有的页面。"}]},
      {id:"kimi",title:"Kimi 思考档位示例",provider:"kimi",updated:Date.now(),
        messages:[{role:"user",text:"模拟题 · 哪种算法会更新访问顺序？"},
          {role:"assistant",text:"示例回答 · LRU 会在命中后调整顺序，FIFO 保持原顺序。"}]},
      {
      id:"controls",title:"演示与追问选项",provider:"deepseek",updated:Date.now(),
      messages:[{role:"user",text:"演示如何计数"},{role:"assistant",text:[
        "每前进一步，计数加一。","~~~zhishi-app",
        "<html><head><title>计数器</title></head><body>示例按钮<button id='next'>计数</button><script>let i=0;document.getElementById('next').onclick=()=>document.getElementById('next').textContent=String(++i)</script></body></html>",
        "~~~"
      ].join("\n")}]
    }]};
  }
  return d;
}
const button=(base,name)=>base.getByRole("button",{name,exact:typeof name==="string"});
async function account(base,name,linked=false){
  if(await button(base,"返回列表").count())await button(base,"返回列表").click();
  if(!linked)await button(base,"添加服务").click();
  await button(base,name).click();
}
async function until(read,predicate,reason){
  for(let i=0;i<75;i++){
    const d=await read();
    if(d&&predicate(d))return d;
    await delay(80);
  }
  throw Error(reason);
}
const getBook=d=>d.growth.find(b=>b.bookId==="example");

// Use the actual sandboxed lesson, including the note's replay journal.
export async function checkPizza({open,read,snap}){
  let page=await open();
  await button(page,"知识问答").click();
  await button(page,"新对话").first().click();
  await button(page,"智能 UI 示例").click();
  const demo=page.getByRole("dialog",{name:"智能 UI 示例"});
  assert.equal(await button(demo,"披萨挑战").getAttribute("aria-pressed"),"true");
  const frame=demo.frameLocator(".program-card iframe");
  const result=frame.locator("#result");
  await frame.locator("#right").waitFor();
  assert.equal(await result.isVisible(),false);
  await snap(page,"先猜哪份更多");
  await frame.locator("#right").click();
  await result.filter({hasText:"左边比右边多 12.5%"}).waitFor();
  assert.match(await frame.locator("#areaA").innerText(),/36π/);
  assert.match(await frame.locator("#areaB").innerText(),/32π/);
  await snap(page,"直径与面积");
  await frame.locator("#diameter").fill("11");
  await result.filter({hasText:"右边比左边约多 5.8%"}).waitFor();
  await frame.locator("#again").click();
  await frame.locator("#left").waitFor({state:"visible"});
  await frame.locator("#left").click();
  await result.filter({hasText:"猜对了"}).waitFor();
  assert.equal(await frame.locator("#diameter").inputValue(),"12");
  await frame.locator("#n4").click();
  await frame.locator("#areaB").filter({hasText:"64π"}).waitFor();
  await frame.locator("#diameter").fill("16");
  await result.filter({hasText:"两边面积相等"}).waitFor();
  await button(demo,"存为笔记").click();
  await button(page,"保存笔记").click();
  const find=d=>d.notes.find(n=>n.document?.title?.startsWith("披萨挑战"));
  const state=await until(read,d=>find(d)?.document.demoProgress?.length,"披萨实验进度未保存");
  page=await open();
  await button(page,"知识笔记").click();
  await page.locator(".kn-row").filter({hasText:"披萨挑战"}).first().click();
  const note=page.frameLocator(".program-card iframe").last();
  await note.locator("#result").filter({hasText:"两边面积相等"}).waitFor();
  assert.equal(await note.locator("#diameter").inputValue(),"16");
  assert.equal(await note.locator("#n4").getAttribute("aria-pressed"),"true");
  await snap(page,"重开笔记继续实验");
  await note.locator("#n3").click();
  await note.locator("#result").filter({hasText:"左边比右边约多 33.3%"}).waitFor();
  return find(state);
}

export async function exercise({start,read,mock,step,snap,saveExample,live=false}){
  let page,dialog;
  const faults=[];
  async function open(keepProfile=false){
    page=await start(undefined,keepProfile);
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>faults.push(e.name));
    page.on("requestfailed",req=>{
      if(/\/Formula-[\w-]+\.(css|js)$/.test(req.url()))faults.push("公式资源未能载入");
    });
    dialog=page.locator(".growth-dialog");
    await page.locator(".growth-strip").waitFor();
  }
  const click=name=>button(dialog,name).click();
  const profile=()=>button(page,"个人中心").click();
  const show=()=>page.locator(".growth-strip").click();
  async function modelResult(){
    await dialog.locator('.teach-feed, .teach-footer [role="alert"]').first().waitFor({timeout:live?99000:9000});
    if(await dialog.locator('.teach-footer [role="alert"]').count())
      throw Error("讲题请求未通过 · "+(await dialog.locator('.teach-footer [role="alert"]').innerText()).slice(0,90));
  }
  if(live){
    await step("真实 Codex · 虚构卡片提问与追问",async()=>{
      await open();await show();await click("检测学习成果");
      assert.match(await dialog.locator(".teach-start").innerText(),/Codex/);
      await click("开始检测");await modelResult();
      const input=dialog.locator(".teach-footer textarea");
      await input.fill("命中已有页面时 FIFO 不变，LRU 把它移到队尾。请按这个规则试一次。");
      await click("发送");
      await dialog.locator('.teach-turn:nth-child(3), .teach-footer [role="alert"]').first().waitFor({timeout:99000});
      await modelResult();
      assert.match(await dialog.locator(".teach-turn").last().innerText(),/FIFO|LRU|队尾|命中|装入/i);
      await snap(page,"真实服务 · 虚构题的文字交流");
      assert.deepEqual(faults,[]);
    });
    return;
  }

  await step("新建计划书选择 Kimi，切回千问并检查学习记录",async()=>{
    await open();
    assert.equal(await page.locator(".shell").getAttribute("data-scheme"),"day");
    await button(page,"新建").click();
    const form=page.locator(".dialog form");
    await form.locator('[name="name"]').fill("成为软件工程师");
    assert.equal(await form.locator(".growth-choice option").count(),25);
    await form.locator(".growth-choice select").selectOption("kimi-q");
    await button(form,"保存").click();
    await page.locator(".growth-strip").filter({hasText:"Kimi"}).waitFor();
    await profile();
    assert.equal(await dialog.locator(".growth-shelf [data-owned=true]").count(),0);
    await click("成就");
    await dialog.getByLabel("阶段目标").fill("完成第一节练习");
    await click("保存目标");
    await click("完成阶段");await button(page,"确认完成").click();
    await button(dialog,"已完成").waitFor();
    assert.equal(await button(dialog,"颁发学士帽").count(),0);
    await click("考研复习");
    assert.equal(await dialog.getByLabel("阶段目标").inputValue(),"完成操作系统第一轮复习");
    await snap(page,"个人中心 · 各计划书独立统计日常成就与阶段");
    await click("成为软件工程师");
    await dialog.getByText("完成第一节练习",{exact:true}).waitFor();
    assert.equal((await read()).growth.find(g=>g.lookId==="kimi-q").awards.length,0);
    await click("关闭");
    await page.getByLabel("选择计划书").selectOption("example");
    await show();
    assert.match(await dialog.locator(".growth-counts").innerText(),/48分钟[\s\S]*18分钟[\s\S]*2 \/ 4/);
    assert.equal(await dialog.locator(".growth-shelf,.growth-goal,.growth-award,.wardrobe").count(),0);
    await snap(page,"本书两天累计 48 分钟，完成 2 项任务");
    assert.equal(mock.requests.length,0);
  });
  await step("试戴帽子与胸针，切换动作和颜色不颁奖",async()=>{
    const before=getBook(await read());
    await click("关闭");await profile();
    await dialog.locator(".wardrobe summary").click();
    await click("试戴整套");
    await click("酒红");await click("别在帽子上");
    await dialog.getByLabel("预览动作").selectOption("nap");
    const mirror=dialog.locator(".wardrobe-mirror");
    await mirror.locator('[data-action="nap"] [data-cap="claret"] [data-site="cap"]').waitFor();
    assert.equal(await page.locator(".petLink [data-cap]").count(),0);
    await snap(page,"千问试戴 · 小睡时帽沿随头倾斜");
    await click("结束试戴");
    await dialog.locator(".wardrobe summary").click();
    assert.deepEqual(getBook(await read()),before);
    await click("关闭");await show();
  });
  await step("示例纠正错误规则，退出不影响原库",async()=>{
    await click(/体验考研示例/);await click("检测学习成果");await click("开始检测");
    await click("按我的规则演算");
    await dialog.getByText(/分别淘汰 1 和 1/).waitFor();
    await dialog.getByLabel(/LRU 命中后/).selectOption("1");
    await click("按我的规则演算");
    await dialog.getByText(/分别淘汰 1 和 2/).waitFor();
    await snap(page,"修正命中规则，伙伴按新顺序重算");
    await click("结束并看小结");await click("只留小结");
    await click("查看示例个人中心");await click("成就");
    await dialog.getByLabel("阶段类型").selectOption("最终阶段");
    await click("保存目标");await click("颁发学士帽");await button(page,"确认并颁发学士帽").click();
    await button(dialog,"已完成").waitFor();
    await click("返回");await click("返回");
    assert.equal(getBook(await read()).awards.length,1);
    assert.equal(getBook(await read()).lessons.length,1);
    assert.equal(mock.requests.length,0);
  });
  await step("异常回复、手动停止与重试均不提前写卡",async()=>{
    await click("检测学习成果");
    assert.match(await dialog.locator(".teach-start").innerText(),/fixture/);
    assert.equal(mock.requests.length,0);
    mock.mode="invalid";
    await click("开始检测");
    await dialog.getByText(/缺少提问或核对字段/).waitFor();
    mock.mode="delay";
    await click("开始检测");
    await until(read,()=>mock.requests.length===2,"未收到延时请求");
    await click("停止");await dialog.getByText(/已停止/).waitFor();
    mock.mode="ok";
    assert.equal((await read()).reviewCards[0].attempts,0);
    assert.equal(getBook(await read()).lessons.length,1);
  });
  await step("主动讲题、追问和小结，原卡次数及到期日不变",async()=>{
    const prior=(await read()).reviewCards;
    await click("开始检测");await modelResult();
    const input=dialog.locator(".teach-footer textarea");
    await input.fill("命中就挪到队尾");
    assert.equal(mock.requests.length,3);
    await click("发送");await dialog.getByText(/两条队列都挪/).waitFor();
    await input.fill("只移动 LRU，FIFO 保持装入顺序。");
    await input.press("Control+Enter");
    await dialog.getByText(/第四次访问后/).waitFor();
    assert.equal(mock.requests.length,5);
    for(const p of mock.requests)assert.doesNotMatch(p,/禁止发送的虚构手记|考研复习|demo-card|成为软件工程师|已讲清原理/);
    await snap(page,"模拟问答 · 按解释演示，允许纠正");
    await click("结束并看小结");
    await dialog.getByLabel(/已核对/).check();
    await click("只留小结");
    const saved=await until(read,d=>getBook(d).lessons.length===2,"小结未保存");
    assert.deepEqual(saved.reviewCards,prior);
    assert.equal(getBook(saved).lessons[0].outcome,"已讲清");
  });
  await step("隔日独立变式、证据核对与本人授勋",async()=>{
    await click("检测学习成果");await dialog.getByLabel("怎么练").selectOption("做变式");
    await click("开始检测");await modelResult();
    await dialog.locator(".teach-footer textarea").fill("1，3");await click("发送");
    await dialog.getByLabel(/首次独立做对/).check();
    await dialog.getByText(/将记为「独立变式」/).waitFor();
    await click("只留小结");
    await click("关闭");await profile();
    await button(dialog,"核对并授勋").waitFor();
    assert.equal(getBook(await read()).awards.length,1);
    await snap(page,"核对练习依据，尚未自动授勋");
    await click("核对并授勋");await button(page,"确认授勋").click();
    await until(read,d=>getBook(d).pin==="teach/demo-card","未展示专题徽章");
    await click("成就");
    assert.equal(await button(dialog,"颁发学士帽").count(),0);
    await dialog.getByLabel("阶段类型").selectOption("重大阶段");
    await click("保存目标");
    await click("颁发学士帽");await button(page,"确认并颁发学士帽").click();
    await until(read,d=>getBook(d).pin?.startsWith("goal/"),"未保存学士帽");
    await snap(page,"本人确认重大阶段后颁发学士帽");
    await click("徽章");
    await dialog.locator('.growth-portrait [data-brooch="专题小教员"][data-site="coat"]').waitFor();
    await dialog.locator(".wardrobe summary").click();
    await click("松绿");await click("别在帽子上");
    await dialog.locator('.growth-portrait [data-cap="forest"] [data-site="cap"]').waitFor();
    await click("摘下帽子");
    await dialog.locator('.growth-portrait [data-site="coat"]').waitFor();
    await click("戴上帽子");
    await dialog.locator('.growth-portrait [data-cap="forest"] [data-site="cap"]').waitFor();
    await click("关闭");await show();
    await dialog.locator(".growth-choice select").selectOption("kimi-q");
    const d=await until(read,d=>getBook(d).lookId==="kimi-q","换人未保存");
    assert.equal(getBook(d).awards.length,3);
    assert.equal(getBook(d).awards[0].lookId,"qwen-q");
    await click("关闭");
  });
  await step("重开保留成果，复习卡独立自评一次并撤回",async()=>{
    await open();
    await page.locator('.petLink .dressed [data-cap="forest"] [data-brooch="专题小教员"]').waitFor();
    assert.match(await page.locator(".growth-strip").innerText(),/Kimi/);
    assert.equal(await dialog.count(),0);
    assert.equal(mock.requests.length,7);
    await snap(page,"重开后 Kimi 接续本书，保留 3 件纪念");
    await page.locator(".mr-today").click();
    await button(page,"讲给伙伴").click();
    await dialog.getByLabel("由谁核对").selectOption("自己核对");
    await click("开始检测");
    await dialog.locator(".teach-footer textarea").fill("按最后使用时间淘汰。");
    await click("提交并核对");await dialog.locator(".teach-end textarea").fill("再看最近使用时间。");
    await click("存小结并回原卡自评");
    await button(page,"会了").click();
    await until(read,d=>d.reviewCards[0].attempts===1,"自评未写入");
    await button(page,"撤回上一题").click();
    await until(read,d=>d.reviewCards[0].attempts===0,"自评撤回失败");
    await button(page,"关闭记忆卡").click();
    assert.equal(mock.requests.length,7);
    assert.deepEqual(faults,[]);
  });
  await step("独立桌宠四角拖放、取消与重开后恢复大小",async()=>{
    async function wake(){
      const ready=page.context().waitForEvent("page",{timeout:10000});
      await page.locator(".petLink").click();
      const pet=await ready;
      pet.setDefaultTimeout(6500);
      await pet.locator('.petAvatar [data-cap="forest"] [data-site="cap"]').waitFor();
      return pet;
    }
    let pet=await wake();
    const measure=async()=>Math.round((await pet.locator(".pet-frame").boundingBox()).width);
    // The app saves the new size before WebView2 finishes moving its window.
    // The pointer uses screen coordinates, while Playwright moves relative to
    // the window. Let the previous placement settle before starting a drag.
    const settled=async()=>pet.evaluate(async()=>{
      let prior="",stable=0;
      for(let i=0;i<60;i++){
        await new Promise(resolve=>requestAnimationFrame(resolve));
        const state=[screenX,screenY,innerWidth,innerHeight].join(",");
        if(state===prior)stable++;else stable=0;
        if(stable>=5)return {x:screenX,y:screenY};
        prior=state;
      }
      throw Error("桌宠窗口还在移动");
    });
    const drag=async(corner,delta,cancel=false)=>{
      const origin=await settled();
      const grip=pet.locator('[data-corner="'+corner+'"]');
      const box=await grip.boundingBox();
      await pet.mouse.move(box.x+9,box.y+9);
      await pet.mouse.down();
      const x=box.x+9+(corner.endsWith("e")?delta:-delta);
      const y=box.y+9+(corner.startsWith("s")?delta:-delta);
      await pet.mouse.move(x,y);
      const after=await settled();
      if(origin.x!==after.x||origin.y!==after.y)
        await pet.mouse.move(x+origin.x-after.x,y+origin.y-after.y);
      if(cancel)await pet.keyboard.press("Escape");
      await pet.mouse.up();
    };
    assert.equal(await measure(),190);
    await drag("nw",24,true);
    assert.equal(await measure(),190);
    for(const [corner,delta,size] of [["nw",24,214],["ne",24,238],["se",-18,220],["sw",-16,204]]){
      await drag(corner,delta);
      await until(read,d=>d.petSize===size,corner+" 角拖放未保存，实际 "+await measure());
      assert.equal(await measure(),size);
    }
    await pet.locator(".petAvatar").click();
    await pet.locator('.petAvatar [data-action="happy"] [data-cap="forest"]').waitFor();
    await snap(pet,"Kimi · 换伙伴后保留帽子、徽章和尺寸");
    await pet.locator('button[title="收起"]').click();
    await page.locator(".petLink").filter({hasText:"唤醒桌宠"}).waitFor();
    pet=await wake();
    assert.equal(await measure(),204);
    await pet.locator('button[title="收起"]').click();
    await page.locator(".petLink").filter({hasText:"唤醒桌宠"}).waitFor();
  });
  await step("计时中切换计划书，当前伙伴和记录归属保持不变",async()=>{
    const books=page.getByLabel("选择计划书");
    await show();
    await dialog.locator(".growth-choice select").selectOption("qwen-q");
    await until(read,d=>getBook(d).lookId==="qwen-q","换人未保存");
    await click("关闭");
    await button(page,"开始专注").click();
    const before=await until(read,d=>!!d.active,"计时未启动");
    const engineer=before.items.find(t=>t.name==="成为软件工程师");
    await books.selectOption(engineer.id);
    await page.locator('.petLink [data-look="qwen-q"]').waitFor();
    assert.match(await page.locator(".growth-strip").innerText(),/Kimi/);
    await delay(1120);
    await button(page,"结束").click();
    const after=await until(read,d=>!d.active,"计时未保存");
    assert.ok(after.logs.some(l=>l.sessionId===before.active.sessionId&&l.bookId==="example"&&l.end-l.start>=1000));
    await books.selectOption("example");
    await page.locator('.pb-item:not(.pb-done) .pb-check').first().click();
    await page.locator('.pb-item:not(.pb-done) .pb-check').first().click();
    await until(read,d=>getBook(d).awards.some(a=>a.key==="chapter"),"章节书签未解锁");
  });
  await step("单击切换思考强度不丢选区，方向键可操作，重开只保留长期选项",async()=>{
    const sends=mock.requests.length;
    await button(page,"知识问答").click();
    await page.locator('.thread-link[title="演示与追问选项"]').click();
    const group=()=>page.getByRole("radiogroup",{name:"DeepSeek 思考强度"});
    const thinking=()=>page.getByRole("switch",{name:"深度思考"});
    const effort=name=>group().getByRole("radio",{name,exact:true});
    const source=()=>page.getByLabel("附上演示源码");
    assert.equal(await group().getByRole("radio").count(),3);
    assert.ok(await effort("低强度思考").isChecked());
    const draft=page.locator(".composer textarea");
    await draft.fill("解释这道题的思路");
    await draft.evaluate(el=>el.setSelectionRange(2,5));
    await effort("高强度思考").click();
    assert.ok(await effort("高强度思考").isChecked());
    assert.deepEqual(await draft.evaluate(el=>[document.activeElement===el,el.selectionStart,el.selectionEnd,el.value]),
      [true,2,5,"解释这道题的思路"]);
    await effort("高强度思考").press("ArrowLeft");
    assert.ok(await effort("低强度思考").isChecked());
    await effort("低强度思考").press("ArrowRight");
    assert.ok(await effort("高强度思考").isChecked());
    await until(read,d=>d.chat.threads.find(t=>t.id==="controls")?.deepseekEffort==="high","思考强度未保存");
    await page.getByText(/少发 .*KB/).waitFor();
    await source().check();
    assert.equal(await page.getByText(/少发 .*KB/).count(),0);
    await thinking().click();
    assert.equal(await thinking().getAttribute("aria-checked"),"false");
    assert.equal(await group().count(),0);
    await page.getByText(/答完恢复高强度思考/).waitFor();
    await snap(page,"临时关闭思考，显示本次结束后的恢复档位");
    await thinking().click();
    assert.ok(await effort("高强度思考").isChecked());
    await effort("最高强度思考").click();
    await until(read,d=>d.chat.threads.find(t=>t.id==="controls")?.deepseekEffort==="max","最高档未保存");
    await thinking().click();
    await page.getByText(/答完恢复最高强度思考/).waitFor();
    await open();
    await button(page,"知识问答").click();
    assert.ok(await effort("最高强度思考").isChecked());
    assert.equal(await source().isChecked(),false);
    await snap(page,"继续追问时可选择是否带上演示源码");
    await button(page,"新对话").first().click();
    await page.locator(".servicePick").filter({hasText:"fixture"}).waitFor();
    assert.equal(await group().count(),0);
    assert.equal(await thinking().count(),0);
    assert.equal(await page.getByLabel("Codex 推理强度").count(),0);
    assert.equal(mock.requests.length,sends);
  });
  if(await page.evaluate(()=>window.isTauri===true))await step("Codex 按本机模型列出推理档位，切换模型和重启后与 DeepSeek 隔离",async()=>{
    const sends=mock.requests.length;
    const model=()=>page.getByLabel("Codex 模型",{exact:true});
    const effort=()=>page.getByLabel("Codex 推理强度",{exact:true});
    await page.locator('.thread-link[title="推理模型示例"]').click();
    await model().selectOption("example-math");
    assert.equal(await model().locator("option").count(),3);
    assert.equal(await effort().inputValue(),"medium");
    await effort().selectOption("xhigh");
    await model().selectOption("example-quick");
    assert.equal(await effort().inputValue(),"low");
    assert.equal(await effort().locator("option").count(),1);
    await model().selectOption("example-math");
    await effort().selectOption("xhigh");
    assert.equal(await page.getByRole("switch",{name:"深度思考"}).count(),0);
    await until(read,d=>d.chat.threads.find(t=>t.id==="reasoning")?.chatCodex?.effort==="xhigh","模型推理档位未保存");
    await open();
    await button(page,"知识问答").click();
    await effort().waitFor();
    assert.equal(await model().inputValue(),"example-math");
    assert.equal(await effort().inputValue(),"xhigh");
    await snap(page,"Codex 独立选择模型和推理强度，使用隔离的模拟清单");
    await model().selectOption("");
    assert.equal(await effort().count(),0);
    await page.locator('.thread-link[title="演示与追问选项"]').click();
    assert.ok(await page.getByRole("radio",{name:"最高强度思考"}).isChecked());
    await button(page,"新对话").first().click();
    await page.locator(".servicePick").filter({hasText:"fixture"}).waitFor();
    assert.equal(mock.requests.length,sends);
  });
  await step("内置问答 · 原题图、公式和演示一起保存，重开后离线播放与重置",async()=>{
    await button(page,"知识问答").click();
    const picture=await page.evaluate(()=>{
      const canvas=document.createElement("canvas");
      canvas.width=450;canvas.height=75;
      const ctx=canvas.getContext("2d");
      ctx.font="22px sans-serif";
      ctx.textAlign="center";
      [1,2,3,1,4].forEach((value,i)=>{
        ctx.fillStyle=i===3?"#226c58":"#e4f1e9";
        ctx.fillRect(i*90,0,86,75);
        ctx.fillStyle=i===3?"white":"#243f37";
        ctx.fillText(String(value),i*90+43,45);
      });
      return canvas.toDataURL();
    });
    await page.locator('.composer input[type="file"]').setInputFiles({
      name:"pages.png",mimeType:"image/png",buffer:Buffer.from(picture.split(",")[1],"base64")
    });
    await page.locator(".remove-shot img").waitFor();
    await page.getByLabel("本次回答形式").selectOption("demo");
    await page.locator('textarea[placeholder^="输入问题"]').fill(question);
    await button(page,"发送").click();
    await page.locator(".si-play").first().waitFor();
    assert.match(mock.requests.at(-1),/直接操作的离线演示/);
    assert.equal(await page.getByLabel("本次回答形式").inputValue(),"auto");
    await page.locator(".chat-timing").first().waitFor();
    await button(page,"下一步").click();
    await page.getByText(/LRU 更新为 2、3、1/).first().waitFor();
    await snap(page,"模拟的内置回答 · 第 2 步命中 1");
    await button(page,"存为笔记").click();
    await button(page,"保存笔记").click();
    const saved=await until(read,d=>d.notes.some(n=>n.kind==="知识笔记"),"未生成知识笔记");
    const original=saved.notes.find(n=>n.kind==="知识笔记");
    assert.ok(mock.attachment===picture,"模拟服务收到的原题图发生变化");
    assert.ok(original.document.pages.some(p=>p.picture===picture),"原题图没有逐字节保存");
    assert.ok(JSON.stringify(original).includes("FIFO 淘汰 1，LRU 淘汰 2。"));
    assert.ok(JSON.stringify(original).includes("408 页面置换对照"));
    assert.ok(JSON.stringify(original).includes("$1/5$"));
    const sends=mock.requests.length;
    await open();
    await page.context().setOffline(true);
    await button(page,"知识笔记").click();
    await page.locator(".kn-row").first().click();
    try{await page.locator(".si-play").first().waitFor()}
    catch(e){if(faults.length)throw Error(faults.join(" · "));throw e}
    assert.ok((await read()).notes.find(n=>n.id===original.id).document.pages.some(p=>p.picture===picture));
    const image=page.locator(".ks-originals img").first();
    await image.waitFor();
    assert.ok(await image.evaluate(img=>img.complete&&img.naturalWidth===450&&img.naturalHeight===75));
    await page.locator(".katex").first().waitFor();
    assert.equal(await page.getByLabel("演示进度").first().inputValue(),"2");
    await button(page,"播放").first().click();
    await page.getByText("FIFO 淘汰 1，LRU 淘汰 2。",{exact:true}).first().waitFor();
    await snap(page,"重开的笔记 · 第 3 步对照淘汰页");
    await button(page,"重置演示").first().click();
    assert.equal(await page.getByLabel("演示进度").first().inputValue(),"1");
    await button(page,"回到保存处").first().click();
    assert.equal(await page.getByLabel("演示进度").first().inputValue(),"2");
    await button(page,"记住当前进度").waitFor({state:"hidden"});
    assert.equal(mock.requests.length,sends);
    assert.deepEqual(faults,[]);
    await saveExample(original);
  });
  const notes=d=>d.notes.filter(n=>n.kind==="知识笔记");
  const before=notes(await read())[0], sends=mock.requests.length;
  const next="如果多一个页框会怎样？";
  await step("重开找回已存题图，追问失败保留草稿，重试不重发旧图",async()=>{
    await page.context().setOffline(false);
    await button(page,"知识问答").click();
    const img=page.locator(".chat-picture img");
    await img.waitFor();
    assert.ok(await img.getAttribute("src")===before.document.pages[0].picture);
    await button(page,"放大题图").click();
    await button(page,"收起题图").click();
    const prompt=page.locator(".composer textarea");
    await prompt.fill(next);
    await page.getByLabel("本次回答形式").selectOption("text");
    mock.mode="reject";
    await button(page,"发送").click();
    await page.locator(".chat-space .error").waitFor();
    assert.equal(await page.getByLabel("本次回答形式").inputValue(),"text");
    assert.equal(await prompt.inputValue(),next);
    assert.equal(await page.locator(".chat-turn").count(),2);
    assert.ok(JSON.stringify(notes(await read())[0])===JSON.stringify(before));
    mock.mode="ok";
    await button(page,"发送").click();
    await page.locator("#msg-3 .message-actions").waitFor();
    assert.equal(mock.requests.length,sends+2);
    assert.equal(mock.attachments,1);
    assert.ok(mock.requests.at(-1).includes("408 页面置换对照"));
    assert.match(mock.requests.at(-1),/本次只用文字/);
    assert.doesNotMatch(mock.requests.at(-1),/~~~zhishi-app/);
    assert.equal(await page.getByLabel("本次回答形式").inputValue(),"auto");
    assert.ok(!mock.requests.at(-1).includes("data:image"));
  });
  await step("整段另存预览与取消不写入，原笔记只追加新问答，重复收录不重加",async()=>{
    const collect=()=>button(page,"整理整段对话").click();
    await collect();
    const modal=page.getByRole("dialog",{name:"追加追问"});
    await button(modal,"整段另存").click();
    await page.locator(".ks-originals img").waitFor();
    await page.locator(".ks-rounds button").nth(1).click();
    await page.locator(".zl-answer .katex").first().waitFor();
    await page.keyboard.press("Escape");
    await collect();
    await button(modal,"取消").click();
    assert.deepEqual(notes(await read()).map(n=>n.document.pages.length),[1]);
    await button(page,"存为笔记").last().click();
    await button(page,/完整收录原文/).click();
    await modal.waitFor();
    await snap(page,"重开对话后可把本次追问接到已存笔记");
    await button(modal,"追加 1 轮").click();
    const d=await until(read,d=>notes(d).some(n=>n.document.pages.length===2),"追问未追加");
    assert.equal(notes(d).length,1);
    const saved=notes(d)[0];
    assert.equal(saved.id,before.id);
    assert.ok(JSON.stringify(saved.document.pages[0])===JSON.stringify(before.document.pages[0]));
    assert.equal(saved.document.pages[1].answer,followupAnswer);
    assert.equal(saved.document.pages[1].question,next);
    await button(page,"知识问答").click();
    await collect();
    await button(page.getByRole("dialog",{name:"同源笔记"}),"取消").click();
    assert.equal(mock.requests.length,sends+2);
    await open();
    await page.context().setOffline(true);
    await button(page,"知识笔记").click();
    await page.locator(".kn-row").first().click();
    await page.locator(".ks-latest").click();
    await page.locator(".zl-answer .katex").first().waitFor();
    assert.equal(await page.getByLabel("笔记页",{exact:true}).inputValue(),"1");
    await page.getByLabel("笔记页",{exact:true}).selectOption("0");
    await page.locator(".ks-image img").waitFor();
    await page.locator(".si-play").first().waitFor();
    await page.context().setOffline(false);
  });
  await step("只发送勾选的追问片段，点击引用回到对应页和原段落",async()=>{
    await button(page,"知识问答").click();
    await button(page,"查我的笔记").click();
    const dialog=page.getByRole("dialog",{name:"查我的笔记"});
    await dialog.getByLabel("向笔记提问").fill("4 个页框时第 5 步有没有淘汰？");
    await button(dialog,"仅依据笔记").click();
    await button(dialog,"全不选").click();
    await dialog.locator(".zb-results article").filter({hasText:"第 5 步有空位"}).getByRole("checkbox").check();
    await button(dialog,"发送 1 段").click();
    await page.locator(".zb-ref").first().click();
    const marked=page.locator('.zb-original [data-evidence="true"]');
    await marked.first().waitFor();
    assert.match(await marked.first().innerText(),/无需淘汰/);
    assert.match(await page.locator(".zb-place").innerText(),/问答 2/);
    const prompt=mock.requests.at(-1);
    assert.ok(prompt.includes("第 5 步有空位")&&!prompt.includes("禁止发送的虚构手记")&&!prompt.includes("再次命中 1"));
    assert.equal(mock.requests.length,sends+3);
    assert.equal(mock.attachments,1);
    assert.deepEqual(faults,[]);
    await snap(page,"从引用定位到第二轮追问");
  });
  const pages={zhishi:1,kind:"page-replacement",title:"两条队列的分歧",frames:3,
    references:[1,2,3,1,4,2,5,1,4,5],algorithms:["FIFO","LRU"]};
  const demo=spec=>"FIFO 看装入顺序，LRU 看最近访问。\n\n~~~zhishi-ui\n"+JSON.stringify(spec)+"\n~~~";
  const lab=()=>page.locator(".pr-lab").first();
  const lane=policy=>lab().locator('[data-policy="'+policy+'"]');
  const visits=()=>lab().locator(".pr-visits button");
  const send=async q=>{
    await page.locator(".composer textarea").fill(q);
    await button(page,"发送").click();
  };
  const chatCount=mock.requests.length;
  await step("内置演算 · 第 4 步只变顺序，第 5 步换出不同页，改成四页框后原步重算",async()=>{
    await open();
    await button(page,"知识问答").click();
    await button(page,"新对话").first().click();
    mock.answer=demo(pages);
    await send("FIFO 和 LRU 的区别是什么？3 个页框，依次访问 1、2、3、1、4、2、5、1、4、5。");
    await visits().nth(3).click();
    assert.match(mock.requests.at(-1),/page-replacement/);
    assert.doesNotMatch(mock.requests.at(-1),/zhishi-app/);
    for(const policy of pages.algorithms){
      assert.deepEqual(await lane(policy).locator(".pr-slots span").allTextContents(),["1","2","3"]);
      assert.deepEqual(await lane(policy).locator(".pr-order span").allTextContents(),policy==="FIFO"?["1","2","3"]:["2","3","1"]);
    }
    await button(lab(),"下一步").click();
    assert.match(await lane("FIFO").innerText(),/缺页 · 换出 1/);
    assert.match(await lane("LRU").innerText(),/缺页 · 换出 2/);
    await lab().scrollIntoViewIfNeeded();
    await snap(page,"三页框 · FIFO 换出 1，LRU 换出 2");
    await button(lab(),"改条件").click();
    await lab().getByLabel("页框数",{exact:true}).fill("4");
    await button(lab(),"本机重算").click();
    assert.equal(await lab().locator(".pr-visits [aria-current]").getAttribute("aria-label"),"第 5 步，访问 4");
    for(const policy of pages.algorithms)assert.match(await lane(policy).innerText(),/装入空位/);
    await button(lab(),"追问这一步").click();
    await page.locator(".pr-attachment summary").click();
    assert.match(await page.locator(".pr-attachment").innerText(),/4 个页框 · 第 5 步/);
    assert.equal(mock.requests.length,chatCount+1);
    await snap(page,"四页框 · 追问前核对试算，未自动发送");
    await button(page,"存为笔记").click();
    await button(page,"保存笔记").click();
    const state=await until(read,d=>notes(d).some(n=>n.text.includes("保存时的演算")),"试算没有随笔记保存");
    const saved=notes(state).find(n=>n.text.includes("保存时的演算"));
    assert.ok(saved.text.includes('"step":5')&&saved.text.includes('"frames":4')&&saved.text.includes('"frames":3'));
    assert.ok(!state.chat.threads.find(t=>t.id===state.chat.selected).messages[1].text.includes('"view"'));
    await saveExample(saved);
  });
  await step("断网重开 · 四页框保留第 5 步，恢复原题、暂停、回退、缩短访问串",async()=>{
    await open();
    await page.context().setOffline(true);
    await button(page,"知识笔记").click();
    await page.locator(".kn-row").filter({hasText:/两条队列|FIFO 和 LRU 的区别|FIFO 看装入/}).first().click();
    await button(lab(),"恢复原题").waitFor();
    await button(lab(),"播放").waitFor();
    assert.match(await lane("FIFO").innerText(),/装入空位/);
    await lab().scrollIntoViewIfNeeded();
    await snap(page,"离线笔记 · 重新打开停在四页框的第 5 步");
    await button(lab(),"恢复原题").click();
    assert.match(await lane("LRU").innerText(),/缺页 · 换出 2/);
    await button(lab(),"播放").click();
    await lane("LRU").getByText("缺页 · 换出 3",{exact:true}).waitFor();
    await button(lab(),"暂停").click();
    await button(lab(),"上一步").click();
    assert.match(await lane("LRU").innerText(),/缺页 · 换出 2/);
    await button(lab(),"改条件").click();
    await lab().getByLabel("访问串",{exact:true}).fill("0 0 1");
    await button(lab(),"本机重算").click();
    assert.equal(await visits().nth(2).getAttribute("aria-current"),"step");
    assert.ok(await button(lab(),"下一步").isDisabled());
    await button(lab(),"重置").click();
    assert.equal(await lab().locator(".pr-visits [aria-current]").count(),0);
    assert.equal(mock.requests.length,chatCount+1);
    await page.context().setOffline(false);
  });
  await step("只贴题图 · 补页框数，保留连续的 0，追问仅附所选步骤，不重发图片",async()=>{
    await button(page,"知识问答").click();
    await button(page,"新对话").first().click();
    mock.answer=demo({...pages,frames:null,references:[0,0,1,2]});
    const picture=await page.evaluate(()=>{
      const c=document.createElement("canvas"),ctx=c.getContext("2d");
      ctx.font="18px sans-serif";ctx.fillText("FIFO / LRU  2 frames  0 0 1 2",8,40);
      return c.toDataURL();
    });
    const shots=mock.attachments;
    await page.locator('.composer input[type="file"]').setInputFiles({
      name:"frames.png",mimeType:"image/png",buffer:Buffer.from(picture.split(",")[1],"base64")
    });
    await page.locator(".remove-shot img").waitFor();
    await send("");
    const frames=lab().getByLabel("页框数",{exact:true});
    assert.equal(await frames.inputValue(),"");
    assert.equal(await lab().getByLabel("访问串",{exact:true}).inputValue(),"0 0 1 2");
    assert.equal(mock.attachments,shots+1);
    assert.doesNotMatch(mock.requests.at(-1),/0 0 1 2/);
    await frames.fill("2");
    await button(lab(),"本机重算").click();
    await visits().nth(1).click();
    await button(page,"放大查看").first().click();
    await button(lab(),"追问这一步").click();
    await page.locator(".si-expanded").waitFor({state:"detached"});
    await page.locator('button[title="调整发送范围"]').click();
    await button(page,/仅本次问题.*不附带/).click();
    await page.locator(".pr-attachment summary").filter({hasText:"本次不附试算"}).waitFor();
    await page.locator('button[title="调整发送范围"]').click();
    await button(page,/带上当前会话.*过长时/).click();
    await page.locator(".pr-attachment summary").filter({hasText:"2 个页框 · 第 2 步"}).waitFor();
    assert.equal(mock.requests.length,chatCount+2);
    mock.answer="连续访问相同页面，第二次命中。";
    await send("为什么这一步命中？");
    await page.locator("#msg-3 .message-actions").waitFor();
    const prompt=mock.requests.at(-1);
    assert.match(prompt,/2 个页框，初始为空.*0、0、1、2。第 2 步访问 0/);
    assert.doesNotMatch(prompt,/data:image|禁止发送的虚构手记|<script>/);
    assert.equal(mock.requests.length,chatCount+3);
    assert.equal(mock.attachments,shots+1);
    assert.deepEqual(faults,[]);
    mock.answer=undefined;
  });
  await step("本机示例 · 当前第 4 步，放大后步进、展开全程结果并保存变式",async()=>{
    const sends=mock.requests.length;
    await button(page,"新对话").first().click();
    await button(page,"智能 UI 示例").click();
    const demo=page.getByRole("dialog",{name:"智能 UI 示例"});
    await button(demo,"页面置换").click();
    await demo.locator(".pr-lab").waitFor();
    assert.equal(await visits().nth(3).getAttribute("aria-current"),"step");
    await button(demo,"放大查看").click();
    await button(lab(),"下一步").click();
    await button(page,"退出放大").click();
    assert.match(await lane("LRU").innerText(),/缺页 · 换出 2/);
    await snap(page,"免配置示例 · 第 5 步对照");
    await lab().locator(".pr-record summary").click();
    assert.match(await lab().locator(".pr-record").innerText(),/8\/10 = 80%/);
    await button(lab(),"改条件").click();
    await lab().getByLabel("页框数",{exact:true}).fill("4");
    await button(lab(),"本机重算").click();
    await button(demo,"存为笔记").click();
    await button(page,"保存笔记").click();
    await until(read,d=>notes(d).some(n=>n.text.includes("各换出哪一页")&&n.text.includes('"step":5')&&n.text.includes("5/10 = 50%")),"示例试算未保存");
    assert.equal(mock.requests.length,sends);
    assert.deepEqual(faults,[]);
  });
  await step("生活数学 · 比披萨面积、重新猜、改变条件、重开笔记继续实验",async()=>{
    const sends=mock.requests.length;
    await checkPizza({open:async()=>{await open();return page},read,snap});
    assert.equal(mock.requests.length,sends);
    assert.deepEqual(faults,[]);
  });
  await step("英语练习 · 改句、中文答疑与关闭后按原语言回答，听写不会自行提问",async()=>{
    const count=mock.requests.length;
    await button(page,"知识问答").click();
    await button(page,"新对话").first().click();
    const practice=page.getByRole("switch",{name:"英语练习",exact:true});
    const field=page.locator(".composer textarea");
    const mic=button(page.locator(".composer"),"语音输入");
    const native=await page.evaluate(()=>window.isTauri===true);
    await mic.waitFor();
    assert.ok(await practice.isChecked());
    if(native){
      await checkDictation(page,snap);
      assert.equal(mock.requests.length,count);
      assert.equal(mock.clips,0);
      await button(page,"设置").click();
      await button(page,"AI 服务中心").click();
      await button(page,"我的服务").click();
      await account(page,"转写 API");
      const section=page.locator(".sc-editor");
      await section.getByLabel("完整接口地址").fill(mock.endpoint+"/clip");
      await section.getByLabel("模型名称").fill("fixture-clip");
      await button(section,"保存接口").click();
      await button(page,"设为默认").click();
      await button(page,"功能分配").click();
      const asr=page.getByLabel("默认语音识别",{exact:true});
      const clipId=await asr.inputValue();
      assert.match(clipId,/^svc-/);
      const continuous=page.getByLabel("实时陪伴听写",{exact:true});
      await continuous.selectOption(clipId);
      assert.equal(await continuous.inputValue(),clipId);
      await continuous.selectOption("local");
      await asr.selectOption("local");
      await button(page,"我的服务").click();
      await button(page,"添加服务").waitFor();
      assert.equal(await button(page,"本机 · fixture-clip").count(),0);
      await button(page.locator(".sc-center nav"),"本地模型").click();
      await button(page,"本机 · fixture-clip").waitFor();
      await button(page,"功能分配").click();
      assert.equal(await asr.inputValue(),"local");
      await asr.selectOption(clipId);
      await snap(page,"语音输入 · 保留本机和转写 API 两条路径");
      await button(page,"知识问答").click();
      await page.evaluate(async()=>{
        // A generated test signal only checks transport. Never open a real microphone.
        const context=new AudioContext();
        await context.resume();
        const tone=context.createOscillator();
        const audio=context.createMediaStreamDestination();
        tone.connect(audio);
        tone.start();
        Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:async()=>{
          const stream=audio.stream.clone();
          window.testTrack=stream.getAudioTracks()[0];
          return stream;
        }});
        window.endTestSignal=()=>{tone.stop();audio.stream.getTracks().forEach(t=>t.stop());context.close()};
        window.Audio=class extends Audio {constructor(url){super(url);this.muted=true;}};
      });
      await field.fill("Why does xxx?");
      await field.evaluate(el=>el.setSelectionRange(9,12));
      await mic.click();
      const recording=page.locator(".composer .voice-bar");
      await button(recording,"说完了").waitFor();
      await button(recording,"取消").click();
      assert.equal(await page.evaluate(()=>window.testTrack.readyState),"ended");
      assert.equal(await field.inputValue(),"Why does xxx?");
      assert.equal(mock.clips,0);
      await field.evaluate(el=>el.setSelectionRange(9,12));
      await mic.click();
      await page.waitForFunction(()=>document.querySelector(".voice-bar meter")?.value>0);
      await delay(300);
      await button(recording,"说完了").click();
      await button(recording,"发送录音转写").waitFor();
      assert.equal(mock.clips,0);
      assert.equal(await page.evaluate(()=>window.testTrack.readyState),"ended");
      await snap(page,"模拟音频 · 只可向确认的转写地址发送");
      await button(recording,"发送录音转写").click();
      await recording.waitFor({state:"detached"});
      assert.equal(mock.clips,1);
      assert.equal(await field.inputValue(),"Why does the moon looks diffrent?");
      assert.equal(await page.evaluate(()=>window.testTrack.readyState),"ended");
      await page.evaluate(()=>window.endTestSignal());
      assert.equal(mock.requests.length,count);
    }else {
      await mic.click();
      await page.getByText(/在知时 Windows 版使用语音输入/).waitFor();
      await button(page,"知道了").click();
      await field.fill("Why does the moon looks diffrent?");
    }
    mock.answer=["**中文直译** 为什么月亮看起来不一样？","**我理解的本意** 你想了解月相变化。","**更自然的英文** Why does the moon look different?","**拼写与表达** 把 diffrent 改成 different，does 后用 look。","月球绕地球运动时，我们看到的受光部分会变化。"].join("\n\n");
    await button(page,"发送").click();
    const card=page.locator(".en-card");
    await card.waitFor();
    await button(card,"慢读 0.75×").waitFor();
    assert.equal(await card.locator("[lang=en-US]").innerText(),"Why does the moon looks diffrent?");
    assert.equal(await card.locator("[lang=en]").innerText(),"Why does the moon look different?");
    assert.match(mock.requests.at(-1),/本轮开启英语练习/);
    assert.doesNotMatch(mock.requests.at(-1),/fixture-clip|禁止发送的虚构手记/);
    assert.equal(mock.requests.length,count+1);
    await snap(page,"英语练习 · 模拟改写、用词与中文解释");
    await practice.click();
    assert.ok(!await practice.isChecked());
    await button(page,"新对话").first().click();
    mock.answer="The Moon orbits Earth.";
    await send("What does the Moon orbit?");
    await page.getByText(mock.answer,{exact:true}).waitFor();
    assert.match(mock.requests.at(-1),/用用户提问的语言/);
    assert.doesNotMatch(mock.requests.at(-1),/本轮开启英语练习/);
    assert.equal(mock.requests.length,count+2);
    assert.equal(await card.count(),0);
    if(native) {
      await button(page,"设置").click();
      await button(page,"AI 服务中心").click();
      await button(page.locator(".sc-center nav"),"本地模型").click();
      await account(page,"本机 · fixture-clip",true);
      await button(page,"移除服务").click();
      await button(page.getByRole("alertdialog"),"移除").click();
      await page.getByText(/已移除服务，原有分配/).waitFor();
      await button(page,"功能分配").click();
      const selector=page.getByLabel("默认语音识别",{exact:true});
      await selector.locator("option:checked").filter({hasText:"服务不可用"}).waitFor({state:"attached"});
      await selector.selectOption("local");
    }
    mock.answer=undefined;
    assert.deepEqual(faults,[]);
  });
  await step("未连接 MOSS 时保留文字练习，点词不调用系统声音或问答账户",async()=>{
    const count=mock.requests.length;
    await button(page,"设置").click();
    if(await page.evaluate(()=>window.isTauri===true)){
      await button(page,"AI 服务中心").click();
      await button(page,"我的服务").click();
      await account(page,"语音合成 API（TTS）");
      await page.getByText("使用 MOSS 专用音色库",{exact:true}).click();
      const moss=page.getByRole("group",{name:"MOSS 英语朗读"});
      await moss.getByText("未连接",{exact:true}).waitFor();
      assert.equal(await moss.getByLabel("MOSS API Key").getAttribute("type"),"password");
      assert.ok(await button(moss,"验证并连接").isDisabled());
      assert.equal(await moss.getByRole("switch").count(),0);
    }
    await button(page,"学习与英语").click();
    const section=page.locator(".speech-settings");
    await section.locator(".en-example summary").click();
    await section.locator('button[title="听单词 moon"]').click();
    await section.locator(".en-card [role=alert]").filter({hasText:"语音合成"}).waitFor();
    await button(section,"慢读 0.75×").click();
    await section.locator(".en-card [role=alert]").filter({hasText:"语音合成"}).waitFor();
    assert.equal(mock.requests.length,count);
    assert.deepEqual(faults,[]);
  });
  await step("智谱文字模式拦截截图，手动切换看图后保留问题、截图和各自的开关",async()=>{
    const sends=mock.requests.length;
    await button(page,"知识问答").click();
    await page.locator('.thread-link[title="智谱 · 截图提问示例"]').click();
    const toggle=page.getByRole("switch",{name:"深度思考"});
    assert.ok(await toggle.isChecked());
    await toggle.click();
    const draft=page.locator(".composer textarea");
    const question="请根据图里的访问顺序，解释第 5 步两种算法分别换出了哪一页。";
    await draft.fill(question);
    const png=await page.evaluate(()=>{
      const canvas=document.createElement("canvas");
      canvas.width=360;canvas.height=80;
      const c=canvas.getContext("2d");
      c.fillStyle="#e4f1e9";c.fillRect(0,0,360,80);
      c.fillStyle="#133f37";c.font="bold 32px sans-serif";
      c.fillText("1 → 2 → 3 → 1 → 4",24,50);
      return canvas.toDataURL();
    });
    await page.locator('.composer input[type="file"]').setInputFiles({
      name:"glm-pages.png",mimeType:"image/png",buffer:Buffer.from(png.split(",")[1],"base64")
    });
    const picture=page.locator(".remove-shot img");
    const original=await picture.getAttribute("src");
    assert.ok(original);
    assert.ok(await button(page,"发送").isDisabled());
    await draft.press("Enter");
    await snap(page,"智谱文字模型 · 截图未发送，可手动切换看图");
    await button(page,"切换到 GLM-4.6V-Flash").click();
    const vision=page.getByRole("switch",{name:"自动思考"});
    assert.ok(await vision.isChecked());
    assert.equal(await draft.inputValue(),question);
    assert.equal(await picture.getAttribute("src"),original);
    assert.ok(await button(page,"发送").isEnabled());
    await draft.fill("");
    assert.ok(await button(page,"发送").isEnabled());
    await snap(page,"智谱看图 · 仅附题图也可提问，未实际发出");
    await vision.click();
    await until(read,d=>d.chat.threads.some(t=>t.id==="glm"&&t.provider==="glm-vision"&&
      t.glmThinking===false&&t.glmVisionThinking===false&&t.messages.length===2),"看图模型的对话偏好未保存");
    if(await page.evaluate(()=>window.isTauri===true)){
      await button(page,"配置问答服务").click();
      const config=page.getByRole("dialog",{name:"配置问答服务"});
      await button(config,"添加服务").click();
      assert.deepEqual(await config.locator(".sc-account b").allTextContents(),["自定义 API","转写 API","语音合成 API（TTS）"]);
      assert.doesNotMatch(await config.locator(".sc-center").innerText(),/独立账户|智谱|OpenRouter|GLM-/);
      await snap(page,"添加服务 · 只需选择问答、转写或合成");
      await button(config,"自定义 API").click();
      await config.getByLabel("模型名称").fill("open-model/example:free");
      const secret=config.getByLabel("API 密钥");
      assert.equal(await secret.getAttribute("type"),"password");
      await secret.fill("local-only-fixture");
      await config.getByLabel("完整接口地址").fill("https://example.org/chat");
      assert.equal(await secret.inputValue(),"");
      await button(config,"完成").click();
    }
    assert.equal(mock.requests.length,sends);
    assert.deepEqual(faults,[]);
  });
  await step("免费 GLM-5.3 只显示三档，选择不影响智谱、Kimi 或桌宠",async()=>{
    const sends=mock.requests.length;
    await page.locator('.thread-link[title="免费 GLM · 文字示例"]').click();
    const level=page.getByLabel("GLM-5.3 思考强度");
    assert.equal(await level.inputValue(),"max");
    assert.deepEqual(await level.locator("option").evaluateAll(items=>items.map(i=>i.value)),["low","high","max"]);
    await level.selectOption("low");
    await until(read,d=>d.chat.threads.find(t=>t.id==="router")?.openrouterEffort==="low","免费模型强度未保存");
    await snap(page,"免费 GLM-5.3 · 调为低强度");
    await page.locator('.thread-link[title="智谱 · 截图提问示例"]').click();
    assert.ok(!await page.getByRole("switch",{name:"自动思考"}).isChecked());
    await page.locator(".remove-shot img").waitFor();
    await page.locator(".remove-shot").click();
    assert.equal(mock.requests.length,sends);
    assert.deepEqual(faults,[]);
  });
  await step("Kimi 知识问答有独立五档，切换配置不带出密钥",async()=>{
    const sends=mock.requests.length;
    await button(page,"知识问答").click();
    await page.locator('.thread-link[title="Kimi 思考档位示例"]').click();
    const level=page.getByLabel("Kimi 思考强度");
    assert.equal(await level.inputValue(),"low");
    assert.deepEqual(await level.locator("option").evaluateAll(items=>items.map(i=>i.value)),
      ["low","medium","high","xhigh","max"]);
    assert.equal(await page.getByRole("switch",{name:"深度思考"}).count(),0);
    await level.selectOption("xhigh");
    await until(read,d=>d.chat.threads.find(t=>t.id==="kimi")?.kimiEffort==="xhigh","Kimi 档位未保存");
    await snap(page,"Kimi · 独立调整当前对话的思考强度");
    if(await page.evaluate(()=>window.isTauri===true)){
      await button(page,"配置问答服务").click();
      const config=page.getByRole("dialog",{name:"配置问答服务"});
      await account(config,"自定义 API");
      const secret=config.getByLabel("API 密钥");
      await secret.fill("discard-on-close");
      await button(config,"关闭配置").click();
      await secret.waitFor({state:"detached"});
      await button(page,"配置问答服务").click();
      await account(config,"自定义 API");
      assert.equal(await secret.inputValue(),"");
      await button(config,"功能分配").click();
      assert.equal(await config.locator('#pet-service option[value^="pet-"]').count(),0);
      await button(config,"完成").click();
    }
    assert.equal(mock.requests.length,sends);
    assert.deepEqual(faults,[]);
  });
  await step("服务中心共用模型、保留旧选择且不改写已有对话",async()=>{
    const sends=mock.requests.length;
    await button(page,"设置").click();
    await button(page,"AI 服务中心").click();
    await button(page,"功能分配").click();
    const center=page.locator(".sc-center");
    const field=name=>center.getByRole("combobox",{name,exact:true});
    assert.equal(await field("默认 AI 模型").inputValue(),"");
    assert.equal(await field("知识问答").inputValue(),"api");
    assert.equal(await field("笔记整理").inputValue(),"follow");
    await field("默认 AI 模型").selectOption("api");
    await button(center,"一键跟随默认").click();
    await button(page.getByRole("alertdialog"),"确认跟随").click();
    for(const name of ["知识问答","桌宠对话","笔记整理","AI 制卡","学习成果检测"])
      assert.equal(await field(name).inputValue(),"default");
    const frames=center.locator("#pet-service input[type=checkbox]");
    assert.ok(!await frames.isChecked());
    await field("AI 制卡").selectOption("api");
    await field("默认 AI 模型").selectOption("");
    assert.equal(await field("AI 制卡").inputValue(),"api");
    assert.equal(await field("学习成果检测").inputValue(),"default");
    await field("默认 AI 模型").selectOption("api");
    await until(read,d=>d.aiRoutes?.ai==="api"&&d.aiRoutes?.assessment==="default"&&
      d.aiRoutes?.cards==="api"&&d.aiRoutes?.pet==="default"&&d.newChatMode==="default","模型分配没有保存");
    await snap(page,"AI 服务中心 · 功能分配和三个默认项");
    await field("英语朗读").scrollIntoViewIfNeeded();
    await snap(page,"语音分配 · 语音输入与英语朗读分开设置");
    await button(center,"我的服务").click();
    await button(center,"添加服务").waitFor();
    assert.equal(await button(center,"自定义 API").count(),0);
    if(await page.evaluate(()=>window.isTauri===true)){
      await button(center,"添加服务").click();
      await button(center,"自定义 API").click();
      const api=center.locator(".sc-editor");
      await api.getByLabel("完整接口地址").fill("https://chat.example.org/v1/chat/completions");
      await api.getByLabel("模型名称").fill("demo-cloud");
      await api.getByLabel("API 密钥").fill("fixture-is-not-a-real-credential");
      await button(api,"保存接口").click();
      await button(center,"demo-cloud").waitFor();
      await center.getByText("未测试",{exact:true}).waitFor();
      assert.equal(await center.locator(".sc-editor").count(),0);
    }
    await snap(page,"我的服务 · 云端配置与本机接口分开");
    await button(center,"本地模型").click();
    await button(center,"自定义 API").waitFor();
    assert.equal(await button(center,"demo-cloud").count(),0);
    await button(center,"添加本机接口").click();
    assert.deepEqual(await center.locator(".sc-account b").allTextContents(),["本机问答","本机转写","本机语音合成"]);
    const pack=center.getByRole("group",{name:"千问本机朗读"});
    await button(pack,"一键下载安装").waitFor();
    assert.match(await pack.innerText(),/原权重加速版/);
    await snap(page,"本地模型 · 问答、转写和合成都可配置");
    await button(page,"知识问答").click();
    await page.locator(".servicePick").filter({hasText:"Kimi"}).waitFor();
    await button(page,"新对话").first().click();
    await page.locator(".servicePick").filter({hasText:"fixture"}).waitFor();
    assert.equal(mock.requests.length,sends);
    assert.deepEqual(faults,[]);
  });
  if(await page.evaluate(()=>window.isTauri===true))await step("本机模型 · 自选问答与桌宠复用，朗读试听、单词和重启后路由",async()=>{
    await button(page,"设置").click();
    await button(page,"AI 服务中心").click();
    const center=page.locator(".sc-center");
    const field=name=>center.getByRole("combobox",{name,exact:true});
    await button(center.locator("nav"),"本地模型").click();
    await button(center,"添加本机接口").click();
    await button(center,"本机语音合成").click();
    const editor=center.locator(".sc-editor");
    await editor.getByLabel("模型名称").fill("test-speech");
    await editor.getByLabel("音色 ID").fill("test-voice");
    await editor.getByLabel("完整接口地址").fill("https://example.org/audio/speech");
    await button(editor,"保存接口").click();
    await editor.getByRole("alert").filter({hasText:"本机接口"}).waitFor();
    await editor.getByLabel("完整接口地址").fill(mock.endpoint+"/tts");
    await button(editor,"保存接口").click();
    await button(center,"设为默认").click();
    assert.deepEqual(mock.readings,[]);
    const speechRow=center.locator(".svc-line").filter({hasText:"test-speech"});
    await button(speechRow,"试听").click();
    await button(page.getByRole("alertdialog"),"发送并试听").click();
    await until(async()=>mock.readings,m=>m.length===1,"语音合成请求未抵达");
    await delay(350);
    await speechRow.getByText("试听通过").waitFor();
    for(const model of ["local-math:small","local-math:large"]){
      await button(center,"添加本机接口").click();
      await button(center,"本机问答").click();
      await editor.getByLabel("完整接口地址").fill(mock.endpoint+"/named");
      await editor.getByLabel("模型名称").fill(model);
      await button(editor,"保存接口").click();
      await button(center,"本机 · "+model).waitFor();
    }
    assert.deepEqual(mock.probes,[]);
    for(const [model,state] of [["local-math:small","测试通过"],["local-math:large","未通过"]]){
      const row=center.locator(".svc-line").filter({hasText:model});
      await button(row,"测试连接").click();
      await button(page.getByRole("alertdialog"),"发送测试").click();
      await row.getByText(state,{exact:true}).waitFor();
    }
    assert.deepEqual(mock.probes,["local-math:small","local-math:large"]);
    await snap(page,"本地服务 · 测试状态、手动启动与内置模型");
    await button(center,"我的服务").click();
    await button(center,"demo-cloud").waitFor();
    assert.equal(await button(center,"本机 · local-math:small").count(),0);
    await button(center,"功能分配").click();
    const selector=field("默认 AI 模型");
    const id=await selector.locator("option").filter({hasText:"local-math:small"}).getAttribute("value");
    await selector.selectOption(id);
    await field("桌宠对话").selectOption(id);
    assert.equal(await field("桌宠对话").inputValue(),id);
    assert.equal(await field("桌宠对话").locator("option").filter({hasText:"local-math:large"}).count(),1);
    assert.equal(await field("英语朗读").locator("option").filter({hasText:"local-math"}).count(),0);
    assert.equal(await field("桌宠对话").locator("option").filter({hasText:"test-speech"}).count(),0);
    assert.ok(!await center.locator("#pet-service input[type=checkbox]").isChecked());
    await until(read,d=>d.aiRoutes?.ai===id&&d.aiRoutes?.pet===id,"本机模型分配未保存");
    assert.ok(!JSON.stringify(await read()).includes("/fixture/named"));
    await open(true);
    await button(page,"设置").click();
    await button(page,"AI 服务中心").click();
    await button(page,"功能分配").click();
    const after=page.locator(".sc-center");
    await after.locator("#pet-service option:checked").filter({hasText:"local-math:small"}).waitFor({state:"attached"});
    await after.getByLabel("默认语音合成",{exact:true}).locator("option:checked").filter({hasText:"test-speech"}).waitFor({state:"attached"});
    await snap(page,"功能分配 · 同一份本机问答服务用于桌宠和新对话");
    await button(page,"学习与英语").click();
    const example=page.locator(".en-example");
    await example.locator("summary").click();
    await example.locator('button[title="听单词 moon"]').click();
    await until(async()=>mock.readings,m=>m.includes("moon"),"重启后点词没有使用已选语音服务");
    await button(page,"知识问答").click();
    await button(page,"新对话").first().click();
    await page.locator(".servicePick").filter({hasText:"local-math:small"}).waitFor();
    await page.locator(".composer textarea").fill("虚构练习 · 本机模型联调");
    await button(page,"发送").click();
    await page.getByText("本机模拟回答成功。",{exact:true}).first().waitFor();
    assert.deepEqual(mock.named,["local-math:small"]);
    assert.deepEqual(faults,[]);
  });
}
