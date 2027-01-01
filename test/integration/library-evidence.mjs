// node --experimental-strip-types test/integration/library-evidence.mjs [path-to-exe]
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
import {blank} from "../../src/model.ts";
import {passages,retrieve,lookup} from "../../src/knowledgeBase.ts";
import {prepareLibraryQuestion,sentPreview} from "../../src/libraryEvidence.ts";
import {encodeNote,decodeNote} from "../../src/noteFormat.ts";

const out=resolve("测试输出","选材与出处");
const button=(root,name)=>root.getByRole("button",{name,exact:true});
const question="为什么区间的平均变化率可以用里面某一点的导数表示？";
const condition="应用条件是闭区间连续、开区间可导。端点处不要求有导数。";
const answer="## 笔记依据\n\n这道题满足闭区间连续、开区间可导的条件【1】。由拉格朗日中值定理，存在一点的切线与连接两个端点的割线平行【2】。\n\n对于 $f(x)=x^2$，区间 $[1,3]$ 上的平均变化率是 $4$，解 $2x=4$ 得 $x=2$【2】。";
const term="割线斜率";
const longText=[
  "从一张位置和时间的图像说起。横轴记时间，纵轴记位置。先在图上点出起点和终点，用一条直线连接它们，观察它向上还是向下倾斜。只凭这两个点，可以算出全程平均速度，却不能推断每一分钟的速度都一样。比如匀速行驶和先慢后快，可能有同样的起点与终点。",
  "先看一个具体例子。设小车在时刻 x 的位置为 x 的平方，时间从 1 走到 3。起点的位置是 1，终点的位置是 9，位置改变了 8，经过的时间是 2，平均速度就是 4。把区间两端的时刻分开记录，避免拿末位置直接除以末时刻，这是读题时容易忽略的一步。",
  "现在把中间的曲线也画出来。曲线上某一点的切线描述的是那一瞬间的变化趋势。想象把一支直尺沿曲线移动，只要保持它和连接端点的直线平行，什么时候它恰好贴住曲线？先猜一个大致范围，再用导数验证，可以发现算式里每个量都有图形上的含义。",
  "拉格朗日中值定理把这幅图变成了等式。割线斜率等于函数值之差除以自变量之差，定理保证区间内部至少有一点的导数等于这个数。上面的例子中，连接两端的直线斜率为 4，而曲线在 x 处的导数是 2x。令 2x 等于 4，解出 x 等于 2，在开区间内。把这个点代回原式，左右两边相等。",
  "如果函数变成一条直线，所有内部点都会满足等式。因此题目问存在性时，不能直接得出唯一性。反过来，某个条件不满足时，也只能说不能直接使用这个定理，不能擅自断言等式一定不成立。要回到函数本身继续判断。",
  "作为反例，在负一到一上考察绝对值函数。两个端点的函数值相同，平均变化率是零。零点左边的导数为负一，右边的导数为一，零点处没有导数。这说明尖角可能使结论失效。检查分段函数时，要特别看分界点是否位于开区间内部；如果分界点恰好在端点上，条件又有区别。",
  "做完以后，给自己留一个练习。尝试把小车的终点改到时刻五，保持起点不动，分别用图像和代数求出相应时刻。然后把函数改成常数，比较满足条件的点的数量。最后说明你在哪一步使用了连续性，又在哪一步用到了可导性。"
].join("");
const example=(id,title,section,tags,text,pages)=>({
  id,day:"2026-12-30",kind:"知识笔记",text,
  document:{title,section,version:1,tags,pages},
});
const mixedQuery="第 4 秒 s=2t 路程";
function motionExample(){
  const pages=Array.from({length:45},(_,i)=>({
    question:"例 "+(i+1)+"，匀速运动",answer:"已知 s=2t，求速度。",
  }));
  pages.push({question:"从原点出发，第 4 秒末经过哪里？",answer:[
    "时间以秒为单位。","## s = 2t","匀速运动，初速度为每秒两米。",
    "| 时刻 | 路程 |\n| --- | --- |\n| 四秒末 | 八米 |","补充练习：改变初速度。",
  ].join("\n\n")});
  return example("motion","虚构练习 · 从相似题找回路程表","物理/运动",["匀速"],
    "使用「查我的笔记」，同时检索时刻和公式，核对最后一问的原题和表格。",pages);
}
export function studyExamples(){
  const calculus=example("mvt","高数 · 平均变化率与瞬时速度","高数/微分中值定理",["中值定理","导数"],
    "## 一张图理解平均速度\n\n先画两个端点，再找一条与它们的连线平行的切线。\n\n在「查我的笔记」检索「割线斜率」，从第一问补选条件，并核对表格。",
    [{question:"小车的位置满足 f(x) = x²。考察从 1 到 3 的过程，什么时候瞬时速度等于平均速度？",
      tags:["中值定理"],answer:["## 先检查条件",condition,longText,"| 时刻 | 位置 | 瞬时速度 |\n| --- | --- | --- |\n| 1 | 1 | 2 |\n| 2 | 4 | 4 |\n| 3 | 9 | 6 |","课后自查：改变终点后重新计算。"].join("\n\n")},
    {question:"区间是开区间时要注意什么？",answer:"另页补充：先确认端点是否定义。",tags:["端点"]}]);
  const os=example("frames","408 · 第五步是否需要换出页面","408/操作系统",["页面置换","FIFO","LRU"],
    "## 看清题目的数字\n\n第 4 步是访问顺序，4 个页框是容量。两个 4 意义不同。",
    [{question:"3 个页框按顺序访问 1、2、3、1、4，FIFO 和 LRU 如何置换？",tags:["三框推演"],
      answer:"第 4 步命中页面 1，FIFO 不改顺序，LRU 把它移到队尾。\n\n第 5 步缺页。FIFO 换出 1，LRU 换出 2。"},
    {question:"如果给一个空位，最后一步还要换出页面吗？",tags:["四框推演"],
      answer:"题设仍然按 1、2、3、1、4 访问，初始为空。\n\n４ 个页框时，第 5 步仍然缺页，但有一个空位，装入 4 即可，不必换出任何页面。\n\n| 步骤 | 访问页 | 是否命中 |\n| --- | --- | --- |\n| 4 | 1 | 是 |\n| 5 | 4 | 否 |"},
    {question:"如果实际容量为 14 个页框呢？",tags:["对照题"],answer:"14 个页框也足够放下四个不同页面。"}]);
  return [calculus,os];
}

const scope={tag:"中值定理"};
const changedTitle="示例 · 检查来源变化";
export function reviewExample(){
  const [note]=studyExamples();
  const same=passages(note).filter(p=>p.ref.page===0);
  const parts=[
    same.find(p=>p.text===condition),
    retrieve([note],term,scope).find(p=>p.ref.page===0&&p.text.includes(term)),
    same.find(p=>p.text.includes("| 时刻")),
  ];
  assert.ok(parts.every(Boolean));
  const {evidence}=prepareLibraryQuestion([note],question,parts,true,scope);
  assert.ok(evidence?.excerpts?.[1]?.start>0);
  const sample=(id,title,text,proof)=>({
    id,title,updated:Date.now(),provider:"none",
    messages:[{role:"user",text:question,viaNotes:true},
      {role:"assistant",text,evidence:proof,serviceLabel:"模拟回答 · 虚构示例"}],
  });
  return [
    sample("lesson","示例 · 高数的三段依据",answer,evidence),
    sample("changed",changedTitle,"点开第一处可以核对已经修改的条件【1】。第二处模拟被删除的笔记【2】。",{
      strict:true,refs:[{...parts[0].ref,version:"old"},{...parts[1].ref,noteId:"removed"}],
    }),
  ];
}
export function practiceLibrary(){
  const data=blank();
  data.items[0].name="虚构练习 · 选材与出处";
  data.notes=studyExamples();
  data.chat={selected:"lesson",folders:[],threads:reviewExample()};
  return {...data,provider:"none",endpoint:"",model:"",newChatMode:"fixed",autoPet:false};
}
function capture(region,name){
  return region.screenshot({path:join(out,name+".png"),animations:"disabled"});
}
async function checkPreview(source,expected){
  const second=source.locator('.zb-switch button[data-source="2"]');
  await second.click();
  assert.equal(await second.getAttribute("aria-pressed"),"true");
  assert.match(await source.locator(".zb-place").innerText(),/来源 2 · 已引用/);
  await source.locator(".zb-sent-preview > summary").click();
  assert.equal(await source.locator(".zb-sent-preview > p").textContent(),expected);
  assert.ok((await source.locator('.zb-original [data-evidence="true"]').first().innerText()).includes(term));
}

async function offlinePractice(exe){
  const data=practiceLibrary();
  const motion=motionExample();
  data.notes.push(motion);
  await desktop(exe,data,async start=>{
    const page=await start();
    page.setDefaultTimeout(10000);
    await page.setViewportSize({width:1120,height:780});
    await page.locator(".growth-strip").waitFor();
    await page.context().setOffline(true);
    await button(page,"知识问答").click();
    await page.locator(".zb-other-toggle").click();
    await capture(page,"07-独立体验");
    await button(page,"查我的笔记").click();
    const d=page.getByRole("dialog",{name:"查我的笔记"});
    await d.getByText("未选择问答模型，可在本机查阅。").waitFor();
    const range=d.getByLabel("检索范围");
    const search=d.getByLabel("检索关键词");
    await search.fill(mixedQuery);
    const ranked=d.locator('.zb-results[data-view="matches"] article');
    for(let i=0;i<3;i++){
      assert.match(await ranked.nth(i).locator("small").first().innerText(),/问答 46/);
      assert.match(await ranked.nth(i).locator(".zb-reason").innerText(),/同页命中 2\/2/);
    }
    await capture(d,"08-同页条件");
    await button(d,"全不选").click();
    const table=ranked.filter({hasText:"八米"});
    await table.getByRole("checkbox").check();
    await button(table,"查看原文").click();
    const source=page.getByRole("dialog",{name:"笔记原文"});
    await source.locator('[data-evidence="true"]').filter({hasText:"八米"}).first().waitFor();
    await capture(source,"09-表格原文");
    await button(source,"返回选材").click();
    await button(d,"只看已选").click();
    const selected=d.locator('.zb-results[data-view="selected"] article');
    assert.equal(await selected.count(),1);
    assert.match(await selected.locator("p").innerText(),/八米/);
    await button(d,"返回匹配").click();
    await search.fill("");
    await button(d,"关闭查找").click();
    await button(page,"查我的笔记").click();
    await range.selectOption(JSON.stringify({note:"frames"}));
    await button(d,"全不选").click();
    const all=d.locator('.zb-results[data-view="matches"] article');
    for(let i=0;i<8;i++)await all.nth(i).getByRole("checkbox").check();
    assert.ok(await all.nth(8).getByRole("checkbox").isDisabled());
    const list=d.locator(".zb-results");
    const top=await list.evaluate(e=>e.scrollTop);
    assert.ok(top>0);
    await button(d,"只看已选").click();
    await button(d,"返回匹配").click();
    assert.ok(Math.abs(await list.evaluate(e=>e.scrollTop)-top)<2);
    await button(all.first(),"排除此页").click();
    const retained=await list.locator("input:checked").count();
    assert.ok(retained>0&&retained<8);
    await button(all.first(),"排除整篇").click();
    assert.equal(await list.locator("input:checked").count(),0);
    await all.first().getByRole("checkbox").check();
    await range.selectOption(JSON.stringify(scope));
    assert.equal(await list.locator("input:checked").count(),0);
    await d.getByLabel("检索关键词").fill(term);
    await d.getByLabel("向笔记提问").fill(question);
    await all.first().getByRole("checkbox").check();
    assert.ok(await button(d,"发送 1 段").isDisabled());
    await button(all.first(),"查看原文").click();
    await page.locator('.zb-original [data-evidence="true"]').first().waitFor();
  },{offlineCatalog:{models:[]}});
}
export async function checkLibrary(exe){
  await mkdir(out,{recursive:true});
  const requests=[];
  const server=createServer(async(req,res)=>{
    if(req.method!=="POST"||req.url!=="/fixture"||req.headers.authorization){
      res.writeHead(403).end();return;
    }
    let body="";
    for await(const chunk of req)body+=chunk;
    requests.push(JSON.parse(body));
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.end("data: "+JSON.stringify({choices:[{delta:{content:answer}}]})+"\n\ndata: [DONE]\n\n");
  });
  await new Promise((ok,fail)=>server.once("error",fail).listen(0,"127.0.0.1",ok));
  try{
    const data=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
    const notes=studyExamples();
    data.notes=notes;
    data.autoPet=false;
    const [example,changed]=reviewExample();
    data.chat.threads=[{...data.chat.threads[0],id:"initial",title:"选材演练",messages:[]},changed];
    data.chat.selected="initial";
    await desktop(exe,data,async(start,read)=>{
      let page;
      const boot=async()=>{
        page=await start();
        page.setDefaultTimeout(10000);
        await page.setViewportSize({width:1280,height:980});
        await page.locator(".growth-strip").waitFor();
        await button(page,"知识问答").click();
      };
      try{
        await boot();
        await button(page,"查我的笔记").click();
        const d=page.getByRole("dialog",{name:"查我的笔记"});
        const range=d.getByLabel("检索范围");
        const search=d.getByLabel("检索关键词");
        await range.selectOption(JSON.stringify({tag:"四框推演"}));
        await search.fill("4 个页框 第 5 步");
        const matches=d.locator('.zb-results[data-view="matches"] article');
        assert.match(await matches.first().innerText(),/仍然缺页/);
        assert.doesNotMatch(await matches.allInnerTexts().then(t=>t.join("")),/14 个页框|3 个页框/);
        await capture(d,"01-页框检索");

        await range.selectOption(JSON.stringify(scope));
        await search.fill(term);
        await d.getByLabel("向笔记提问").fill(question);
        await button(d,"仅依据笔记").click();
        if(await button(d,"全不选").isVisible())await button(d,"全不选").click();
        const hit=matches.filter({hasText:term}).first();
        await button(hit,"同页补选").click();
        const rows=d.locator('.zb-results[data-view="page"] article');
        assert.equal(await rows.locator("input:checked").count(),0);
        assert.equal(await d.locator("article[data-question]").count(),1);
        assert.ok(await button(d,"发送 0 段").isDisabled());
        const original=d.locator('article[aria-current="true"]');
        assert.ok((await original.innerText()).includes(term));
        await rows.filter({hasText:condition}).getByRole("checkbox").check();
        await original.getByRole("checkbox").check();
        await rows.filter({hasText:"| 时刻"}).getByRole("checkbox").check();
        await button(d,"定位原题").click();
        await capture(d,"02-同页补选");
        assert.equal(requests.length,0);
        await button(rows.filter({hasText:condition}),"查看原文").click();
        const source=page.getByRole("dialog",{name:"笔记原文"});
        assert.ok((await source.locator('.zb-original [data-evidence="true"]').first().innerText()).includes(condition));
        await button(source,"返回选材").click();
        await button(d,"只看已选").click();
        const chosen=d.locator('.zb-results[data-view="selected"] article');
        const preview=await chosen.evaluateAll(list=>list.map(item=>({
          编号:Number(item.querySelector("strong b").textContent),
          标题:item.querySelector("strong").lastChild.textContent,
          位置:item.querySelector("small").textContent,
          原文:item.querySelector("p").textContent,
        })));
        assert.deepEqual(preview.map(row=>row.编号),[1,2,3]);
        assert.equal(preview[0].原文,condition);
        assert.ok(preview[1].原文.startsWith("…")&&preview[1].原文.includes(term));
        assert.match(preview[2].原文,/\| 时刻/);
        await capture(d,"03-发送预览");
        await button(d,"发送 3 段").click();
        const row=n=>page.locator('.zb-sources > button[data-source="'+n+'"]');
        await row(1).waitFor();
        assert.equal(requests.length,1);
        const prompt=requests[0].messages.at(-1).content;
        assert.ok(prompt.includes(question));
        const sent=JSON.parse(prompt.split("\n资料：").at(-1).split("\n当前对话：")[0]);
        assert.deepEqual(sent,preview);
        assert.doesNotMatch(JSON.stringify(requests),/另页补充|课后自查|三框推演|检查来源变化|从一张位置和时间的图像说起/);
        assert.equal(await row(3).count(),0);
        assert.equal(await page.locator('.zb-ref[data-source="2"]').count(),2);
        const toggle=page.locator(".zb-other-toggle");
        await toggle.click();
        assert.equal(await toggle.getAttribute("aria-expanded"),"true");
        await capture(page.locator(".zb-sources"),"04-回答出处");
        await row(3).click();
        assert.match(await source.locator(".zb-place").innerText(),/来源 3 · 未引用/);
        await checkPreview(source,preview[1].原文);
        await capture(source,"05-节选回看");
        await source.locator('.zb-switch button[data-source="1"]').click();
        assert.equal(await source.locator(".zb-sent-preview").count(),0);
        await button(source,"返回回答").click();
        const persisted=()=>read().chat.threads.find(t=>t.id==="initial")?.messages.at(-1)?.evidence;
        for(let i=0;i<60&&!persisted();i++)await delay(100);
        const proof=persisted();
        assert.deepEqual(proof,example.messages[1].evidence);
        assert.equal(sentPreview(proof,1,lookup(notes,proof.refs[1])),preview[1].原文);
        await boot();
        await page.context().setOffline(true);
        await row(1).click();
        const restarted=page.getByRole("dialog",{name:"笔记原文"});
        await checkPreview(restarted,preview[1].原文);
        await button(restarted,"返回回答").click();
        await page.locator('.thread-link[title="'+changedTitle+'"]').click();
        await row(2).filter({hasText:"来源已删除"}).waitFor();
        assert.ok(await row(2).isDisabled());
        await row(1).click();
        assert.match(await restarted.locator(".zb-notice").innerText(),/内容已更新/);
        await capture(restarted,"06-来源变化");
        assert.equal(requests.length,1);
      }catch(error){
        if(page&&!page.isClosed())await capture(page,"调试现场").catch(()=>{});
        throw error;
      }
    },{offlineCatalog:{models:[]}});
    await offlinePractice(exe);
    for(const note of [...notes,motionExample()]){
      const raw=encodeNote(note);
      decodeNote(raw,note.day);
      await writeFile(join(out,note.document.title+".zsn"),raw);
    }
    return "408 页标签筛选、高数同页补选 3 段、预览与本机请求逐字一致。重复引用合并、未引用切换、重启离线回查、修改与删除提示均通过。相似 45 题后找到第 46 问，单独勾选表格并定位原文通过。";
  }finally{
    server.closeAllConnections();
    server.close();
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  console.log(await checkLibrary(resolve(process.argv[2]||"知时.exe")));
