// Synthetic dated entries, not a claim that the process ran for seven days.
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {blank,date,shift} from "../../src/model.ts";
import {encodeNote,decodeNote} from "../../src/noteFormat.ts";
import {desktop} from "./desktop.mjs";

const out=resolve("测试输出/离线重练"),exe=resolve(process.argv[2]||"知时.exe");
await mkdir(out,{recursive:true});
const day=shift(date(),-7);
const cases=[
  ["页面置换","命中","3 个空页框，依次访问 1、2、3、1、4。最后一次缺页，LRU 和 FIFO 各换出谁？",
    "第 4 次访问命中 1。LRU 刷新使用顺序，从 1、2、3 变成 2、3、1，最后换出 2。FIFO 仍按装入顺序，最后换出 1。"],
  ["整理相册","相册","旅行照片有两份备份，如何确认想保留的那张在两份里都能找到？",
    "打开两份备份中的相册，按拍摄日期找到照片，逐份打开原图核对内容和尺寸。只看缩略图无法确认原图是否还在。"]
];
const data={...blank(),autoPet:false,provider:"none",model:"",endpoint:""};
data.notes=cases.map(([title,,question,text],i)=>({
  id:"offline-"+i,kind:"知识笔记",day,text,question,
  document:{version:1,title:"自编 · "+title,section:"虚构自测",pages:[]}
}));
for(const n of data.notes){
  const raw=encodeNote(n),restored=decodeNote(raw,day);
  assert.equal(restored.question,n.question);
  assert.equal(restored.text,n.text);
  await writeFile(join(out,n.document.title+".zsn"),raw);
}
await desktop(exe,data,async(start,read)=>{
  for(const [title,keyword,question,answer] of cases){
    const p=await start();
    p.setDefaultTimeout(9000);
    await p.locator(".growth-strip").waitFor();
    await p.context().setOffline(true);
    await p.waitForFunction(()=>!navigator.onLine);
    const click=(name,root=p)=>root.getByRole("button",{name,exact:true}).click();
    await click("知识笔记");
    await p.getByLabel("搜索笔记",{exact:true}).fill(keyword);
    await p.locator(".kn-summary small").filter({hasText:/^1 篇$/}).first().waitFor();
    await click("开始自测");
    const dialog=p.getByRole("dialog",{name:"知识自测"});
    const shot=name=>dialog.screenshot({path:join(out,title+"-"+name+".png"),animations:"disabled"});
    for(let round=1;round<=2;round++){
      await dialog.getByText("第 "+round+" 轮",{exact:true}).waitFor();
      assert.equal(await dialog.locator(".nb-question").innerText(),question);
      assert.ok((await dialog.innerText()).includes(day));
      assert.equal(await dialog.locator(".nb-answer").count(),0);
      if(round===1)await shot("01 先回想");
      await click("查看答案",dialog);
      assert.equal((await dialog.locator(".nb-answer").innerText()).trim(),answer);
      if(round===1)await shot("02 对照解析");
      await click(round===1?"再练":"会了",dialog);
      assert.match(await dialog.locator(".nb-finished").innerText(),round===1?/还有 1 题待练/:/还有 0 题待练/);
      if(round===1)await click("重练错题",dialog);
    }
    await shot("03 第二轮完成");
    await click("结束自测",dialog);
    assert.deepEqual(read().notes,data.notes);
    assert.equal(read().reviewCards?.length??0,0);
    assert.equal(await p.evaluate(()=>navigator.onLine),false);
    console.log(title+" · 离线搜索、延迟显示解析、重练与不写入复习计划通过");
  }
},{offlineCatalog:{models:[]}});
