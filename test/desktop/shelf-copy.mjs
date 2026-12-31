// Run explicitly on Windows. Uses only disposable WebView2 windows and synthetic content.
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {cp,lstat,mkdir,readFile,readdir,statfs,writeFile} from "node:fs/promises";
import {dirname,join,resolve} from "node:path";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";

const exe=resolve(process.argv[2]||".tools/desktop-build/debug/zhishi.exe");
const keep=process.argv.includes("--keep-example");
const out=resolve("测试输出/书架迁移",new Date().toISOString().replace(/\D/g,""));
await mkdir(out,{recursive:true});
const notes=[],hash=b=>createHash("sha256").update(b).digest("hex");
const pass=name=>{notes.push(name);console.log(name)};
const btn=(p,name)=>p.getByRole("button",{name,exact:true}).first();
const shot=(p,name)=>p.screenshot({path:join(out,name+".png"),animations:"disabled"});
const copyPath=dir=>join(dir,"知时学习迁移副本");
const checkClean=async dir=>{
  await assert.rejects(lstat(copyPath(dir)),{code:"ENOENT"});
  assert.ok(!(await readdir(dir)).some(name=>name.startsWith(".zhishi-copy-")));
};
async function open(start,restored=false){
  const p=await start(undefined,false,restored?"learning":false);
  p.setDefaultTimeout(15000);
  await p.locator(".growth-strip").waitFor();
  await p.context().setOffline(true);
  await btn(p,"学习资料").click();
  await p.locator(".tb-shelf").waitFor();
  return p;
}
async function prepare(p,count){
  await btn(p,"备份与迁移").click();
  const dialog=p.getByRole("alertdialog",{name:"创建学习迁移副本？"});
  await dialog.waitFor();
  const text=await dialog.innerText();
  assert.ok(text.includes("书架 "+count+" 份资料"));
  assert.match(text,/预计需要 \d+ MiB/);
  assert.match(text,/未加密/);
}
async function nativeShelf(start,read,dir){
  const p=await open(start);
  const source=join(dir,"示例.md");
  const title="虚构教材 · 咖啡馆排队实验";
  const book="# "+title+"\n\n三位顾客按顺序点了拿铁、美式和摩卡。\n\n## 练习\n\n按先到先服务，第二杯是什么？";
  await writeFile(source,book,{flag:"wx"});
  await btn(p,"导入资料").click();
  await p.getByLabel("MD 阅读页 1",{exact:true}).waitFor();
  await p.getByText("添加第 1 页目录",{exact:true}).click();
  await p.getByLabel("本页目录标题").fill(title);
  await btn(p,"保存目录").click();
  await p.locator(".tb-chapter").filter({hasText:title}).waitFor();
  await btn(p,"书架").click();
  const before=read().notes;
  for(const cancel of [true,false]){
    await prepare(p,1);
    if(cancel)await shot(p,"01 迁移范围");
    await btn(p,"选择文件夹").click();
    try{
      await promisify(execFile)("pwsh.exe",["-NoProfile","-NonInteractive","-File",resolve("test/desktop/native-picker.ps1"),
        "-Root",dirname(dir),"-DialogTitle","选择知时数据文件夹","-Shelf",...(cancel?["-Cancel"]:[])],{windowsHide:true,timeout:20000});
    }catch(e){throw Error("系统选目录失败 "+(e.stderr?.trim().split(/\r?\n/).at(-1)||e.code))}
    const status=p.locator(".tb-shelf [role=status]");
    await status.filter({hasText:/已取消备份|复制完成|未完成备份/}).waitFor({timeout:30000});
    if(cancel){
      assert.match(await status.innerText(),/已取消备份/);
      await checkClean(dir);
      pass("Windows 原生取消后无副本");
    }else{
      if(!(await status.innerText()).includes("复制完成"))throw Error("未完成迁移 "+(await status.innerText()).replaceAll(dir,"临时库"));
      assert.equal(await readFile(join(copyPath(dir),"知时数据","学习资料",hash(book)+".md"),"utf8"),book);
    }
    assert.deepEqual(read().notes,before);
  }
  if(keep)await cp(copyPath(dir),join(out,"独立体验"),{recursive:true,errorOnExist:true,force:false});
  const q=await open(start,true);
  await q.locator(".tb-book").click();
  await q.locator(".tb-chapter").filter({hasText:title}).waitFor();
  await q.getByLabel("MD 阅读页 1",{exact:true}).waitFor();
  await shot(q,"03 迁移后重开");
  pass("Windows 重新选择、完整迁移、原件比对、重开书架和自定义目录通过");
}

async function largeShelf(start,read,dir){
  const free=await statfs(dir);
  assert.ok(free.bavail*free.bsize>1024**3,"测试磁盘可用空间少于 1 GiB，跳过大书架");
  const shelf=join(dir,"学习资料");
  await mkdir(shelf);
  const db=new DatabaseSync(join(shelf,"shelf.sqlite3"));
  const files=[],total=64;
  try{
    db.exec("CREATE TABLE books(id TEXT PRIMARY KEY,title TEXT,size INTEGER,pages INTEGER,pos TEXT,visited INTEGER); CREATE TABLE book_formats(book TEXT PRIMARY KEY,format TEXT NOT NULL)");
    const item=db.prepare("INSERT INTO books VALUES(?,?,?,1,'{}',?)"),fmt=db.prepare("INSERT INTO book_formats VALUES(?,'MD')");
    for(let i=1;i<=total;i++){
      const name="虚构练习册 "+i;
      const body=Buffer.alloc(4*1024**2,32);
      body.write("# "+name+"\n\n顺序表与队列的对照练习。\n");
      const id=hash(body);
      files.push(id);
      await writeFile(join(shelf,id+".md"),body,{flag:"wx"});
      item.run(id,name,body.length,i);fmt.run(id);
    }
  }finally{db.close()}
  const p=await open(start),before=read().notes;
  await prepare(p,total);
  await btn(p,"选择文件夹").click();
  await p.waitForFunction(()=>document.querySelector(".tb-copy progress")?.value>0);
  await shot(p,"02 大书架进度");
  await btn(p,"取消备份").click();
  const status=p.locator(".tb-shelf [role=status]");
  await status.filter({hasText:"已取消备份"}).waitFor();
  await checkClean(dir);
  assert.deepEqual(read().notes,before);
  pass("64 份共 256 MiB 资料在复制中取消，无半成品或残留临时目录");
  await prepare(p,total);await btn(p,"选择文件夹").click();
  await status.filter({hasText:/复制完成|未完成备份/}).waitFor({timeout:80000});
  assert.ok((await status.innerText()).includes("复制完成"));
  for(const id of files)assert.equal(hash(await readFile(join(copyPath(dir),"知时数据","学习资料",id+".md"))),id);
  const q=await open(start,true);
  await q.locator(".tb-book").first().waitFor();
  assert.equal(await q.locator(".tb-book").count(),total);
  pass("原位置重试成功，64 份资料内容一致，独立程序重开后书架数量一致");
}
const failures=[];
for(const scenario of [largeShelf,nativeShelf]){
  try{await desktop(exe,fixture(),scenario,{nativeShelfPicker:scenario===nativeShelf})}
  catch(e){console.error(scenario.name,e);failures.push(scenario.name);process.exitCode=1}
}
await writeFile(join(out,"实测.json"),JSON.stringify({checks:notes,failures,skipped:["真实磁盘写满","文件夹权限受限","异机迁移"]},null,2));
console.log("测试输出/书架迁移/"+out.split(/[\\/]/).at(-1));
