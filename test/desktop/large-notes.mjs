// node --experimental-strip-types test/desktop/large-notes.mjs [executable]
// Reproducible UI measurements, not a performance threshold. No personal library or remote service.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {join,resolve} from "node:path";
import {mkdir,writeFile} from "node:fs/promises";
import {performance} from "node:perf_hooks";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";

const exe=resolve(process.argv[2]||"知时.exe");
const version=execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",
  "(Get-Item -LiteralPath $env:ZHISHI_LARGE_TEST_EXE).VersionInfo.FileVersion"],
  {env:{...process.env,ZHISHI_LARGE_TEST_EXE:exe},windowsHide:true,encoding:"utf8"}).trim();
assert.match(version,/^[\d.]+$/);
const when=new Date().toISOString(),key=version+"-"+when.replace(/\D/g,"").slice(0,17);
const out=resolve("测试输出","大笔记库",key);
await mkdir(out,{recursive:true});
const counts=[12,360],pages=6,width=680,height=180;
const report={version,when,pages,width,height,results:[],status:"运行中"};
const clock=()=>performance.now(),elapsed=t=>Math.round(clock()-t);
const fields=[
  ["start","启动","启动隔离程序至「知识笔记」按钮可用，含 WebView2 连接和新配置目录准备"],
  ["enter","进入笔记","点击主导航至笔记数量正确、首篇标题及三张预览图解码完成"],
  ["open","打开指定笔记","从列表点击一篇其他笔记至标题与三张预览图解码完成，不含随后保存最近访问记录的等待"],
  ["turn","切到问答页","从笔记页下拉选择至目标问题、题图就位并解码，每次都核对题图"],
  ["save","Ctrl+S 存盘","改动问答页题目后按快捷键至编辑器报告已保存，随后单独读取 SQLite 核对"],
  ["auto","自动保存","完成一次输入至编辑器报告已保存，含自动保存等待时间"],
  ["restart","程序重开","调用重开至主导航可用，含关闭前一隔离进程及新配置目录准备"],
  ["restore","重访已改页","重开后从主导航进入笔记、选择被改篇目并回到末页，核对显示的题目和题图"],
];
const median=values=>{
  const list=[...values].sort((a,b)=>a-b),n=list.length;
  return Math.round((list[Math.floor((n-1)/2)]+list[Math.floor(n/2)])/2);
};
async function publish(){
  const groups=report.results;
  const lines=["# 知时大笔记库专项实测","",report.when+" UTC · Windows 桌面程序 "+version+" · "+report.status,"",
    "隔离 WebView2 与临时 SQLite，全部为合成的页面置换练习。每篇 "+pages+" 个问答页，每页一张独立 "+width+" × "+height+" PNG。未连接模型或个人学习库。",
    "","| 规模 | 题图数 | 初始学习库 JSON | 持久化核对 |","| --- | --- | --- | --- |",
    ...groups.map(g=>"| "+g.count+" 篇 | "+g.count*pages+" 张 | "+(g.bytes/1048576).toFixed(2)+" MiB | "+g.status+" |"),
    "","## 实测耗时（毫秒）","","多次测量显示中位数及各次原始读数。单次测量只显示读数。未完成的项目显示「未测」。",
    "","| 项目 | "+groups.map(g=>g.count+" 篇").join(" | ")+" |","| --- | "+groups.map(()=>"---").join(" | ")+" |",
    ...fields.map(([field,name])=>"| "+name+" | "+groups.map(g=>{
      const values=g.times[field];return values.length>1?median(values)+"（"+values.join("、")+"）":values[0]??"未测";
    }).join(" | ")+" |"),
    "","## 如何理解这些数据","","每种规模各一次全新学习库，先小后大。测量包括自动化操作和可见状态检测开销。题图由预热用的单独 WebView2 生成，不能据此推断冷启动或其他设备上的表现。图片张数、尺寸与编码体积都会影响结果。没有设速度合格线。",
    "",...fields.map(([,name,desc])=>"- **"+name+"**　"+desc+"。"),"","## 实测截图","",
    ...groups.flatMap(g=>g.shots.map(file=>"["+g.count+" 篇 · "+file.split("-")[1].replace(".png","")+"]("+file+")　")),
    "","仅统计上述流程。全量回归、同步、磁盘紧张和异常退出场景未测。",""];
  await writeFile(join(out,"结果.json"),JSON.stringify(report,null,2)+"\n");
  await writeFile(join(out,"实测.md"),lines.join("\n"));
}

async function makeNotes(){
  const notes=[];
  // Unique diagrams avoid reusing a single image from Chromium's decoded image cache.
  await desktop(exe,fixture(),async start=>{
    const p=await start();
    await p.getByRole("button",{name:"知识笔记",exact:true}).waitFor();
    const day=fixture().notes[0].day;
    for(let first=0;first<counts.at(-1);first+=12){
      const rows=await p.evaluate(({first,pages,width,height})=>{
        const c=document.createElement("canvas");c.width=width;c.height=height;
        const ctx=c.getContext("2d");
        return Array.from({length:12},(_,i)=>Array.from({length:pages},(_,j)=>{
          const n=first+i+1,id=(n-1)*pages+j;
          const seq=Array.from({length:8},(_,k)=>(Math.floor(id/5**(k%5))+2*k)%5+1);
          const frames=[];let miss=0;
          for(const x of seq)if(!frames.includes(x)){
            miss++;if(frames.length===3)frames.shift();frames.push(x);
          }
          ctx.fillStyle="#edf5f3";ctx.fillRect(0,0,width,height);
          ctx.fillStyle="#145e54";ctx.font='bold 21px "Microsoft YaHei"';
          ctx.fillText("FIFO　/　3 个空页框　·　练习 "+String(n).padStart(3,"0")+" － "+(j+1),22,36);
          ctx.textAlign="center";ctx.font="bold 30px Arial";
          for(const [k,x] of seq.entries()){
            ctx.fillStyle="#fff";ctx.fillRect(21+80*k,54,73,66);
            ctx.fillStyle="#194944";ctx.fillText(String(x),57+80*k,98);
          }
          ctx.textAlign="left";ctx.font='18px "Microsoft YaHei"';ctx.fillStyle="#486762";
          ctx.fillText("从左到右依次访问。命中时保持队列顺序。",22,155);
          return {question:"第 "+(j+1)+" 组访问序列会发生几次缺页？",picture:c.toDataURL(),
            answer:"共 **"+miss+" 次**。最后按进入先后排列为 "+frames.join("、")+"。"};
        }));
      },{first,pages,width,height});
      for(const group of rows){
        const n=notes.length+1;
        notes.push({id:"fixture-note-"+n,day,kind:"知识笔记",question:"命中后是否改变淘汰顺序？",
          text:"## FIFO 页面置换\n\n最早进入的页面最先被换出。每道题使用独立的三个空页框。\n\n先记录每次访问，再对照问答页上的结果。",
          document:{version:1,title:"页面置换练习 "+String(n).padStart(3,"0"),section:"操作系统/虚构示例",pages:group}});
      }
    }
  });
  return notes;
}

async function measure(notes){
  const count=notes.length,data={...fixture(),notes};
  const times=Object.fromEntries(fields.map(([field])=>[field,[]]));
  const g={count,bytes:Buffer.byteLength(JSON.stringify(data)),times,shots:[],status:"未完成"};
  report.results.push(g);
  console.log(count+" 篇，"+count*pages+" 张，"+(g.bytes/1048576).toFixed(2)+" MiB");
  await desktop(exe,data,async(start,read)=>{
    let p;
    const edited=new Map(),errors=[];
    const active=1,doc=notes[active].document;
    const shot=async label=>{
      const file=count+"-"+label+".png";
      await p.screenshot({path:join(out,file),animations:"disabled"});g.shots.push(file);
    };
    const nav=()=>p.getByRole("button",{name:"知识笔记",exact:true});
    const idle=()=>p.locator("small.save").filter({hasText:"已保存在本机"}).waitFor();
    async function launch(field){
      const t=clock();p=await start();p.setDefaultTimeout(45000);
      p.on("pageerror",e=>errors.push(e.name));
      await nav().waitFor();
      times[field].push(elapsed(t));
    }
    async function ready(n){
      const note=notes[n].document;
      await p.waitForFunction(({title,count})=>
        document.querySelector(".kn-summary small")?.textContent===count+" 篇"&&
        document.querySelector(".kn-title")?.textContent===title&&
        document.querySelectorAll(".ks-originals img").length===3,
        {title:note.title,count},{polling:20});
      await p.locator(".ks-originals img").evaluateAll(async images=>{
        await Promise.all(images.map(image=>image.decode()));
      });
    }
    async function open(n,record=true){
      const row=p.locator(".kn-row").filter({hasText:notes[n].document.title}).first();
      const t=clock();
      await row.click();await ready(n);
      if(record)times.open.push(elapsed(t));
      await idle();
    }
    async function turn(n,record=true){
      const chooser=p.getByLabel("笔记页",{exact:true});
      const t=clock();
      await chooser.selectOption(String(n));
      await p.waitForFunction(({question,width,height})=>{
        const img=document.querySelector(".ks-image img");
        return document.querySelector('[aria-label="直接编辑题目"]')?.textContent===question&&
          img?.complete&&img.naturalWidth===width&&img.naturalHeight===height;
      },{question:edited.get(n)??doc.pages[n].question,width,height},{polling:20});
      const image=await p.locator(".ks-image img").evaluate(async img=>{await img.decode();return img.getAttribute("src")});
      if(record)times.turn.push(elapsed(t));
      assert.ok(image===doc.pages[n].picture,"问答页的原题图不匹配");
    }
    async function save(n,auto=false){
      const field=p.getByLabel("直接编辑题目",{exact:true});
      const value=doc.pages[n].question+"（已核对 "+(n+1)+"）";
      await field.fill(value);
      const t=clock();
      if(!auto)await p.keyboard.press("Control+s");
      await p.waitForFunction(()=>document.querySelector(".kn-save-state [role=status]")?.textContent==="已保存",undefined,{polling:20});
      times[auto?"auto":"save"].push(elapsed(t));
      const saved=read().notes.find(note=>note.id===notes[active].id);
      assert.equal(saved.document.pages[n].question,value);
      edited.set(n,value);
    }
    try{
      await launch("start");
      const t=clock();await nav().click();await ready(0);times.enter.push(elapsed(t));
      await idle();
      for(const n of [2,3,active])await open(n);
      await shot("打开多图笔记");
      for(let n=0;n<pages;n++){
        await turn(n);
        if(n<3||n===pages-1)await save(n,n===pages-1);
      }
      await shot("末页存盘");
      await launch("restart");
      const again=clock();await nav().click();await p.locator(".kn-summary").waitFor();
      await open(active,false);await turn(pages-1,false);times.restore.push(elapsed(again));
      await shot("重开核对");
      assert.deepEqual(errors,[]);
      const all=read().notes;
      assert.equal(all.length,count);
      const byId=new Map(all.map(n=>[n.id,n.document.pages]));
      for(const [i,n] of notes.entries()){
        const saved=byId.get(n.id);
        assert.equal(saved.length,pages);
        for(const [j,page] of n.document.pages.entries()){
          assert.equal(saved[j].question,i===active&&edited.has(j)?edited.get(j):page.question);
          assert.equal(saved[j].answer,page.answer);
          assert.ok(saved[j].picture===page.picture,"重开后题图错位或被修改");
        }
      }
      g.status="通过，4 处修改、全部题图与问答一致";
      console.log(g.status,times);
    }catch(error){
      g.status="失败";await shot("检查现场").catch(()=>{});throw error;
    }
  });
}
try{
  const notes=await makeNotes();
  for(const count of counts)await measure(notes.slice(0,count));
  report.status="专项验证通过";
}catch(error){
  report.status="专项验证失败";throw error;
}finally{
  await publish();
  console.log("输出目录",key);
}
