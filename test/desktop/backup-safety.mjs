// node --experimental-strip-types test/desktop/backup-safety.mjs [debug exe]
// The test-only directory picker is enabled only in a debug desktop build.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { desktop } from "./desktop.mjs";
import { fixture } from "../integration/flow.mjs";
import { encodeBackup, previewBackup } from "../../src/libraryBackup.ts";

const exe = resolve(process.argv[2] || ".tools/desktop-build/debug/zhishi.exe");
const local = exe === resolve("知时.exe");
const out = resolve("测试输出/备份安全",new Date().toISOString().replace(/\D/g,""),local?"本机交付":"候选");
await mkdir(out, {recursive:true});
const checks = [];
const pass = name => { checks.push(name); console.log("通过", name); };
const shot = (loc, name) => loc.screenshot({path:join(out, name+".png")});
const missing = file => assert.rejects(lstat(file), {code:"ENOENT"});
const digest = text => createHash("sha256").update(text).digest("hex");
const book = "# 虚构演示\n\n本次章节 1";
const other = "# 虚构演示\n\n本次章节 2";
const button = (p,name) => p.getByRole("button",{name,exact:typeof name==="string"});
async function openShelf(p) {
  await button(p.getByRole("navigation",{name:"主导航"}),"学习资料").click();
  await p.locator(".tb-shelf").waitFor();
}
async function importDemo(p, library, text) {
  await openShelf(p);
  await writeFile(join(library,"示例.md"),text,{flag:"wx"});
  await button(p,"导入资料").click();
  await p.getByLabel("MD 阅读页 1",{exact:true}).waitFor();
  await button(p,"书架").click();
  const file = join(library,"学习资料",digest(text)+".md");
  assert.equal(await readFile(file,"utf8"),text);
  return file;
}

async function damagedShelf(start,read,library,short=false) {
  const p = await start();
  p.setDefaultTimeout(12000);
  const file = await importDemo(p,library,book);
  const before = read();
  const copy = join(library,"知时学习迁移副本");
  const confirm = () => button(p,"备份与迁移").click();
  const status = p.locator(".tb-shelf [role=status]");
  if (!short) {
    await confirm();
    await button(p,"取消").click();
    await missing(copy);
    pass("取消书架迁移不创建副本");
  }

  // Only modify the test's freshly imported, verified temporary copy.
  assert.equal(Buffer.byteLength(book),Buffer.byteLength(other));
  const damaged = short ? other.slice(0,-1) : other;
  await writeFile(file,damaged);
  await confirm();
  await button(p,"选择文件夹").click();
  await status.filter({hasText:/复制完成|未完成备份/}).waitFor();
  if ((await status.innerText()).includes("复制完成")) {
    const moved = join(copy,"知时数据","学习资料",digest(book)+".md");
    assert.equal(await readFile(moved,"utf8"),damaged);
    assert.fail("迁移发布了与原资料编号不符的文件");
  }
  await shot(status,short?"04-资料截断":"03-资料校验");
  assert.match(await status.innerText(),/未完成备份.*示例.*校验失败.*重新导入/);
  await missing(copy);
  assert.ok(!(await readdir(library)).some(name=>name.startsWith(".zhishi-copy-")));
  await missing(join(copy,"知时数据","学习资料",digest(book)+".md"));
  await missing(join(copy,"知时.exe"));
  await missing(join(copy,"知时数据","zhishi.sqlite3"));
  assert.deepEqual(read().notes,before.notes);
  assert.equal(await readFile(join(library,"示例.md"),"utf8"),book);
  pass((short?"截断":"等长改写")+"的资料不能发布迁移程序或学习库，原件和当前笔记不变");
  if (short) {
    // A folder created by someone else after the failure must never be overwritten.
    await mkdir(copy,{recursive:true});
    const marker = join(copy,"保留文件.txt");
    await writeFile(marker,"虚构占位文件",{flag:"wx"});
    await writeFile(file,book);
    await confirm();
    await button(p,"选择文件夹").click();
    await status.filter({hasText:/已有同名副本/}).waitFor();
    await missing(join(copy,"知时.exe"));
    await missing(join(copy,"知时数据","zhishi.sqlite3"));
    assert.equal(await readFile(marker,"utf8"),"虚构占位文件");
    pass("恢复测试原件后重试，已有目录内文件不被覆盖");
  }else{
    await button(p,"导入资料").click();
    await status.filter({hasText:/已修复书架副本/}).waitFor();
    await confirm();await button(p,"选择文件夹").click();
    await status.filter({hasText:/复制完成/}).waitFor({timeout:20000});
    assert.equal(await readFile(join(copy,"知时数据","学习资料",digest(book)+".md"),"utf8"),book);
    pass("清理不完整副本，修复资料后可在原位置直接重试");
  }
}

async function truncatedShelf(start,read,library) {
  await damagedShelf(start,read,library,true);
}

async function repairShelf(start,read,library) {
  const p = await start();
  p.setDefaultTimeout(12000);
  const file = await importDemo(p,library,book);
  const status = p.locator(".tb-shelf [role=status]");
  const chapter = "虚构目录 · 校验演示";
  await p.locator(".tb-book").click();
  await p.getByText("添加第 1 页目录",{exact:true}).click();
  await p.getByLabel("本页目录标题").fill(chapter);
  await button(p,"保存目录").click();
  await p.locator(".tb-chapter").filter({hasText:chapter}).waitFor();
  await button(p,"书架").click();
  await writeFile(file,other);
  await button(p,"导入资料").click();
  await status.filter({hasText:/已修复书架副本/}).waitFor();
  await shot(status,"05-修复留存");
  assert.equal(await readFile(file,"utf8"),book);
  const retained = (await readdir(dirname(file))).filter(name=>name.endsWith(".bak"));
  assert.equal(retained.length,1);
  assert.ok((await status.innerText()).includes(retained[0]));
  assert.equal(await readFile(join(dirname(file),retained[0]),"utf8"),other);
  await button(p,"导入资料").click();
  await status.filter({hasText:/书架已有/}).waitFor();
  assert.equal(await p.locator(".tb-book").count(),1);
  assert.deepEqual((await readdir(dirname(file))).filter(name=>name.endsWith(".bak")),retained);
  pass("重新导入同一份原件修复损坏，旧内容单独留存，再次导入不重复加书或留存");

  await button(p,"备份与迁移").click();
  await button(p,"选择文件夹").click();
  await status.filter({hasText:/复制完成/}).waitFor({timeout:18000});
  const shelf = join(library,"知时学习迁移副本","知时数据","学习资料");
  assert.equal(await readFile(join(shelf,digest(book)+".md"),"utf8"),book);
  assert.equal((await readdir(shelf)).some(name=>name.endsWith(".bak")),false);
  const q = await start(undefined,false,"learning");
  q.setDefaultTimeout(10000);
  await openShelf(q);
  await q.locator(".tb-book").click();
  await q.getByLabel("MD 阅读页 1",{exact:true}).waitFor();
  await q.locator(".tb-chapter").filter({hasText:chapter}).waitFor();
  await shot(q.locator(".tb-body"),"06-迁移后目录");
  pass("修复后可迁移并重开，保留用户目录，不携带损坏的留存内容");
}

function restoredJournal(dir) {
  const db = new DatabaseSync(join(dir,"zhishi.sqlite3"),{readOnly:true});
  try { return JSON.parse(db.prepare("SELECT body FROM journal WHERE id=1").get().body); }
  finally { db.close(); }
}

async function recovery(start,read,library) {
  const p = await start();
  p.setDefaultTimeout(10000);
  const before = read();
  const backup = fixture(), title = "虚构异库笔记";
  backup.notes = [{id:"foreign",day:backup.notes[0].day,kind:"知识笔记",text:"虚构章节摘要",
    document:{title,section:"示例",version:1,pages:[],bookRefs:[
      {id:digest(book),page:1,term:"章节",label:"示例 · MD 阅读页 1",y:0} ]}}];
  const raw = encodeBackup(backup), {body} = previewBackup(raw);
  const folder = dirname(library), copy = join(folder,"知时恢复副本");
  const dbDir = join(copy,"知时数据");
  await button(p,"设置").click();
  await button(p,"数据与备份").click();
  const section = p.locator(".storagePrefs");
  const select = text => section.locator("input[type=file]").setInputFiles({
    name:"虚构备份.json", mimeType:"application/json",buffer:Buffer.from(text)
  });
  const preview = section.locator("[data-backup-preview]");
  const error = section.getByRole("alert");
  await select(raw);
  await preview.waitFor();
  await button(preview,"取消").click();
  await preview.waitFor({state:"detached"});
  await missing(copy);
  assert.deepEqual(read().notes,before.notes);
  pass("取消 JSON 预览不创建副本或改写原库");
  await select(raw);
  await preview.waitFor();
  await select(raw.slice(0,-1));
  await error.filter({hasText:/无法读取 JSON/}).waitFor();
  await shot(error,"01-坏档拦截");
  assert.equal(await button(section,"恢复为独立副本").count(),0);
  await select(Buffer.from([0xff,0xfe]));
  await error.filter({hasText:/UTF-8|encoded data/i}).waitFor();
  assert.equal(await preview.count(),0);
  await select("");
  await error.filter({hasText:/非空/}).waitFor();
  await select(raw);
  await preview.waitFor();
  await missing(copy);
  pass("更换坏档撤销旧预览，拒绝截断、非 UTF-8 和空文件，重新选择有效备份可继续");

  // Exercise actual native writes without a system picker. Never use personal storage.
  const restore = (directory,body) => p.evaluate(async args=>{
    try { return {path:await window.__TAURI_INTERNALS__.invoke("restore_library_backup",args)}; }
    catch(e) { return {error:String(e)}; }
  },{directory,body});
  const gone = join(folder,"不存在的目录");
  assert.match((await restore(gone,body)).error,/已有的本地文件夹/);
  await missing(gone);
  assert.match((await restore(folder,body.slice(0,-1))).error,/格式无效/);
  await missing(copy);
  pass("原生命令拒绝失效的目录和截断正文，未留下恢复副本");
  assert.equal(resolve((await restore(folder,body)).path),join(copy,"知时.exe"));
  const restored = restoredJournal(dbDir);
  assert.deepEqual(restored,JSON.parse(body));
  assert.match((await restore(folder,previewBackup(encodeBackup(before)).body)).error,/已有同名副本/);
  assert.deepEqual(restoredJournal(dbDir),restored);
  assert.deepEqual(read().notes,before.notes);
  pass("恢复异库后再次写入同名目录被拦截，原库和既有副本的笔记各自保留");

  const q = await start(undefined,false,true);
  q.setDefaultTimeout(10000);
  await importDemo(q,dbDir,other);
  await button(q,"知识笔记").click();
  await q.locator(".kn-list b").filter({hasText:title}).first().click();
  await button(q,/回到资料原文/).click();
  const status = q.locator(".tb-shelf [role=status]").filter({hasText:"这条引用的原文件不在当前书架"});
  await status.waitFor();
  await shot(status,"02-异库缺少原件");
  assert.equal(restoredJournal(dbDir).notes[0].document.bookRefs[0].id,digest(book));
  assert.deepEqual(read().notes,before.notes);
  pass("恢复副本重开后能读笔记，原件缺失有提示，同名等长的另一份文件不会接管引用");
}

const skipped = ["Windows 原生目录选择和取消","实际空间不足与权限受限","双机私有仓库离线冲突","真实异常断电"];
const failures = [];
for (const test of [recovery,truncatedShelf,damagedShelf,repairShelf]) {
  try { await desktop(exe,fixture(),test); }
  catch (error) {
    console.error(test.name,error);
    failures.push({test:test.name, code:error.code||error.name});
    process.exitCode = 1;
  }
}
const target = local ? "本机交付程序的隔离副本" : "桌面候选的隔离副本";
await writeFile(join(out,"结果.json"),JSON.stringify({date:new Date().toISOString(),target,checks,failures,skipped},null,2)+"\n");
