// node --experimental-strip-types test/desktop/long-retrieval.mjs [path-to-exe] [--scale=1.25]
// All examples and the WebView profile are disposable. No model is used.
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import {resolve,join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {packLayout} from "../../src/noteLayout.ts";
import {searchPreview,parseNoteQuery} from "../../src/noteSearch.ts";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";

const args=process.argv.slice(2);
const exe=resolve(args.find(arg=>!arg.startsWith("--"))||".tools/desktop-build/debug/zhishi.exe");
const scaleArg=args.find(arg=>arg.startsWith("--scale="));
const deviceScale=scaleArg===undefined?undefined:Number(scaleArg.slice(8));
const out=resolve("测试输出/长文检索与整理",deviceScale===undefined?"":"缩放-"+deviceScale);
const total=36,count=30,path="高数/整理完成",key="端点对照练习";
const formula="$$\n\\begin{aligned} S_n &= \\frac{1}{n}\\sum_{k=1}^n\\left(\\frac{k}{n}\\right)^2 \\\\ &=\\frac{(n+1)(2n+1)}{6n^2} \\end{aligned}\n$$";
const integral="$$\n\\lim_{n\\to\\infty}S_n=\\int_0^1 x^2\\,dx=\\frac13\n$$";
const merged="定积分",old=["分割求和","积分近似"];
function note(index){
  const num=String(index+1).padStart(2,"0"),focus=index===count-1;
  function lane(side){
    const cells=[{lane:side,id:"title-"+side,source:side?"## 用积分核对":"## 先算有限和"}];
    for(let k=1;k<=84;k++){
      const source=side
        ?"第 "+k+" 组，先画区间上的曲线，比较每个矩形的面积和曲线下的面积。取右端点会高估还是低估？把区间再分成两倍的小段，观察估计值如何变化，检查面积单位是否一致。"
        :"第 "+k+" 组，在单位区间上取 "+(k+index+1)+" 个等长的小段，分别记录最左和最右的采样值。列出矩形面积以后再求和，别把采样点的横坐标直接当成矩形的高度。";
      const id="cell-"+side+"-"+k;
      cells.push({lane:side,id,source});
      if(k===12||k===77){
        cells.push({lane:side,id:id+"-math",source:side?integral:formula});
        if(focus&&k===77)cells.push({lane:side,id:"spot-"+side,
          source:side?"**端点**对照练习　右栏核对极限，检查积分上下限。":"端点对照练习　左栏先化简有限和，分母不要漏乘一个因子。"});
      }
    }
    return cells;
  }
  const {text,layout}=packLayout([...lane(0),...lane(1)],[1,1]);
  const tags=[old[index%2],index<count?"待整理":"保留"];
  return {id:"long-"+num,kind:"知识笔记",day:"2026-12-30",text,
    document:{version:1,title:"面积近似 · 第 "+num+" 讲",section:index%2?"高数/上册":"高数/下册",tags,layout,
      pages:[
        {question:"右端点和如何化简？",answer:formula,tags:[old[0]]},
        {question:"如何用定积分验证？",answer:integral+"\n\n第 "+num+" 讲的面积核验记录。",tags:[old[1]]}
      ]}};
}
const data=fixture();
data.notes=Array.from({length:total},(_,i)=>note(i));
assert.ok(searchPreview(data.notes[count-1],parseNoteQuery(key)).startsWith(key));
assert.ok(searchPreview(data.notes[count-1],parseNoteQuery("aligned")).includes("aligned"));
const shortest=Math.min(...data.notes.map(n=>n.text.length));
assert.ok(shortest>10000);
if(process.argv.includes("--unit"))process.exit(0);
await mkdir(out,{recursive:true});
await desktop(exe,data,async(start,read)=>{
  let p;
  const button=(name,root=p)=>root.getByRole("button",{name,exact:true});
  const click=(name,root)=>button(name,root).click();
  const shot=name=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
  const field=()=>p.getByLabel("搜索笔记",{exact:true});
  async function search(value,n){
    await field().fill(value);
    await p.locator(".kn-summary small").getByText(n+" 篇",{exact:true}).or(
      p.locator(".kn-summary small").filter({hasText:new RegExp("^"+n+" 篇$")})
    ).first().waitFor();
  }
  async function open(width,height){
    p=await start();p.setDefaultTimeout(15000);
    if(deviceScale!==undefined){
      const actual=await p.evaluate(()=>window.devicePixelRatio);
      assert.equal(actual,deviceScale,"WebView2 未应用指定缩放");
      console.log("WebView2 devicePixelRatio",actual);
    }
    await p.setViewportSize({width,height});
    await p.locator(".growth-strip").waitFor();
    await p.context().setOffline(true);
    await click("知识笔记");await search("",total);
  }
  async function locate(side){
    await button((side+1)+" / 2 处").waitFor();
    await p.waitForFunction(({side,key})=>{
      const hit=document.querySelector("[data-located]");
      const range=[...CSS.highlights.get("zs-located")??[]][0];
      if(!hit||!range||range.toString()!==key||hit.closest("[data-prose-cell]")?.dataset.proseCell!=="spot-"+side)return false;
      const box=range.getBoundingClientRect();
      return hit.contains(document.elementFromPoint(box.left+2,box.top+box.height/2));
    },{side,key},{timeout:6000});
  }
  async function checkColumns(tag){
    await search("#"+tag+" "+key,1);await field().press("Enter");await locate(0);
    assert.ok((await p.locator(".kn-row .kn-abstract").first().innerText()).startsWith(key));
    const lanes=p.locator(".ks-paper .zl-grid .zl-read");
    assert.equal(await lanes.count(),2);
    for(const side of [0,1])assert.ok(await lanes.nth(side).locator(".katex").count()>=2);
    assert.equal(await lanes.locator(".katex-error").count(),0);
    await click("下一处命中");await locate(1);
    await shot(tag===merged?"04 重开后右栏定位":"01 公式后跨粗体定位");
    await click("上一处命中");await locate(0);
  }
  async function batch(merge){
    await search("",total);await click("批量整理");
    const d=p.getByRole("dialog",{name:"批量整理笔记"});
    const filter=d.getByLabel("筛选待整理笔记");
    await filter.fill("#待整理");
    await d.getByRole("checkbox",{name:"全选当前结果（"+count+"）"}).check();
    await filter.fill("#保留");
    await d.getByText("已选 "+count+" 篇（含筛选外）",{exact:true}).waitFor();
    assert.equal(await d.locator(".no-results input:checked").count(),0);
    if(merge){
      await click("合并标签",d);
      for(const tag of old)await click("#"+tag,d);
      await d.getByLabel("合并为标签").fill(merged);
    }else await d.getByLabel("目标分区").fill(path);
    const preview="预览变更 · "+count;
    await click(preview,d);
    assert.equal(await d.locator(".no-diff").count(),count);
    await shot(merge?"03 合并问答与整篇标签":"02 跨分区移动预览");
    await click("返回修改",d);
    assert.equal(read().notes.filter(n=>merge?n.document.tags.includes(merged):n.document.section===path).length,0);
    await click(preview,d);await click("确认"+(merge?"合并":"移动")+" "+count+" 篇",d);
    await d.waitFor({state:"hidden",timeout:30000});
    for(let i=0;i<80;i++){
      if(read().notes.filter(n=>merge?n.document.tags.includes(merged):n.document.section===path).length===count)return;
      await delay(150);
    }
    assert.fail("批量保存未完成");
  }
  function verify(){
    const notes=read().notes;
    assert.equal(notes.length,total);
    data.notes.forEach((before,i)=>{
      const saved=notes.find(n=>n.id===before.id);
      assert.ok(saved&&saved.text===before.text,before.id+" 正文不一致");
      assert.deepEqual(saved.document.layout,before.document.layout);
      const doc=before.document;
      assert.equal(saved.document.section,i<count?path:doc.section);
      assert.deepEqual(saved.document.tags,i<count?[merged,"待整理"]:doc.tags);
      assert.deepEqual(saved.document.pages,i<count?doc.pages.map(page=>({...page,tags:[merged]})):doc.pages);
    });
  }
  try{
    await open(1500,900);await checkColumns("待整理");
    await batch(false);await batch(true);verify();
    await open(1240,780);verify();
    await search("#"+merged,count);await search("#保留",total-count);
    await checkColumns(merged);
    await p.keyboard.press("Control+p");
    const quick=p.getByLabel("快速查找笔记");
    await quick.fill("第 30 讲的面积核验记录");await quick.press("Enter");
    const menu=p.getByLabel("笔记页",{exact:true});
    await p.locator(".ks-paper [data-located]").filter({hasText:"第 30 讲的面积核验记录"}).waitFor();
    assert.equal(await menu.inputValue(),"1");
    await shot("05 快捷键定位第二问");
    await menu.selectOption("0");assert.equal(await menu.inputValue(),"0");
    await menu.selectOption("-1");await p.locator(".ks-paper .zl-grid").waitFor();
    console.log(total+" 篇双栏长文（最短 "+shortest+" 字符），"+count+" 篇移动及合并标签，重开核对正文、分栏、整篇与问答标签、公式旁命中滚动、Ctrl+P 和笔记页切换通过");
  }catch(error){
    if(p&&!p.isClosed()){
      console.error((await p.locator("body").innerText()).slice(0,550));
      await shot("检查中");
    }
    throw error;
  }
},{deviceScale});
