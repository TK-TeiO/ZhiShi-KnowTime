import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, mkdir, writeFile, copyFile, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {chromium} from "playwright-core";

// Only the disposable copy receives a debugging port. Never attach to an existing window,
// a fixed port, a normal browser, or a user's learning library.
export async function desktop(exe, data, run, { offlineCatalog, nativeShelfPicker=false, deviceScale, onLaunch } = {}) {
  if(deviceScale!==undefined && ![1,1.25,1.5,2].includes(deviceScale))
    throw Error("不支持的 WebView2 测试缩放比例");
  const scaleFlag=deviceScale===undefined?"":" --force-device-scale-factor="+deviceScale;
  const {DatabaseSync}=await import("node:sqlite");
  const root=await mkdtemp(join(tmpdir(),"zhishi-ui-"));
  const copy=join(root,"zhishi-ui-test.exe");
  const library=join(root,"知时数据"), dbFile=join(library,"zhishi.sqlite3");
  const env={...process.env};
  delete env.ZHISHI_TEST_NATIVE_SHELF;
  if(nativeShelfPicker)env.ZHISHI_TEST_NATIVE_SHELF="1";
  // Never expose a real TTS account to the disposable test window.
  for(const name of Object.keys(env))if(name.toUpperCase()==="MOSSTTS_API_KEY")delete env[name];
  let child,browser;
  const close=async()=>{
    if(browser)await browser.close().catch(()=>{});
    browser=null;
    if(child?.pid&&child.exitCode===null&&child.signalCode===null){
      const done=once(child,"exit");
      child.kill();
      await done;
    }
    child=null;
  };
  let profile;
  const start=async(file,keepProfile=false,restored=false)=>{
    await close();
    // A restart within one test may retain the disposable WebView's local settings.
    if(!keepProfile||!profile)profile=await mkdtemp(join(root,"profile-"));
    else await delay(1000);
    const portFile=join(profile,"EBWebView","DevToolsActivePort");
    const previous=await readFile(portFile,"utf8").catch(()=>"");
    let program=copy;
    if(restored){
      // The hidden-window guard requires the test basename and an explicit
      // local path. Keep the recovered SQLite file exactly as created.
      const recovered=restored==="learning"?join(library,"知时学习迁移副本"):join(root,"知时恢复副本");
      program=join(recovered,"zhishi-ui-test.exe");
      await copyFile(join(recovered,"知时.exe"),program);
      await writeFile(join(recovered,"知时数据","storage.path"),".",{flag:"wx"});
    }
    onLaunch?.();
    child=spawn(program,["--test-window",...(file ? [file] : [])],{
      cwd:root,windowsHide:true,stdio:"ignore",
      env:{...env,WEBVIEW2_USER_DATA_FOLDER:profile,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --disable-background-timer-throttling --disable-renderer-backgrounding"+scaleFlag}
    });
    await once(child,"spawn");
    const deadline=Date.now()+25000;
    while(Date.now()<deadline){
      if(child.exitCode!==null)throw Error("验证程序提前退出 "+child.exitCode);
      const portInfo=await readFile(portFile,"utf8").catch(()=>"");
      if(previous&&portInfo===previous){await delay(120);continue;}
      const match=portInfo.match(/^(\d+)\r?\n(\/devtools\/browser\/[a-f0-9-]+)/i);
      if(match){
        browser=await chromium.connectOverCDP("ws://127.0.0.1:"+match[1]+match[2],{timeout:10000});
        const context=browser.contexts()[0];
        const page=context.pages()[0]??await context.waitForEvent("page",{timeout:10000});
        await page.waitForURL(/^https?:\/\/tauri\.localhost\/(?:index\.html)?$/,{timeout:15000});
        return page;
      }
      await delay(120);
    }
    throw Error("隔离 WebView2 未在限时内就绪");
  };
  try{
    if(offlineCatalog){
      // Confine the simulated catalog to this disposable child. Do not start the user's CLI.
      for(const k of Object.keys(env))if(k.toLowerCase()==="path")delete env[k];
      env.PATH=join(process.env.SystemRoot,"System32");
      env.CODEX_HOME=join(root,"fixture-catalog");
      await mkdir(env.CODEX_HOME);
      await writeFile(join(env.CODEX_HOME,"models_cache.json"),JSON.stringify(offlineCatalog));
    }
    await copyFile(exe,copy);
    await mkdir(library);
    await writeFile(join(library,"storage.path"),".");
    const db=new DatabaseSync(dbFile);
    try{
      db.exec("PRAGMA journal_mode=WAL; CREATE TABLE journal(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL)");
      db.prepare("INSERT INTO journal VALUES(1,1,?)").run(JSON.stringify(data));
    }finally{db.close()}
    const read=(raw=false)=>{
      const db=new DatabaseSync(dbFile,{readOnly:true});
      try{
        db.exec("PRAGMA busy_timeout=5000");
        db.exec("BEGIN");
        const data=JSON.parse(db.prepare("SELECT body FROM journal WHERE id=1").get().body);
        if(!raw&&Array.isArray(data?.storedBankIds)){
          const bank=db.prepare("SELECT body FROM bank_store WHERE id=?");
          data.questionBanks=data.storedBankIds.map(id=>JSON.parse(bank.get(id).body));
          delete data.storedBankIds;
        }
        return data;
      }
      finally{db.close()}
    };
    await run(start,read,library);
  }finally{
    await close();
    await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:250});
  }
}
