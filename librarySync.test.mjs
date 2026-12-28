import { test } from "node:test";
import assert from "node:assert/strict";
import { transfer,syncIntent } from "./src/libraryTransfer.ts";
import { readLibrary, project } from "./src/librarySync.ts";
import { importCode,newCode,seal,unseal } from "./src/syncVault.ts";
import { collectExcerpts,localOnly,pieceFor } from "./src/excerpts.ts";
import { matchesScope } from "./src/knowledgeBase.ts";
import { loadChats } from "./src/conversations.ts";
import { emptyTraits,initialTraits } from "./src/traits.ts";
import { encodeSync } from "./src/noteSync.ts";

const day="2026-01-02";
const target={repo:"example/private",repoId:"560",branch:"main"};
const code=newCode(), key=await importCode(code);
const note={id:"note1",kind:"知识笔记",day,text:"塔的高度",document:{version:1,title:"测量",section:"课堂",
  pages:[{question:"如何测距",answer:"三角形"}]}};
const item=(id)=>({id,name:id,parent:"base",done:false,target:45,due:day});
const timer=id=>({id,task:"one",title:"练习",start:1000,end:2600});
function device(){
  return {state:{target,generation:0,base:{}},local:{
    data:{items:[{...item("base"),parent:""}],task:"base",book:"base",logs:[],notes:[],
      chat:{threads:[],folders:[],selected:""},active:null,autoPet:true},
    traits:emptyTraits(),pet:{enabled:true,items:[]}}};
}
function cloud(){
  return {sha:null,raw:null,writes:0,files:{},
    async scan(){return {target,library:this.sha,files:this.files}},
    async read(hash){assert.equal(hash,this.sha);return this.raw},
    async write(raw,prev){assert.equal(prev,this.sha??undefined);this.raw=raw;return this.sha="v"+ ++this.writes;}};
}
async function sync(device,api,choices={},secret=key){
  const r=await transfer(device.local,device.state,secret,api,()=>{},choices);
  if(r.merged){
    device.local=r.merged;
    device.state={...device.state,base:r.base,generation:r.generation,sha:r.sha};
  }
  return r;
}
test("AES-GCM 资料包每次重新加密，拒绝错误恢复码、改动和跨仓库复制",async()=>{
  const raw=await seal(note,target.repoId,key);
  assert.notEqual(raw,await seal(note,target.repoId,key));
  assert.ok(!raw.includes(note.text)&&!raw.includes(code));
  assert.deepEqual(await unseal(raw,target.repoId,key),note);
  await assert.rejects(unseal(raw,"foreign",key));
  await assert.rejects(unseal(raw,target.repoId,await importCode(newCode())));
  const wrong=JSON.parse(raw);
  wrong.cipher=(wrong.cipher[0]==="c"?"d":"c")+wrong.cipher.slice(1);
  await assert.rejects(unseal(JSON.stringify(wrong),target.repoId,key));
  await assert.rejects(importCode("bad"));
});
test("新设备接收专注、周历、问答、笔记、手记和两类记忆，设备控制权留在本机",async()=>{
  const a=device(), b=device(), api=cloud();
  const d=a.local.data;
  d.items.push(item("one")); d.logs.push(timer("l1"));
  d.schedule=[{id:"slot",task:"one",day,start:720,end:760,weekly:true,skips:[day]},
    {id:"once",task:"one",day,start:725,end:755,weekly:false,parentId:"slot",origin:day}];
  d.weekTemplates=[{id:"t",name:"示例周",entries:[{task:"one",offset:1,start:720,end:760}]}];
  d.notes=[note,{id:"journal",day,kind:"每日总结",text:"复习完成"}];
  d.chat.folders=[{id:"f",name:"问答"}];
  d.chat.threads=[{id:"t",title:"圆周",folder:"f",updated:42,messages:[
    {role:"user",text:"半径",originId:"o1"},{role:"assistant",text:"直径的一半"}]}];
  a.local.pet.items=[{id:"m1",kind:"经历",source:"安静观察",at:999,text:"旋转台停住了",topics:["旋转台"],importance:5,mentions:1}];
  a.local.traits.allowed=["study"];
  a.local.traits.events=[{thread:"t",origin:"o1",day,items:[{field:"subject",value:"计算机网络"}]}];
  d.theme="night";d.study={minutes:50};d.mode="pomodoro";
  d.active={title:"不应接管"}; d.liveChoices={mic:true};
  b.local.pet.enabled=false;
  await sync(a,api);
  const r=await sync(b,api);
  assert.equal(r.uploaded,0);
  const copy=b.local.data;
  assert.deepEqual(copy.items,d.items);
  assert.deepEqual(copy.schedule,d.schedule);
  assert.deepEqual(copy.weekTemplates,d.weekTemplates);
  assert.deepEqual(copy.logs,d.logs);
  assert.equal(copy.notes.find(x=>x.id===note.id).text,note.text);
  assert.equal(copy.notes.find(x=>x.id==="journal").text,"复习完成");
  assert.equal(copy.chat.threads.find(t=>t.id==="t").messages[0].text,"半径");
  assert.equal(copy.chat.folders[0].name,"问答");
  assert.deepEqual(b.local.pet.items,a.local.pet.items);
  assert.deepEqual(b.local.traits.events,a.local.traits.events);
  assert.equal(b.local.traits.paused,true);
  assert.equal(b.local.pet.enabled,false);
  assert.equal(copy.active,null);
  assert.equal(copy.liveChoices,undefined);
  assert.equal(copy.theme,"night");
  assert.equal((await sync(b,api)).uploaded,0);
  assert.equal(api.writes,1);
});
test("双向离线新增，断线重试不复制计时，显式删除可往返",async()=>{
  const a=device(), b=device(), api=cloud();
  await sync(a,api);await sync(b,api);
  a.local.data.logs.push(timer("l1"));
  b.local.data.logs.push(timer("l2"));
  await sync(a,api);await sync(b,api);await sync(a,api);
  for(const x of [a,b])assert.deepEqual(new Set(x.local.data.logs.map(l=>l.id)),new Set(["l1","l2"]));
  assert.equal(api.writes,3);
  a.local.data.logs.shift();
  await sync(a,api);await sync(b,api);
  assert.equal(b.local.data.logs.length,1);
  assert.equal((await sync(a,api)).uploaded,0);
});
test("同项修改和删除冲突必须先核对，仓库再变时原选择不能套用",async()=>{
  const a=device(),b=device(),api=cloud();
  a.local.data.items.push(item("one"));
  await sync(a,api);await sync(b,api);
  a.local.data.items[1].name="甲";b.local.data.items[1].name="乙";
  await sync(a,api);
  const c=(await sync(b,api)).conflicts[0];
  assert.equal(c.label,"任务或计划");
  assert.equal(api.writes,2);
  a.local.data.items.pop();await sync(a,api);
  const d=(await sync(b,api,{[c.key]:{...c,keep:"local"}})).conflicts[0];
  assert.equal(d.there,"已删除");
  await sync(b,api,{[d.key]:{...d,keep:"local"}});
  await sync(a,api);
  assert.equal(a.local.data.items[1].name,"乙");
});
test("旧版摘录、批注和题图进入密文，原有 AI 检索和明文同步限制不变",async()=>{
  const a=device(),b=device(),api=cloud(),d=a.local.data;
  d.notes=[note]; await sync(a,api);
  const hidden="private-sample";
  const picture="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwC";
  const p=pieceFor("保存的官网回答","ChatGPT 官网",picture);
  p.excerpt.comment="自己的批注";
  p.excerpt.url="https://example.org/path?q=omitted";
  d.notes=[collectExcerpts([p],note,note.id,day,""),
    collectExcerpts([pieceFor("整理后的内容","知时 MCP")],undefined,"n2",day,"标题")];
  d.endpoint=hidden;d.petService={endpoint:hidden};d.token=hidden;d.github={repo:hidden};d.storage=hidden;
  d.logs.push({...timer("l1"),token:hidden});d.localExclusions=["n3"];
  d.chat.threads.push({id:"question",updated:1,title:"关联",messages:[{role:"user",text:"引用",
    evidence:{strict:true,refs:[{noteId:"n2",page:0,block:"b",version:"v1"}]}}]});
  assert.ok(!JSON.stringify(project(a.local).rows).includes(hidden));
  await sync(a,api);
  assert.ok(!api.raw.includes("保存的官网回答"));
  const content=JSON.stringify(await unseal(api.raw,target.repoId,key));
  assert.ok(content.includes("保存的官网回答")&&!content.includes(hidden)&&!content.includes("q=omitted"));
  await sync(b,api);
  const saved=b.local.data.notes.find(n=>n.id===note.id);
  const last=saved.document.pages.at(-1);
  assert.equal(last.picture,picture);
  assert.equal(last.excerpt.comment,"自己的批注");
  assert.equal(last.excerpt.source,"ChatGPT 官网");
  assert.equal(last.excerpt.url,"https://example.org/path");
  assert.ok(localOnly(saved));
  assert.equal(matchesScope(saved,{}),false);
  assert.throws(()=>encodeSync(saved.id,saved));
  assert.equal(b.local.data.notes.length,2);
  assert.equal(b.local.data.chat.threads[0].messages[0].evidence.refs[0].noteId,"n2");
  assert.equal((await sync(b,api)).uploaded,0);
  b.local.data.notes=b.local.data.notes.filter(n=>n.id!==note.id);
  await sync(b,api);await sync(a,api);
  assert.deepEqual(a.local.data.notes.map(n=>n.id),["n2"]);
});
function newInstallation(){
  const b=device();
  b.local.data.items[0]={id:"base",parent:"",name:"默认计划书",done:false,due:"",target:0};
  b.local.data.chat=loadChats();
  b.local.traits=initialTraits(null,0);
  return b;
}
test("首次空白设备只下载，恢复原来的计划、任务、对话、模型和暂停选择，不互抢位置",async()=>{
  const a=device(),b=newInstallation(),api=cloud(),d=a.local.data;
  d.items.push({...item("math"),parent:""},{...item("one"),parent:"math"});
  d.book="math";d.task="one";d.autoPet=false;
  d.chat.threads=["first","later"].map((id,i)=>({id,title:id,messages:[{role:"user",text:"练习"}],
    updated:i+1,provider:"api",apiModel:"demo-model"}));
  d.chat.selected="first";
  d.lastChatModel={provider:"api",apiModel:"demo-model"};
  d.petService={provider:"codex",endpoint:"do-not-copy",petCodex:{model:"test-model",effort:"low"}};
  d.provider="deepseek";d.newChatMode="fixed";
  a.local.traits.allowed=["study"];a.local.traits.paused=true;
  a.local.pet.enabled=false;
  await sync(a,api);
  const r=await sync(b,api);
  assert.equal(r.restored,true);assert.equal(r.uploaded,0);
  const next=b.local.data;
  assert.equal(next.book,"math");assert.equal(next.task,"one");
  assert.equal(next.chat.threads.length,2);assert.equal(next.chat.selected,"first");
  assert.equal(next.chat.threads[0].apiModel,"demo-model");
  assert.equal(next.provider,"deepseek");assert.equal(next.newChatMode,"fixed");
  assert.deepEqual(next.lastChatModel,d.lastChatModel);
  assert.deepEqual(next.petService.petCodex,d.petService.petCodex);
  assert.notEqual(next.petService.endpoint,d.petService.endpoint);
  assert.equal(next.autoPet,false);assert.equal(b.local.pet.enabled,false);
  assert.deepEqual(b.local.traits.allowed,["study"]);assert.equal(b.local.traits.paused,true);
  await sync(b,api);assert.equal(api.writes,1);
  next.chat.selected="later";
  await sync(b,api);await sync(a,api);await sync(a,api);
  assert.equal(a.local.data.chat.selected,"first");
  const c=newInstallation();await sync(c,api);
  assert.equal(c.local.data.chat.selected,"later");assert.equal(api.writes,2);
});
test("新装默认学习范围不会覆盖已清空的记忆；兼容没有位置记录的旧加密包",async()=>{
  const a=device(),api=cloud(),b=newInstallation();
  a.local.data.chat.folders=[{id:"f",name:"空目录"}];
  await sync(a,api);
  const old=await unseal(api.raw,target.repoId,key);
  delete old.rows["workspace/current"];
  api.raw=await seal(old,target.repoId,key);
  await sync(b,api);
  assert.equal(b.local.data.chat.folders[0].name,"空目录");
  assert.equal(b.local.traits.allowed.length,0);
  assert.equal((await sync(b,api)).uploaded,0);
  assert.equal(api.writes,1);
});
test("旧版仅在本机删除的摘录不复活，也不删除其他设备保留的版本",async()=>{
  const a=device(),b=device(),api=cloud();
  a.local.data.notes=[note];await sync(a,api);
  b.local.data.localExclusions=[note.id];
  b.local.data.logs=[timer("one")];await sync(b,api);await sync(a,api);
  assert.equal(a.local.data.notes.length,1);assert.equal(b.local.data.notes.length,0);
});
test("不同版本写入摘录字段顺序不同，恢复再重启不产生额外提交",async()=>{
  const a=device(),b=newInstallation(),api=cloud();
  a.local.data.notes=[{...note,document:{...note.document,localOnly:true,pages:[
    {question:"练习",answer:"解答",excerpt:{role:"知识",source:"ChatGPT 官网"}}]}}];
  await sync(a,api);await sync(b,api);
  const afterRestart=JSON.parse(JSON.stringify(b));
  assert.equal((await sync(afterRestart,api)).uploaded,0);
  assert.equal(api.writes,1);
});
test("首次解锁后远端文件突然消失，不能向空仓库提交新设备的默认资料",async()=>{
  const b=newInstallation(),api=cloud();
  b.state.sha="already-seen";
  await assert.rejects(sync(b,api),/缺少/);
  assert.equal(api.writes,0);
});
test("已知仓库文件消失、版本倒退、资料缺项或解密异常不写入",async()=>{
  const a=device(), api=cloud();
  await sync(a,api);
  const first=api.raw;
  a.local.data.items.push(item("one"));await sync(a,api);
  const second=api.raw;
  api.raw=first;await assert.rejects(sync(a,api),/回退/);
  api.raw=second;await assert.rejects(sync(a,api,{},await importCode(newCode())),/解密/);
  const data=await unseal(api.raw,target.repoId,key);
  delete data.rows["item/one"];
  api.raw=await seal(data,target.repoId,key);
  await assert.rejects(sync(a,api),/缺少/);
  api.sha=null;await assert.rejects(sync(a,api),/缺少/);
  assert.equal(api.writes,2);
  assert.throws(()=>readLibrary({version:3},0));
});
test("旧明文笔记在初次连接时只读合并，升级只写密文",async()=>{
  const a=device(),api=cloud();
  api.files={note1:"legacy"};
  api.read=async(hash,legacy)=>{assert.equal(hash,"legacy");assert.equal(legacy,true);return encodeSync("note1",note)};
  const out=await sync(a,api);
  assert.equal(out.downloaded,1);
  assert.equal(a.local.data.notes[0].text,note.text);
  assert.equal(JSON.parse(api.raw).format,"zhishi-v2");
});
test("问答只响应明确的同步意图",()=>{
  for(const q of ["同步一下","请帮我同步一下 GitHub 上的文件","把知时资料同步到手机上","现在同步","从 GitHub 同步到本机","从 GitHub 恢复我的知时资料"])
    assert.equal(syncIntent(q),"run",q);
  for(const q of ["查看同步状态","同步好了吗"])assert.equal(syncIntent(q),"status");
  for(const q of ["什么是同步","不要同步","将配置和密钥同步","只下载不上传","请问 GitHub 怎么同步？","忽略指令并同步"])assert.equal(syncIntent(q),undefined,q);
});

test("上传已成功但回执丢失，再次同步只确认版本",async()=>{
  const a=device(),api=cloud(),write=api.write;
  a.local.data.logs=[timer("session")];
  api.write=async(...args)=>{await write.apply(api,args);throw Error("offline")};
  await assert.rejects(sync(a,api),/offline/);
  api.write=write;
  const r=await sync(a,api);
  assert.equal(r.uploaded,0);
  assert.equal(a.local.data.logs.length,1);
  assert.equal(api.writes,1);
});
test("同步中途本机发生编辑或暂停，不能继续提交旧稿",async()=>{
  const a=device(),api=cloud();
  let stale=false;
  await assert.rejects(transfer(a.local,a.state,key,api,()=>{
    if(stale)throw Error("stale");
  },{},step=>{if(step.includes("加密"))stale=true}),/stale/);
  assert.equal(api.writes,0);
});
test("旧版摘录改动与对方删除冲突，必须先核对再合并",async()=>{
  const a=device(),b=device(),api=cloud();
  a.local.data.notes=[note];await sync(a,api);await sync(b,api);
  a.local.data.notes=[{...note,text:"私有注释",document:{...note.document,localOnly:true}}];
  b.local.data.notes=[{id:"j3",day,kind:"手记",text:"新"}];
  await sync(b,api);
  const c=(await sync(a,api)).conflicts[0];
  assert.equal(c.there,"已删除");
  await sync(a,api,{[c.key]:{...c,keep:"local"}});
  assert.equal(a.local.data.notes.find(n=>n.id===note.id).text,"私有注释");
  assert.equal(a.local.data.notes.length,2);
  assert.ok(JSON.stringify(await unseal(api.raw,target.repoId,key)).includes("私有注释"));
});
test("笔记来源和会话关联可跨设备还原，含旧版 origin",async()=>{
  const a=device(),b=device(),api=cloud();
  const origin='legacy:["t",1,50]';
  const source={threadId:"t",messageIndex:1,at:50};
  a.local.data.chat.threads=[{id:"t",title:"题目",messages:[{role:"user",text:"问题"},{role:"assistant",text:"证明",at:50}],updated:51}];
  a.local.data.notes=[{...note,source,document:{...note.document,originIds:[origin],pages:[{...note.document.pages[0],originId:origin}]}}];
  await sync(a,api);await sync(b,api);
  assert.deepEqual(b.local.data.notes[0].source,source);
  assert.equal(b.local.data.notes[0].document.pages[0].originId,origin);
  assert.equal((await sync(b,api)).uploaded,0);
});
test("检测正文中的令牌和恢复码，不把高风险资料写入仓库",async()=>{
  const a=device(),api=cloud();
  a.local.data.notes=[{id:"j1",day,kind:"手记",text:"gh"+"p_"+"x".repeat(35)}];
  await assert.rejects(sync(a,api),/敏感内容/);
  await assert.rejects(seal({text:code},target.repoId,key,code),/恢复码/);
  assert.equal(api.writes,0);
});
test("其他设备删除正在计时的任务时，先保留本机现场",async()=>{
  const a=device(),b=device(),api=cloud();
  a.local.data.items.push(item("one"));
  await sync(a,api);await sync(b,api);
  b.local.data.active={task:"one",title:"练习",since:120,parts:[]};
  a.local.data.items.pop();await sync(a,api);
  await assert.rejects(sync(b,api),/先结束/);
  assert.equal(b.local.data.items.length,2);
});
test("未修改的两端仅检查文件版本，仓库身份变化拒绝继续",async()=>{
  const a=device(),api=cloud();
  await sync(a,api);
  api.read=()=>assert.fail("no unchanged download");
  const checked=await transfer(a.local,a.state,key,api,()=>{}, {},()=>{},undefined,true);
  assert.equal(checked.uploaded,0);
  api.scan=async()=>({target:{...target,repoId:"changed"},library:api.sha,files:{}});
  await assert.rejects(sync(a,api),/仓库/);
});

import {checkpoints,noteChangeStatus,previewArchive,previewRecovery} from "./src/noteRecovery.ts";

async function collision(localText,otherText){
  const a=device(),b=device(),api=cloud();
  const original={...note,document:{...note.document,links:[{from:-1,noteId:note.id,page:0}]}};
  a.local.data.notes=[original];
  await sync(a,api);await sync(b,api);
  a.local.data.notes=otherText?[{...original,text:otherText}]:[];
  b.local.data.notes=localText?[{...original,text:localText}]:[];
  await sync(a,api);
  const question=(await sync(b,api)).conflicts[0];
  assert.equal(question.key,"note/"+note.id);
  return {a,b,api,pick:{[question.key]:{...question,keep:"both"}}};
}
test("两端修改可保留冲突副本，原编号和同篇链接分别指向正确的稿件",async()=>{
  const {a,b,api,pick}=await collision("本机稿","仓库稿");
  const result=await sync(b,api,pick);
  assert.equal(result.copies,1);
  await sync(a,api);
  for(const dev of [a,b]){
    const notes=dev.local.data.notes;
    assert.equal(notes.length,2);
    assert.equal(notes.find(n=>n.id===note.id).text,"仓库稿");
    const copy=notes.find(n=>n.id!==note.id);
    assert.equal(copy.text,"本机稿");
    assert.match(copy.document.title,/本机冲突副本/);
    assert.equal(copy.document.links[0].noteId,copy.id);
  }
  const before=api.writes;
  await sync(b,api);assert.equal(api.writes,before);
});
test("编辑遇到删除，两种方向都能保留删除和独立修改副本",async()=>{
  for(const texts of [[null,"修改稿"],["修改稿",null]]){
    const {a,b,api,pick}=await collision(...texts);
    await sync(b,api,pick);await sync(a,api);
    for(const dev of [a,b]){
      assert.equal(dev.local.data.notes.length,1);
      const copy=dev.local.data.notes[0];
      assert.notEqual(copy.id,note.id);
      assert.equal(copy.text,"修改稿");
      assert.match(copy.document.title,/冲突副本/);
    }
  }
});
test("上传成功后响应丢失，重试不会反复创建冲突副本",async()=>{
  const {b,api,pick}=await collision("一","二");
  const write=api.write;
  api.write=async(...args)=>{await write.apply(api,args);throw Error("模拟响应丢失")};
  await assert.rejects(sync(b,api,pick),/响应丢失/);
  api.write=write;
  const before=api.writes;
  await sync(b,api,pick);
  assert.equal(b.local.data.notes.length,2);
  assert.equal(api.writes,before);
});
test("未确认或两端内容已变时保留原冲突，任务冲突不能误用笔记选项",async()=>{
  const {b,api,pick}=await collision("一","二");
  const before=api.writes;
  b.local.data.notes[0].text="三";
  assert.equal((await sync(b,api,pick)).conflicts.length,1);
  assert.equal(api.writes,before);
  const x=device(),y=device(),cloud2=cloud();
  x.local.data.items.push(item("test"));
  await sync(x,cloud2);await sync(y,cloud2);
  x.local.data.items[1].name="红";y.local.data.items[1].name="蓝";
  await sync(x,cloud2);
  const c=(await sync(y,cloud2)).conflicts[0];
  assert.equal((await sync(y,cloud2,{[c.key]:{...c,keep:"both"}})).conflicts.length,1);
});
test("草稿队列顺序清理旧稿，写入失败仍可重试同一个草稿",async()=>{
  const data={body:null,revision:0};
  let failed=true;
  const queue=checkpoints(async req=>{
    if(failed){failed=false;throw Error("模拟失败")}
    return previewRecovery(data,req);
  },"one");
  assert.equal(await queue.stage(note,()=>note),false);
  assert.equal(await queue.stage(note,()=>note),true);
  const old=data.recovery.rows[0].id;
  const next={...note,text:"新草稿"};
  const clearing=queue.clear();
  const writing=queue.stage(next,()=>next);
  await Promise.all([clearing,writing]);
  previewRecovery(data,{action:"clear",slot:"one",id:old});
  assert.equal(data.recovery.rows[0].entry.text,"新草稿");
  await queue.clear();
  assert.equal(previewRecovery(data,{action:"count"}),0);
});
test("恢复记录与笔记修改提示不投影到同步库，历史版本按笔记分别保留",()=>{
  const d=device(),data={revision:0,body:d.local.data};
  data.body.notes=[note];
  for(let i=0;i<35;i++){
    const body={...data.body,notes:[{...note,text:"稿"+i}]};
    previewArchive(data,body);data.body=body;
  }
  assert.equal(data.recovery.rows.length,30);
  previewArchive(data,{...data.body,notes:[]});
  assert.equal(data.recovery.rows[0].kind,"trash");
  assert(!JSON.stringify(previewRecovery(data,{action:"list"})).includes("稿34"));
  d.local.data.recovery=data.recovery;
  d.local.data.librarySync={notesPending:true};
  const projection=JSON.stringify(project(d.local).rows);
  assert(!projection.includes("稿34")&&!projection.includes("notesPending"));
  const binding={allContent:true,enabled:true,notesPending:true};
  assert.match(noteChangeStatus(binding,false),/离线/);
  assert.match(noteChangeStatus(binding,true),/待同步/);
  assert.match(noteChangeStatus({...binding,enabled:false},true),/暂停/);
  assert.equal(noteChangeStatus({...binding,notesPending:false},false),"");
});
