// Explicit Windows desktop check. Native dialogs may briefly appear on screen.
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {dirname,join,resolve} from "node:path";
import {mkdir,lstat,writeFile} from "node:fs/promises";
import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";
import {encodeBackup} from "../../src/libraryBackup.ts";

const out=resolve("测试输出/原生恢复");
await mkdir(out,{recursive:true});
const demo=fixture(),title="虚构示例 · 校园咖啡摊";
const backup=fixture();
backup.notes=[{id:"coffee",day:demo.notes[0].day,kind:"知识笔记",text:"虚构恢复笔记",
  document:{title,section:"示例",version:1,pages:[]}}];
await desktop(resolve(process.argv[2]||"知时.exe"),demo,async(start,read,library)=>{
  const p=await start(),root=dirname(library),target=join(root,"知时恢复副本");
  p.setDefaultTimeout(10000);
  await p.locator(".growth-strip").waitFor();
  await p.context().setOffline(true);
  const before=read();
  const click=name=>p.getByRole("button",{name,exact:true}).first().click();
  await click("设置");await click("数据与备份");
  const pane=p.locator(".storagePrefs");
  await pane.locator("input[type=file]").setInputFiles({name:"虚构咖啡摊.json",mimeType:"application/json",buffer:Buffer.from(encodeBackup(backup))});
  const restore=pane.getByRole("button",{name:"恢复为独立副本"});
  const pick=async cancel=>{
    await restore.click();
    try{
      await promisify(execFile)("pwsh.exe",["-NoProfile","-NonInteractive","-File",resolve("test/desktop/native-picker.ps1"),
        "-Root",root,"-DialogTitle","选择知时数据文件夹",...(cancel?["-Cancel"]:[])],{windowsHide:true,timeout:18000});
    }catch(e){throw Error("原生选择器操作失败 "+(e.stderr?.trim().split(/\r?\n/).at(-1)||e.code))}
  };
  const intact=async()=>{
    await p.waitForFunction(()=>!document.querySelector("[data-backup-preview] button")?.disabled);
    assert.ok(await restore.isEnabled());
    assert.equal(await pane.getByRole("alert").count(),0);
    await assert.rejects(lstat(target),{code:"ENOENT"});
    assert.deepEqual(read().notes,before.notes);
  };
  await pick(true);await intact();console.log("通过 Windows 原生取消");
  for(const confirm of [false,true]){
    await pick(false);
    const dlg=p.getByRole("alertdialog",{name:"创建独立恢复副本？"});
    await dlg.waitFor();
    assert.ok((await dlg.locator(".zs-detail").textContent())===target,"所选目录与临时库不符，停止恢复");
    await assert.rejects(lstat(target),{code:"ENOENT"});
    await dlg.getByRole("button",{name:confirm?"创建副本":"取消",exact:true}).click();
    if(!confirm){await intact();console.log("通过 Windows 选择后取消确认")}
  }
  await pane.getByText(/副本已校验/).waitFor({timeout:20000});
  assert.deepEqual(read().notes,before.notes);
  const restored=await start(undefined,false,true);
  restored.setDefaultTimeout(10000);
  await restored.locator(".growth-strip").waitFor();await restored.context().setOffline(true);
  await restored.getByRole("button",{name:"知识笔记",exact:true}).first().click();
  await restored.locator(".kn-list b").filter({hasText:title}).first().click();
  await restored.screenshot({path:join(out,"重开副本.png"),animations:"disabled"});
  const result="Windows 原生选目录、取消、确认前取消、重新选择、确认恢复、原库保留和重开虚构笔记通过。";
  await writeFile(join(out,"实测.md"),result+"\n\n未覆盖真实磁盘写满或权限受限。\n");
  console.log(result);
});
