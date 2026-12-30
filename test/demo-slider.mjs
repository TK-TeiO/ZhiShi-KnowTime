// Run independently against an installed build with
// node --experimental-strip-types test/demo-slider.mjs [path-to-exe]
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {encodeNote,decodeNote} from "../src/noteFormat.ts";
import {bubbleExample} from "../src/programSample.ts";
import {desktop} from "./desktop.mjs";
import {fixture} from "./flow.mjs";

const out=resolve("测试输出","演示进度");
const title="冒泡排序 · 从第 10 步继续";
const button=(root,name)=>root.getByRole("button",{name,exact:true});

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
  if(drag)for(let i=1;i<=5;i++)await send("mouseMoved",from+(part-from)*i/5,1);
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
  data.chat={selected:thread.id,folders:[],threads:[thread]};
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
      await card.scrollIntoViewIfNeeded();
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
        await frame.locator("#progress").filter({hasText:/^1[01] \/ 21 次比较$/}).waitFor();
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
        assert.equal(saved.chat.threads[0].messages[1].text,answer);
        const note=saved.notes[0],payload=encodeNote(note);
        const decoded=decodeNote(payload,note.day);
        assert.deepEqual(decoded.document.demoProgress,note.document.demoProgress);
        assert.ok(decoded.document.demoProgress?.[0]?.value.ticks.length);
        await writeFile(join(out,title+".zsn"),payload);
      }else{
        await frame.locator("#next").click();await at(11);
        await button(card,"回到保存时").click();
        await at(10);
      }
    }
  },{offlineCatalog:{models:[]}});
  return "问答和笔记各测 78%、原大、放大操作，验证拖动、点按、重播和第 10 步离线恢复。";
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(await checkSlider(resolve(process.argv[2]||"知时.exe")));
}
