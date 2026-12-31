// node --experimental-strip-types test/integration/tag-view.mjs [path-to-exe]
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {collectPages} from "../../src/studyPages.ts";
import {encodeNote} from "../../src/noteFormat.ts";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";

const out=resolve("测试输出","标签视图");
const button=(root,name)=>root.getByRole("button",{name,exact:true});
const label=(root,name)=>root.getByLabel(name,{exact:true});

export function examples(){
  const data=fixture("http://127.0.0.1:1/fixture");
  let serial=0;
  function pair(question,answer,tags,source="ai"){
    const at=Date.now()+ ++serial,originId="practice-"+serial;
    return [{role:"user",text:question,at,originId},
      {role:"assistant",text:answer,at,originId,knowledge:{tags,source,points:[]}}];
  }
  const thread=(id,title,folder,...rounds)=>({id,title,folder,provider:"api",updated:Date.now(),messages:rounds.flat()});
  const os=thread("os","缺页时该换走谁？","systems",
    pair("缺页和命中有什么区别？","未驻留的页需要调入。",["操作系统","缺页"]),
    pair("访问已有的页面，FIFO 要移动它吗？","FIFO 命中时不改变入队次序，LRU 更新最近访问顺序。",
      ["先进先出","页面置换","FIFO","总和 LRU 搞混"],"manual"));
  const queue=thread("queue","队列的入队和出队","structure",
    pair("排队时，谁应该先出队？","先到队头的元素先离开。",["先进先出","队列","数据结构"]),
    pair("队列空了怎么办？","先判空，再出队。",[],"manual"));
  const link=thread("link","用队列维护工作清单","structure",
    pair("如何按提交顺序处理打印任务？","新的任务放到队尾，打印机每次取队头。",["先进先出","队列","任务调度"]));
  data.chat={selected:queue.id,threads:[os,queue,link],
    folders:[{id:"structure",name:"数据结构"},{id:"systems",name:"操作系统"}]};
  const single=collectPages(os,"2026-05-01",3,true);
  single.id="single";single.document.section="408 / 操作系统";
  const whole=collectPages(thread("network","两道网络题","",
    pair("谁负责寻址？","IP 负责逻辑寻址。复习记号 #易混题",["IP","网络"]),
    pair("交换机里帧的等待顺序是什么？","输出端口可以使用先进先出队列。",["先进先出","网络","交换机"])),
    "2026-05-02");
  whole.id="network";whole.document.section="408 / 计算机网络";
  data.notes=[single,whole,{id:"private",day:"2026-05-03",kind:"手记",text:"不应显示的虚构手记"}];
  return data;
}

export async function checkTagView(exe){
  const data=examples();
  await mkdir(out,{recursive:true});
  await desktop(exe,data,async(start,read)=>{
    let page=await start();
    page.setDefaultTimeout(8000);
    await page.setViewportSize({width:1320,height:850});
    await page.locator(".growth-strip").waitFor();
    await page.context().setOffline(true);
    await button(page,"知识问答").click();
    await button(page,"查看标签 先进先出").first().click();
    const box=page.getByRole("dialog",{name:"标签视图"});
    const side=box.locator(".tg-sidebar"),results=box.locator(".tg-results");
    const count=async n=>{await box.locator(".tg-summary strong").filter({hasText:new RegExp("^"+n+" 条材料$")}).waitFor()};
    const shot=async name=>box.screenshot({path:join(out,name+".png"),animations:"disabled"});
    const location=label(box,"目录范围"),text=label(box,"搜索材料正文");
    await count(4);
    await location.selectOption("chat:structure");await count(2);
    await text.fill("打印机");await count(1);
    assert.equal(await results.locator(".tg-excerpt mark").innerText(),"打印机");
    await text.fill("");await count(2);
    await location.selectOption("note:408");
    await results.locator(".tg-target small").filter({hasText:"408/计算机网络"}).waitFor();
    await count(2);
    await button(box,"清空筛选").click();await count(6);
    await side.getByRole("button",{name:/^未标记/}).click();await count(1);
    assert.ok(!(await results.innerText()).includes("虚构手记"));
    await label(side,"搜索标签").fill("先进");
    await button(side,"置顶先进先出").click();
    await button(side,"先进先出").click();await count(4);
    await label(side,"搜索标签").fill("");
    await button(side,"总和 LRU 搞混").click();await count(1);
    assert.equal(await results.locator(".tg-target").count(),2);
    await button(box,"问答").click();
    assert.equal(await results.locator(".tg-target").count(),1);
    await button(box,"笔记").click();await count(1);
    await button(box,"全部").click();
    await label(box,"标签组合方式").selectOption("any");await count(4);
    await label(box,"标签组合方式").selectOption("all");await count(1);
    await shot("组合筛选");
    await button(side,"总和 LRU 搞混").click();
    await shot("标签列表");
    await button(box,"关联图谱").click();
    assert.ok(await box.locator(".tg-network>svg").evaluate(el=>
      el.getBoundingClientRect().width>300&&el.getBoundingClientRect().height>270),"图谱连线应铺满画布");
    await button(box,"以队列为中心").click();await count(2);
    await button(box,"返回上一步").click();await count(4);
    await shot("图谱概览");
    const pair=button(box,"先进先出 与 页面置换 共有 1 条材料");
    if(!await pair.count())await button(box,"换一组").click();
    await pair.click();await count(1);
    await shot("关联图谱");
    await text.fill("LRU 更新");
    await results.locator(".tg-excerpt mark").first().waitFor();
    await results.locator(".tg-target").first().click();
    await page.locator("#msg-3").filter({hasText:"FIFO 命中时不改变"}).waitFor();
    assert.equal(await label(page,"在当前对话中搜索").inputValue(),"LRU 更新");
    await page.waitForFunction(()=>[...CSS.highlights.get("chat-current")??[]].some(h=>
      h.startContainer.parentElement.closest(".chat-turn")?.id==="msg-3"));
    await button(page,"标签视图").click();await count(1);
    await button(box,"标签列表").click();
    await button(box,"清空筛选").click();
    await button(side,"交换机").click();await count(1);
    await location.selectOption("note:408");
    await text.fill("输出端口");
    await results.locator(".tg-excerpt mark").filter({hasText:"输出端口"}).waitFor();
    await shot("正文和目录");
    await results.locator(".tg-target").click();
    await label(page,"笔记页").waitFor();
    assert.equal(await label(page,"笔记页").inputValue(),"1");
    await page.locator(".ks-paper").filter({hasText:"输出端口可以使用先进先出队列"}).first().waitFor();
    await page.screenshot({path:join(out,"定位问答页.png"),animations:"disabled"});
    const meta=page.locator(".kf-meta").first();
    if(!await meta.evaluate(el=>el.open))await meta.locator("summary").click();
    await button(meta,"查看标签 交换机").click();await count(1);
    assert.equal(await text.inputValue(),"");
    assert.equal(await location.inputValue(),"");
    await text.fill("#易混题");
    await results.locator(".tg-excerpt mark").filter({hasText:"#易混题"}).waitFor();
    await results.locator(".tg-target").click();
    await page.locator(".ks-paper").filter({hasText:"IP 负责逻辑寻址"}).first().waitFor();
    assert.equal(await label(page,"笔记页").inputValue(),"0");
    await button(page,"标签视图").click();
    await text.fill("");
    await results.locator(".tg-target").click();
    await page.locator(".ks-paper").filter({hasText:"输出端口可以使用先进先出队列"}).first().waitFor();
    await button(page,"标签视图").click();
    await button(box,"清空筛选").click();
    await button(side,"先进先出").click();
    await button(box,"关联图谱").click();
    await page.setViewportSize({width:900,height:690});
    assert.ok(await box.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await button(box,"关闭标签视图").click();
    assert.equal(await label(page,"笔记页").inputValue(),"1");
    assert.deepEqual(read().notes,data.notes,"点击和浏览标签不得修改笔记");
    await page.setViewportSize({width:1320,height:850});
    if(!await meta.evaluate(el=>el.open))await meta.locator("summary").click();
    await label(meta,"本页标签").fill("先进先出，网络，交换机，考前一周");
    await button(meta,"查看标签 考前一周").click();
    await count(1);
    await button(box,"关闭标签视图").click();
    await button(meta,"移除标签 考前一周").click();
    await button(meta,"查看标签 交换机").click();
    await count(1);
    assert.equal(await button(side,"考前一周").count(),0);
    await button(box,"关闭标签视图").click();
    for(let i=0;i<45&&!read().noteShelf?.pinnedTags?.length;i++)await delay(90);
    page=await start();
    await page.locator(".growth-strip").waitFor();
    await button(page,"知识笔记").click();
    await button(page,"标签视图").click();
    await button(page,"取消置顶先进先出").waitFor();
    const saved=read().notes.find(n=>n.id==="network");
    assert.deepEqual(saved.document.pages,data.notes[1].document.pages);
    assert.deepEqual(saved.document.tags,data.notes[1].document.tags);
    // An actual edit normalizes whitespace around section separators.
    assert.equal(saved.document.section,"408/计算机网络");
    assert.deepEqual(read().chat.folders,data.chat.folders);
    await writeFile(join(out,"示例 · 网络中的队列.zsn"),encodeNote(data.notes[1]));
  },{offlineCatalog:{models:[]}});
  return "标签直达、目录与正文交叉筛选、未标记、同源去重、图谱换中心与连线、定位原答关键词和第 2 页、重启保留置顶。";
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(await checkTagView(resolve(process.argv[2]||"知时.exe")));
}
