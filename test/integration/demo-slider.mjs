// Run independently against an installed build with
// node --experimental-strip-types test/integration/demo-slider.mjs [path-to-exe]
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {encodeNote,decodeNote} from "../../src/noteFormat.ts";
import {bubbleExample} from "../../src/programSample.ts";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";

const out=resolve("测试输出","演示进度");
const title="冒泡排序 · 从第 10 步继续";
const button=(root,name)=>root.getByRole("button",{name,exact:true});
const controlsTitle="虚构练习 · 变更演示步数";
const controlsAnswer=`切换练习，观察总步数缩短时当前位置如何变化。

~~~zhishi-app
<html><head><title>变更演示步数</title></head><body>
<input id="position" type="range" min="0" max="21" value="19">
<select id="order"><option value="same">正序</option><option value="same">倒序</option></select>
<label><input type="radio" name="rate" id="slow" checked>慢速</label>
<label><input type="radio" name="rate" id="fast">快速</label>
<button id="shorter">改为 6 步</button><button id="reset">恢复正序和慢速</button>
<p id="summary"></p>
<script>
const get=id=>document.getElementById(id),seek=get("position"),order=get("order");
function draw(){
  get("summary").textContent=seek.valueAsNumber+" / "+seek.max+" 步 · "+
    (order.selectedIndex===1?"倒序":"正序")+" · "+(get("fast").checked?"快速":"慢速");
}
get("shorter").onclick=()=>{seek.max=6;draw()};
get("reset").onclick=()=>{order.value="same";get("slow").checked=true;draw()};
seek.oninput=order.onchange=get("slow").onchange=get("fast").onchange=draw;
draw();
</script></body></html>
~~~`;

async function checkControls(start,read){
  async function open(chat){
    const page=await start();
    page.setDefaultTimeout(10000);
    await page.locator(".growth-strip").waitFor();
    await page.context().setOffline(true);
    await button(page,chat?"知识问答":"知识笔记").click();
    if(chat)await page.locator('.thread-link[title="'+controlsTitle+'"]').click();
    else await page.locator(".kn-row").filter({hasText:controlsTitle}).first().click();
    const card=page.locator(".program-card").last();
    await card.scrollIntoViewIfNeeded();
    return {page,card,frame:card.frameLocator("iframe")};
  }
  const chat=await open(true);
  await chat.frame.getByText("19 / 21 步 · 正序 · 慢速",{exact:true}).waitFor();
  // One task, with no worker reply or automation delay before opening the note.
  await button(chat.page,"存为笔记").evaluate(save=>{
    const doc=document.querySelector(".program-card iframe").contentDocument;
    const slider=doc.getElementById("position"),order=doc.getElementById("order");
    slider.value="17";
    slider.dispatchEvent(new Event("input",{bubbles:true}));
    order.selectedIndex=1;
    order.dispatchEvent(new Event("change",{bubbles:true}));
    doc.getElementById("fast").click();
    doc.getElementById("shorter").click();
    save.click();
  });
  await button(chat.page,"保存笔记").click();
  const saved=()=>read().notes.find(n=>n.document?.pages[0]?.question===controlsTitle);
  for(let i=0;i<80&&!saved();i++)await delay(90);
  const ticks=saved()?.document.demoProgress?.[0]?.value.ticks;
  assert.equal(ticks?.length,1,"立即收藏应完整记录本批操作");
  assert.equal(ticks[0].at(-1)[1],"click");
  const {card,frame}=await open(false);
  await frame.getByText("6 / 6 步 · 倒序 · 快速",{exact:true}).waitFor();
  assert.equal(await frame.locator("#position").inputValue(),"6");
  assert.equal(await frame.locator("#order").evaluate(el=>el.selectedIndex),1);
  assert.equal(await frame.locator("#slow").isChecked(),false);
  assert.equal(await frame.locator("#fast").isChecked(),true);
  await card.screenshot({path:join(out,"动态控件-立即保存重开.png"),animations:"disabled"});
  await frame.locator("#reset").click();
  await frame.getByText("6 / 6 步 · 正序 · 慢速",{exact:true}).waitFor();
  assert.equal(await frame.locator("#order").evaluate(el=>el.selectedIndex),0);
  assert.equal(await frame.locator("#fast").isChecked(),false);
}

// Use native mouse input in the disposable WebView only. Coordinates in a
// transformed iframe are in CSS pixels before the card's scale is applied.
async function moveSlider(session,iframe,part,drag){
  const seek=iframe.contentFrame().locator("#seek");
  await seek.scrollIntoViewIfNeeded();
  const {x,y,width,current}=await iframe.evaluate(async el=>{
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const bounds=el.getBoundingClientRect(),scale=bounds.width/el.clientWidth;
    const slider=el.contentDocument.querySelector("#seek"),r=slider.getBoundingClientRect();
    return {x:bounds.x+r.left*scale,y:bounds.y+(r.y+r.height/2)*scale,
      width:r.width*scale,current:slider.valueAsNumber/Number(slider.max)};
  });
  const send=async(type,fraction,buttons)=>{
    await session.send("Input.dispatchMouseEvent",{type,y,x:x+Math.min(width-2,Math.max(2,width*fraction)),
      button:buttons||type==="mouseReleased"?"left":"none",buttons,clickCount:type==="mouseMoved"?0:1});
  };
  const from=drag?current:part;
  await send("mouseMoved",from,0);
  await send("mousePressed",from,1);
  // Give WebView2 a frame per pointer sample. Back-to-back CDP moves can
  // be coalesced before the range receives its final drag position.
  if(drag)for(let i=1;i<=5;i++){
    await send("mouseMoved",from+(part-from)*i/5,1);
    await delay(17);
  }
  await send("mouseReleased",part,0);
}

export async function checkSlider(exe){
  // The static max in the teaching example otherwise masks a missing
  // property bridge. The original script calculates max from its steps.
  const answer=bubbleExample.replace(' max="21"','');
  assert.ok(!answer.includes('max="21"')&&answer.includes(".max=String(steps.length-1)"));
  const thread={id:"bubble",title,provider:"api",updated:Date.now(),messages:[
    {role:"user",text:"演示冒泡排序。观察两个相同的 7，谁会先到终点？"},
    {role:"assistant",text:answer}
  ]};
  const data=fixture("http://127.0.0.1:1/fixture");
  data.notes=[];
  const controls={id:"controls",title:controlsTitle,provider:"api",updated:thread.updated-1000,messages:[
    {role:"user",text:controlsTitle},{role:"assistant",text:controlsAnswer}
  ]};
  data.chat={selected:thread.id,folders:[],threads:[thread,controls]};
  await mkdir(out,{recursive:true});
  await desktop(exe,data,async(start,read)=>{
    for(const section of ["知识问答","知识笔记"]){
      const chat=section==="知识问答";
      const page=await start();
      page.setDefaultTimeout(9000);
      await page.setViewportSize({width:1220,height:960});
      await page.locator(".growth-strip").waitFor();
      await page.context().setOffline(true);
      await button(page,section).click();
      if(!chat)await page.locator(".kn-row").filter({hasText:title}).first().click();
      const card=page.locator(".program-card").last(),iframe=card.locator("iframe");
      const frame=iframe.contentFrame(),seek=frame.locator("#seek");
      const session=await page.context().newCDPSession(page);
      async function at(n){
        const pos=frame.locator("#progress");
        await pos.filter({hasText:new RegExp("^"+n+" / 21 次比较$")}).waitFor();
        assert.equal(await seek.getAttribute("max"),"21");
        assert.equal(await seek.inputValue(),String(n));
        assert.equal(await frame.locator("#count").textContent(),String(n));
        assert.equal(await frame.locator("#next").isDisabled(),n===21);
        assert.equal(await frame.locator("#prev").isDisabled(),n===0);
        assert.equal(await frame.locator("#phase").textContent()==="排序完成",n===21);
      }
      const move=(part,drag=false)=>moveSlider(session,iframe,part,drag);
      const shot=name=>card.screenshot({path:join(out,section+"-"+name+".png"),animations:"disabled"});
      // The saved position may also occur in the middle of the replay. Wait
      // for the last worker reply before comparing the controls to the text.
      const restored=()=>card.locator(".program-progress").filter({hasText:/^已恢复/}).waitFor();
      await card.scrollIntoViewIfNeeded();
      if(!chat)await restored();
      await at(chat?0:10);
      // Exercise the exact reported scale without changing the exported answer.
      await iframe.evaluate(el=>{
        const style=el.contentDocument.createElement("style");
        style.id="test-height";
        style.textContent="body{min-height:calc(127.4 * var(--zs-vh))}";
        el.contentDocument.head.appendChild(style);
      });
      await button(card,"78% · 原大").waitFor();
      if(!chat)await shot("离线重开");
      for(const mode of ["78%","原大","放大操作"]){
        console.log("进度条",section,mode);
        if(mode==="原大")await button(card,"78% · 原大").click();
        if(mode==="放大操作"){
          await iframe.evaluate(el=>el.contentDocument.getElementById("test-height").remove());
          await button(page,"放大查看").click();
          await page.locator(".si-expanded").waitFor();
        }
        if(mode!=="78%")await page.waitForFunction(()=>document.querySelector(".program-card iframe")?.getBoundingClientRect().width===
          document.querySelector(".program-card iframe")?.clientWidth);
        await move(0);await at(0);
        await move(.23,true);await at(5);
        if(mode==="78%")await shot("拖到约23%");
        await move(.5,true);
        await frame.locator("#progress").filter({hasText:/^1[01] \/ 21 次比较$/}).waitFor().catch(async err=>{
          console.error("中点拖动后",section,mode,await seek.inputValue(),await frame.locator("#progress").textContent());
          throw err;
        });
        await at(Number(await seek.inputValue()));
        await move(1,true);await at(21);
        if(mode==="78%")await shot("终点");
        await move(.33,true);await at(7);
        await move(1);await at(21);
        await frame.locator("#prev").click();await at(20);
        await frame.locator("#prev").click();await at(19);
        await button(frame,"播放").click();await at(21);
        await button(frame,"重播").click();await at(0);
        await button(frame,"暂停").click();await at(0);
        await move(10/21);await at(10);
      }
      await button(page,"退出放大").click();
      await session.detach();
      await at(10);
      if(chat){
        await shot("收藏前");
        await button(page,"存为笔记").click();
        await button(page,"保存笔记").click();
        for(let i=0;i<80&&!read().notes.length;i++)await delay(90);
        const saved=read();
        assert.equal(saved.notes.length,1);
        assert.equal(saved.chat.threads.find(t=>t.id===thread.id).messages[1].text,answer);
        const note=saved.notes[0],payload=encodeNote(note);
        const decoded=decodeNote(payload,note.day);
        assert.deepEqual(decoded.document.demoProgress,note.document.demoProgress);
        assert.ok(decoded.document.demoProgress?.[0]?.value.ticks.length);
        await writeFile(join(out,title+".zsn"),payload);
      }else{
        await frame.locator("#next").click();await at(11);
        await button(card,"回到保存时").click();
        await restored();
        await at(10);
      }
    }
    await checkControls(start,read);
  },{offlineCatalog:{models:[]}});
  return "问答和笔记各测 78%、原大、放大操作，验证拖动、重播和离线恢复，并核对缩短量程、同值选项和单选组的立即保存重开。";
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(await checkSlider(resolve(process.argv[2]||"知时.exe")));
}
