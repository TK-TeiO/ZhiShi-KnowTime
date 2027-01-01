import {desktop} from "./desktop.mjs";
import {DatabaseSync} from "node:sqlite";
import {join,resolve} from "node:path";
import {fixture} from "../integration/flow.mjs";
import assert from "node:assert/strict";
const data=fixture();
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
  for(let i=0;i<2;i++){
    const t=Date.now(),p=await start();
    await p.locator(".shell").first().waitFor({state:"attached",timeout:60000});
    console.log("startMs",Date.now()-t,await p.evaluate(()=>[performance.now(),...performance.getEntriesByType("mark").filter(m=>m.name.startsWith("boot")).map(m=>[m.name,Math.round(m.startTime)])]));
    assert.deepEqual(read().storedBankIds,ids);
  }
},{offlineCatalog:{models:[]}});
