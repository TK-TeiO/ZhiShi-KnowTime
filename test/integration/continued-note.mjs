// node --experimental-strip-types test/integration/continued-note.mjs [path-to-exe]
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {demoSource,rememberDemo} from "../../src/demoProgress.ts";
import {date} from "../../src/model.ts";
import {decodeNote,encodeNote,parseBody} from "../../src/noteFormat.ts";
import {packLayout,unpackLayout} from "../../src/noteLayout.ts";
import {collectPages} from "../../src/studyPages.ts";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";

const out=resolve("测试输出","追加整理");
const file=join(out,"FIFO 和 LRU · 命中后换出谁.zsn");
const button=(root,name)=>root.getByRole("button",{name,exact:true});
const fifo="FIFO · 看装入时间",lru="LRU · 看访问时间";
const hit="把 1 移到队尾。现在 2 最久没有被访问。";
const steps=(title,rows)=>["~~~zhishi-steps",JSON.stringify({title,
  steps:rows.map(([label,detail,cells])=>({label,detail,cells:cells.split(" ")}))}),"~~~"].join("\n");

function example(){
  const data=fixture("http://127.0.0.1:1/fixture");
  const now=Date.now()-60000;
  const pair=(i,q,a,tags,action)=>{
    const originId="practice-round-"+i,at=now+i*10000;
    return [{role:"user",text:q,originId,at},
      {role:"assistant",text:a,originId,at:at+1200,knowledge:{source:"ai",tags,points:[]},...(action&&{action})}];
  };
  const thread={id:"practice-queue",title:"命中 1 以后，FIFO 还会淘汰它吗？",provider:"api",updated:now+40000,
    messages:[
      ...pair(1,"3 个空页框，依次访问 1、2、3、1、4。刚命中过 1，FIFO 还会换出它吗？",
        ["# FIFO 和 LRU · 命中后换出谁","## 原题与判断","3 个空页框，访问 **1、2、3、1、4**。FIFO 只看装入顺序，命中不会改变队列。",
          steps(fifo,[
            ["装入 1、2、3","三个空页框依次填满。最早装入的是 1。","1 2 3"],
            ["再次访问 1","命中，队列不变。1 仍然排在最前面。","1 2 3"],
            ["访问 4","换出最早装入的 1，把 4 放到队尾。","2 3 4"],
          ])].join("\n\n"),["页面置换","FIFO"]),
      ...pair(2,"整理成笔记，补上 LRU 的步骤，特别标出命中时顺序怎么变。",
        ["# LRU 的换出顺序","LRU 把刚访问的页移到队尾。下一次缺页时，先换出队头的页。",
          steps(lru,[
            ["装入 1、2、3","初次装入时，两种算法的顺序相同。","1 2 3"],
            ["再次访问 1",hit,"2 3 1"],
            ["访问 4","换出 2，保留刚用过的 1，把 4 放到队尾。","3 1 4"],
          ])].join("\n\n"),["页面置换","LRU"],"note"),
      ...pair(3,"如果下一次又访问 1，哪种算法还会缺页？",
        ["**只有 FIFO 会缺页。** 它刚换出了 1，要淘汰 2 才能重新调入 1。LRU 里还有 1，这次只需把它移到队尾。",
          "队列从左向右排列，最左边是下一次需要换出的页。",
          "| 算法 | 访问 1 前 | 访问 1 后 | 本次结果 |\n| --- | --- | --- | --- |\n| FIFO | 2、3、4 | 3、4、1 | 缺页 |\n| LRU | 3、1、4 | 3、4、1 | 命中 |",
          "把首次装入也算作缺页。全部六次访问中，FIFO 缺页 5 次，LRU 缺页 4 次。"].join("\n\n"),
        ["页面置换","FIFO","LRU"]),
    ]};
  data.chat={selected:thread.id,threads:[thread],folders:[]};
  // 首轮已经保存，并在笔记里分栏、写过批注、记住了第 3 步。
  const note=collectPages(thread,date(),1,true);
  note.id="practice-first";
  note.document.section="408/操作系统/页面置换/练习示例";
  const layout=packLayout([
    {id:"legend",lane:0,source:"**读图**　左边是队头，右边是队尾。"},
    ...note.text.split("\n\n").map((source,i)=>({id:"original-"+i,lane:0,source})),
    {id:"remark",lane:1,source:"**我的易错点**　先看命中时谁会改变顺序。"},
  ],[1,1]);
  note.text=layout.text;
  note.document.layout=layout.layout;
  const source=demoSource(parseBody(note.text).clips[0].spec);
  note.document=rememberDemo(note.document,-1,{source,slot:0,value:{kind:"steps",index:2,speed:1,expanded:false}},true);
  data.notes=[note];
  return data;
}

async function expectPanels(root){
  const columns=root.locator(".zl-grid .zl-read");
  for(const [lane,name,step] of [[0,fifo,"3"],[1,lru,"2"]]){
    const card=columns.nth(lane).getByLabel(name,{exact:true});
    assert.equal(await card.getByLabel("演示进度",{exact:true}).inputValue(),step,name);
  }
  await columns.nth(1).getByText(hit,{exact:true}).waitFor();
}

export async function checkContinuedNote(exe){
  const data=example(),prior=data.notes[0],messages=data.chat.threads[0].messages;
  await mkdir(out,{recursive:true});
  await desktop(exe,data,async(start,read)=>{
    async function open(section){
      const page=await start();
      page.setDefaultTimeout(10000);
      await page.setViewportSize({width:1580,height:1270});
      await page.locator(".growth-strip").waitFor();
      await page.context().setOffline(true);
      await page.waitForFunction(()=>!navigator.onLine);
      await button(page,section).click();
      return page;
    }
    const snap=(root,name)=>root.screenshot({path:join(out,name+".png"),animations:"disabled"});
    async function saved(rounds,sourceIndex){
      for(let i=0;i<80;i++){
        const d=read();
        assert.equal(d.notes.length,1,"应更新原笔记");
        const n=d.notes[0];
        if(n.source?.messageIndex===sourceIndex&&n.document.pages.length===rounds){
          assert.equal(n.id,prior.id);
          assert.equal(n.document.section,prior.document.section);
          assert.deepEqual(n.document.pages[0],prior.document.pages[0]);
          assert.deepEqual(n.document.demoProgress.map(p=>[p.slot,p.value.index]),[[0,2],[1,1]]);
          const original=unpackLayout(prior.text,prior.document.layout);
          assert.deepEqual(unpackLayout(n.text,n.document.layout)?.slice(0,original.length),original);
          assert.deepEqual(d.chat.threads[0].messages.map(m=>m.text),messages.map(m=>m.text));
          return n;
        }
        await delay(100);
      }
      throw Error("笔记未按预期写入 "+rounds+" 轮问答");
    }
    let page=await open("知识问答");
    const answer=page.locator("#msg-3");
    await button(answer,"下一步").click();
    await answer.getByText(hit,{exact:true}).waitFor();
    await button(answer,"预览笔记").click();
    const duplicate=page.getByRole("dialog",{name:"同源笔记"});
    await duplicate.getByRole("checkbox",{name:"把本次整理追加到核心笔记末尾"}).check();
    await button(duplicate,"更新已有笔记").click();
    const preview=page.getByRole("dialog",{name:"知时笔记"});
    await expectPanels(preview);
    await preview.getByLabel(lru,{exact:true}).locator(".si-play").scrollIntoViewIfNeeded();
    await snap(preview,"01-追加整理预览");
    assert.deepEqual(read().notes,data.notes,"预览不应提前覆盖原笔记");
    await button(preview,"保存修改").click();
    const updated=await saved(1,3);

    await button(page,"知识问答").click();
    await button(page,"整理整段对话").click();
    const append=page.getByRole("dialog",{name:"追加追问"});
    await append.getByText(messages[4].text,{exact:false}).waitFor();
    await snap(append,"02-确认追问");
    assert.deepEqual(read().notes,[updated]);
    await button(append,"追加 1 轮").click();
    const complete=await saved(2,5);
    assert.equal(complete.text,updated.text);
    assert.deepEqual(complete.document.demoProgress,updated.document.demoProgress);
    assert.equal(complete.document.pages[1].answer,messages[5].text);

    page=await open("知识笔记");
    await page.locator(".kn-row").filter({hasText:prior.document.title}).first().click();
    const reader=page.locator(".kn-reader");
    await expectPanels(reader);
    await snap(reader,"03-离线对照");
    await page.setViewportSize({width:1580,height:800});
    await reader.getByRole("button",{name:/最新追问/}).click();
    await reader.getByText("只有 FIFO 会缺页。",{exact:true}).waitFor();
    assert.equal(await reader.getByLabel("笔记页",{exact:true}).inputValue(),"1");
    assert.deepEqual(await reader.locator("tbody tr td:last-child").allTextContents(),["缺页","命中"]);
    await snap(reader,"04-最新追问");
    const reopened=await saved(2,5);
    assert.deepEqual(reopened,complete);
    const raw=encodeNote(reopened);
    assert.doesNotMatch(raw,/practice-|originId|threadId/);
    const copy=decodeNote(raw,prior.day);
    assert.equal(copy.text,complete.text);
    assert.deepEqual(copy.document.demoProgress,updated.document.demoProgress);
    await writeFile(file,raw);
    await page.locator('input[type="file"][accept=".zsn"]').setInputFiles(file);
    await button(page,"保存笔记").waitFor();
    await expectPanels(reader);
    const resumed=reader.getByLabel(lru,{exact:true});
    await button(resumed,"下一步").click();
    await resumed.getByText("换出 2，保留刚用过的 1，把 4 放到队尾。",{exact:true}).waitFor();
    assert.deepEqual(read().notes,[complete],"导入预览不应另存副本");
  },{offlineCatalog:{models:[]}});
  return "同源整理追加到右栏，追问追加一页，重启断网和 .zsn 导入预览都保留 FIFO 第 3 步、LRU 第 2 步。";
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(await checkContinuedNote(resolve(process.argv[2]||"知时.exe")));
}
