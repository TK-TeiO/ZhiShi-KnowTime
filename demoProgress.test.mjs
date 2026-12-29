import {test} from "node:test";
import assert from "node:assert/strict";
import {recordDemo, captureFor, captured, demoSource, progressToken, rememberDemo, shareCapture, validatedProgress} from "./src/demoProgress.ts";
import {collectPages} from "./src/studyPages.ts";
import {continueNote} from "./src/noteFiling.ts";
import {parseBody, decodeNote, encodeNote, demoIndex} from "./src/noteFormat.ts";
import {encodeSync, decodeSync} from "./src/noteSync.ts";
import {roundPieces, collectExcerpts} from "./src/excerpts.ts";
import {snapshotThread} from "./src/pageAnswers.ts";

const day="2026-12-30";
const app="~~~zhishi-app\n<html><body><button id='tick'>下一秒</button></body></html>\n~~~";
const steps='~~~zhishi-steps\n{"title":"测试步骤","steps":[{"label":"取数","detail":"读取"},{"label":"处理","detail":"绘制"}]}\n~~~';
const second={kind:"steps",index:1,speed:1.5,expanded:false};
const progress=(ms=14)=>({v:1,seed:43,ticks:[[ms,[1,"click"]]]});
const thread=(text=app)=>({id:"t",title:"演示测试",messages:[
  {role:"user",text:"演示",originId:"a"}, {role:"assistant",text,originId:"a"},
  {role:"user",text:"再来一次",originId:"b"}, {role:"assistant",text,originId:"b"},
]});
const mark=(message,slot,value)=>{
  const source=demoSource(parseBody(message.text).clips[slot].spec);
  recordDemo(captureFor(message),source,slot,value);
};
const first=(d)=>d.demoProgress?.[0]?.value;

test("桌面存储调整字段顺序后，回到保存处仍判定为同一进度，动作顺序保持不变",()=>{
  for(const data of [second,progress()]){
    const sorted=Object.fromEntries(Object.entries(data).sort(([a],[b])=>a.localeCompare(b)));
    assert.equal(progressToken(data),progressToken(sorted));
    assert.deepEqual(JSON.parse(progressToken(sorted)),data);
  }
  assert.notEqual(progressToken(progress(30)),progressToken(progress(40)));
  assert.notEqual(progressToken(second),progressToken({...second,index:0}));
});

test("演示进度不写入模型对话。修改标签与页面置换试算生成的副本保留进度",()=>{
  const pages='~~~zhishi-ui\n{"zhishi":1,"kind":"page-replacement","title":"置换","frames":2,"references":[1,2],"algorithms":["FIFO"]}\n~~~';
  const t=thread(pages+"\n\n"+app), original=JSON.stringify(t);
  const reply=t.messages[1];
  mark(reply,1,progress());
  assert.equal(JSON.stringify(t),original);
  t.messages[1]={...reply};
  shareCapture(reply,t.messages[1]);
  const draft=collectPages(snapshotThread(t,new WeakMap()),day,1,true);
  assert.match(draft.text,/保存时的演算/);
  assert.deepEqual(first(draft.document),progress());
  assert.deepEqual(first(decodeNote(encodeNote(draft),day).document),progress());
  assert.equal(JSON.stringify(t),original);
});

test("单轮、同题多次演示和整段追加互不串进度，导出与同步后仍可区分",()=>{
  const t=thread([app,steps,app].join("\n\n")), a=t.messages[1], b=t.messages[3];
  mark(a,0,progress());mark(a,1,second);mark(a,2,progress(50));
  const single=collectPages(t,day,1,true);
  const saved={...single,id:"demo-note"};
  mark(a,0,progress(77));mark(b,0,progress(99));
  const full=collectPages(t,day);
  const appended=continueNote(saved,full);
  assert.equal(appended.document.pages[0],saved.document.pages[0]);
  assert.deepEqual(first(appended.document.pages[0]),progress());
  assert.deepEqual(first(appended.document.pages[1]),progress(99));
  assert.deepEqual(first(full.document.pages[0]),progress(77));
  const roundtrip=decodeSync(saved.id,encodeSync(saved.id,appended));
  const doc=roundtrip.document;
  assert.deepEqual(doc.demoProgress.map(p=>p.value),[progress(),second,progress(50)]);
  assert.deepEqual(doc.pages.map(first),[progress(),progress(99)]);
  const list=demoIndex(roundtrip.text,doc.pages,doc.demoProgress).demos;
  assert.equal(list.filter(d=>d.spec.kind==="program").length,4);
  const pieces=roundPieces(t.messages,()=>undefined);
  const excerpt=collectExcerpts(pieces,undefined,"clip",day,"摘录");
  assert.deepEqual(decodeNote(encodeNote(excerpt),day).document.pages.map(first),[progress(77),progress(99)]);
});

test("只显式更新当前保存点，旧笔记保持初始状态，更新核心与对应副本不改原文",()=>{
  const t=thread(), note=collectPages(t,day,1,true);
  const point={slot:0,source:demoSource(parseBody(app).clips[0].spec),value:progress(40)};
  const old=decodeNote(encodeNote(note),day).document;
  assert.equal(old.demoProgress,undefined);
  const updated=rememberDemo(old,-1,point,true);
  assert.deepEqual(first(updated),progress(40));
  assert.deepEqual(first(updated.pages[0]),progress(40));
  assert.equal(first(old),undefined);
  const full=collectPages(t,day);
  const one=rememberDemo(full.document,1,point);
  assert.equal(first(one),undefined);assert.equal(first(one.pages[0]),undefined);
  assert.deepEqual(first(one.pages[1]),progress(40));
  assert.equal(one.pages[1].answer,app);
});

test("导入过滤多余字段、伪造文本值、错位与失效版本，保留有效演示和正文",()=>{
  const t=thread(app+"\n\n"+steps);
  mark(t.messages[1],0,progress());mark(t.messages[1],1,second);
  const note=collectPages(t,day,1,true);
  const raw=JSON.parse(encodeNote(note));
  const [a,b]=raw.demoProgress;
  a.value.ticks[0][1]=[1,"input","秘密"];
  b.value.extra="秘密";
  raw.pages[0].demoProgress[0].value.extra="秘密";
  raw.pages[0].demoProgress[1].source="错位";
  const decoded=decodeNote(JSON.stringify(raw),day);
  assert.equal(decoded.text,note.text);
  assert.deepEqual(decoded.document.demoProgress.map(p=>p.value),[second]);
  assert.deepEqual(decoded.document.pages[0].demoProgress.map(p=>p.value),[progress()]);
  assert.ok(!JSON.stringify(decoded).includes("秘密"));
  const clips=parseBody(app).clips;
  assert.equal(validatedProgress([...Array(33)].map(()=>a),clips),undefined);
  assert.equal(validatedProgress([b],clips),undefined);
  assert.equal(validatedProgress(captured(t.messages[1]),parseBody(app.replace("下一秒","按钮")).clips),undefined);
  assert.equal(validatedProgress([{...a,value:{...progress(),v:2}}],clips),undefined);
});
