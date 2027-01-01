import {desktop} from "./desktop.mjs";
import {DatabaseSync} from "node:sqlite";
import {join,resolve} from "node:path";
import {fixture} from "../integration/flow.mjs";
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
const data=fixture(),stats=[],out=resolve("测试输出/按需题库");
await mkdir(out,{recursive:true});
let launch;
const marks=(p,name)=>p.evaluate(n=>performance.getEntriesByName(n).length,name);
const button=(p,name)=>p.getByRole("button",{name,exact:true}).first();
const legacy=process.argv.includes("--legacy");
const sample=process.argv.includes("--short");

const ids=Array.from({length:13},(_,i)=>"mock"+i);
const picture="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"+"A".repeat(1946000);
const startData={...data,storedBankIds:ids};
delete startData.questionBanks;
await desktop(resolve(process.argv[2]||"知时.exe"),startData,async(start,read,library)=>{
  const db=new DatabaseSync(join(library,"zhishi.sqlite3"));
  db.exec("CREATE TABLE bank_store(id TEXT PRIMARY KEY,body TEXT NOT NULL)");
  const stmt=db.prepare("insert into bank_store values(?,?)");
  for(const id of ids)stmt.run(id,JSON.stringify({id,title:"虚构题库"+id,year:"",author:"",edition:1,
    questions:[1,2,3,4].map(n=>({id:"q"+n,number:"",topic:"",question:"模拟题图占位",answer:"",hint:"",picture}))}));
  db.close();

  const times=sample?2:5;
  for(let i=0;i<times;i++){
    const startAt=Date.now();
    const p=await start(undefined,i>0);
    p.setDefaultTimeout(20000);
    await p.locator(".shell").first().waitFor({state:"attached",timeout:60000});
    const shell=Date.now()-launch;
    const main=button(p,"学习资料");
    await main.waitFor();
    assert.ok(await main.isEnabled());
    const ready=Date.now()-launch;
    const row={i,shell,ready,withHarness:Date.now()-startAt,marks:await p.evaluate(()=>performance.getEntriesByType("mark").filter(m=>m.name.startsWith("boot")).map(m=>[m.name,Math.round(m.startTime)]))};
    console.log("home",JSON.stringify(row));
    assert.deepEqual(read(true).storedBankIds,ids);
    assert.equal(await marks(p,"bank-open"),0);
    assert.equal(await marks(p,"bank-index"),0);
    stats.push(row);
    if(legacy)continue;
    const begun=Date.now();
    await main.click();
    await button(p,"题库").click();
    await p.locator(".qb-grid").first().waitFor();
    const list=row.listMs=Date.now()-begun;
    try{
      await p.getByText("虚构题库mock12",{exact:true}).waitFor({timeout:35000});
    }catch(e){console.log((await p.locator("body").innerText()).slice(0,450));throw e}
    row.catalogMs=Date.now()-begun;
    row.indexed=await marks(p,"bank-index");
    assert.equal(row.indexed,i?0:13);
    assert.equal(await marks(p,"bank-open"),0);
    const enter=async()=>{
      const time=Date.now();
      await p.getByText("虚构题库mock4",{exact:true}).click();
      await button(p,"顺序练习").waitFor();
      return Date.now()-time;
    };
    row.first=await enter();
    await button(p,"全部题库").click();
    row.again=await enter();
    assert.equal(await marks(p,"bank-open"),1);
    console.log("list",list,"catalog",row.catalogMs,"indexed",row.indexed,"first",row.first,"again",row.again);
    if(i===times-1){
      await p.screenshot({path:join(out,"打开一份.png"),animations:"disabled"});
      await button(p,"全部题库").click();
      await p.screenshot({path:join(out,"全部题库.png"),animations:"disabled"});
      const raw=new DatabaseSync(join(library,"zhishi.sqlite3"));
      assert.equal(raw.prepare("SELECT count(*) n FROM bank_index_v1").get().n,13);
      raw.exec("UPDATE bank_store SET body=json_set(body,'$.title','测试变更') WHERE id='mock8'");
      assert.equal(raw.prepare("SELECT count(*) n FROM bank_index_v1").get().n,12);
      raw.close();
    }
  }
  if(!legacy){
    const p=await start(undefined,true);
    await button(p,"学习资料").click();
    await button(p,"题库").click();
    await p.getByText("测试变更",{exact:true}).waitFor();
    assert.equal(await marks(p,"bank-index"),1);
    assert.equal(await marks(p,"bank-open"),0);
    console.log("1 changed, 1 reindexed");
  }
  await writeFile(join(out,legacy?"baseline.json":"timing.json"),JSON.stringify(stats,null,2));
},{offlineCatalog:{models:[]},onLaunch:()=>{launch=Date.now()}});
