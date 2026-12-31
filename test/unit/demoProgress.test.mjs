import {test} from "node:test";
import assert from "node:assert/strict";
import {recordDemo, captureFor, captured, demoSource, progressToken, rememberDemo, shareCapture, validatedProgress} from "../../src/demoProgress.ts";
import {collectPages, rememberPicture} from "../../src/studyPages.ts";
import {canContinueNote, continueNote, updateDraft} from "../../src/noteFiling.ts";
import {packLayout, unpackLayout} from "../../src/noteLayout.ts";
import {parseBody, decodeNote, encodeNote, demoIndex} from "../../src/noteFormat.ts";
import {encodeSync, decodeSync} from "../../src/noteSync.ts";
import {roundPieces, collectExcerpts} from "../../src/excerpts.ts";
import {snapshotThread} from "../../src/pageAnswers.ts";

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

function summarizedThread() {
  const t=thread();
  t.messages.splice(2,0,
    {role:"user",text:"整理成笔记",originId:"summary"},
    {role:"assistant",text:"# 整理\n\n旧摘要正文\n\n"+app+"\n\n"+steps,originId:"summary",action:"note"},
  );
  mark(t.messages[3],1,second);
  return t;
}

test("整段收录和再次提炼保留旧整理独有演示的进度，不带回重复文字和无操作的重复演示",()=>{
  const t=summarizedThread();
  const whole=collectPages(t,day);
  t.messages.push({role:"user",text:"重新提炼",originId:"final"},
    {role:"assistant",text:"# 新提炼\n\n"+app,originId:"final",action:"note"});
  mark(t.messages[7],0,progress());
  for(const [draft,values] of [[whole,[steps]],[collectPages(t,day,7),[app,steps]],[collectPages(t,day),[steps,app]]]){
    const restored=decodeNote(encodeNote(draft),day);
    assert.doesNotMatch(restored.text,/旧摘要正文/);
    assert.deepEqual(parseBody(restored.text).clips.map(c=>c.fence),values);
    assert.deepEqual(restored.document.demoProgress?.map(p=>[p.slot,p.value]),
      values.map((item,i)=>[i,item===steps?second:progress()]));
    assert.deepEqual(restored.document.pages.map(p=>p.answer),[app,app]);
  }
});

test("带旧整理演示的整段能继续追加，拒绝别的提炼结果或篡改后的草稿，保留已记住的进度",()=>{
  const t=summarizedThread();
  const saved={...collectPages(t,day,1,true),id:"saved"};
  const full=collectPages(t,day);
  mark(t.messages[5],0,progress(24));
  const current=collectPages(t,day);
  assert.equal(canContinueNote(current,saved),true);
  const added=continueNote(saved,current);
  assert.equal(added.text,saved.text);
  assert.deepEqual(first(added.document.pages[1]),progress(24));
  assert.equal(canContinueNote(current,added),false);
  full.text+="\n\n手动修改";
  assert.equal(canContinueNote(full,saved),false);
  const earlier={...collectPages({...t,messages:t.messages.slice(0,4)},day),id:"outline"};
  mark(t.messages[3],1,{...second,index:0});
  const later=continueNote(earlier,collectPages(t,day));
  assert.match(later.text,/2\. 再来一次/);
  assert.deepEqual(first(decodeNote(encodeNote(later),day).document),second);
  t.messages.push({role:"user",text:"提炼",originId:"final"},
    {role:"assistant",text:"# 标题\n\n"+current.text,originId:"final",action:"note"});
  assert.equal(canContinueNote(collectPages(t,day,7),saved),false);
});

test("同源追加整理保留原分栏、题图、引用和旧进度，新进度按正文位置写入并能导出重开",()=>{
  const t=summarizedThread();
  const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  t.messages[0].imageAttached=true;
  rememberPicture(t.messages[0],png);
  mark(t.messages[1],0,progress(11));
  mark(t.messages[3],0,progress(39));
  const saved={...collectPages(t,day,1,true),id:"saved"};
  const cells=[{id:"left",lane:0,source:"手写批注"},{id:"right",lane:1,source:app}];
  const layout=packLayout(cells,[0.8,1.2]);
  saved.text=layout.text;
  saved.document.layout=layout.layout;
  saved.document.links=[{from:0,noteId:"related",page:0}];
  const before=structuredClone(saved),fresh=collectPages(t,day,3);
  const kept=updateDraft(saved,fresh,false);
  assert.equal(kept.text,saved.text);
  assert.equal(kept.document.layout,saved.document.layout);
  assert.deepEqual(kept.document.demoProgress,saved.document.demoProgress);
  const updated=updateDraft(saved,fresh,true);
  assert.deepEqual(saved,before);
  assert.equal(updated.text,saved.text+"\n\n## 补充整理\n\n"+fresh.text);
  assert.deepEqual(unpackLayout(updated.text,updated.document.layout)?.slice(0,2),cells);
  assert.equal(updated.document.links,saved.document.links);
  const data=encodeNote(updated);
  assert.doesNotMatch(data,/related|originId|threadId/);
  const restored=decodeNote(data,day);
  assert.equal(restored.text,updated.text);
  assert.deepEqual(restored.document.layout.widths,[0.8,1.2]);
  const slots=unpackLayout(restored.text,restored.document.layout);
  assert.equal(slots[0].lane,0);
  assert.ok(slots.slice(1).every(s=>s.lane===1));
  assert.deepEqual(restored.document.demoProgress.map(p=>[p.slot,p.value]),
    [[0,progress(11)],[1,progress(39)],[2,second]]);
  assert.equal(restored.document.pages[0].picture,png);
  assert.deepEqual(first(restored.document.pages[0]),progress(11));
  assert.deepEqual(updateDraft(updated,fresh,true),updated);
});

test("追加前先核验旧进度，已删演示的保存点不能套到新增的相同演示上",()=>{
  const t=summarizedThread();
  mark(t.messages[1],0,progress(12));
  const saved={...collectPages(t,day,1,true),id:"edited",text:"手写正文，已移除核心演示"};
  for(const freshPoint of [undefined,progress(40)]){
    if(freshPoint) mark(t.messages[3],0,freshPoint);
    const updated=updateDraft(saved,collectPages(t,day,3),true);
    const restored=decodeNote(encodeNote(updated),day);
    assert.deepEqual(restored.document.demoProgress.find(p=>p.slot===0)?.value,freshPoint);
    assert.deepEqual(first(restored.document.pages[0]),progress(12));
  }
});

test("追加后超过一页的 32 个保存点时保留原有进度，新增演示原文不截断",()=>{
  const t=summarizedThread();
  t.messages[1].text=Array(32).fill(app).join("\n\n");
  for(let i=0;i<32;i++) mark(t.messages[1],i,progress(i+1));
  const saved={...collectPages(t,day,1,true),id:"full"};
  const updated=updateDraft(saved,collectPages(t,day,3),true);
  const restored=decodeNote(encodeNote(updated),day);
  assert.equal(parseBody(restored.text).clips.length,34);
  assert.deepEqual(restored.document.demoProgress,saved.document.demoProgress);
});

test("旧版补充整理只在导出副本中接续可核对的原布局，拒绝改过前文、标记不符或导入布局失配",()=>{
  const t=summarizedThread();
  mark(t.messages[1],0,progress(17));
  const saved={...collectPages(t,day,1,true),id:"legacy"};
  const prefix=packLayout([{id:"a",lane:0,source:"旧批注"},{id:"b",lane:1,source:app}],[1.2,0.8]);
  saved.document.layout=prefix.layout;
  saved.text=prefix.text+"\n\n## 补充整理\n\n旧版追加\n\n"+steps;
  const before=structuredClone(saved);
  const data=encodeNote(saved);
  assert.equal(encodeNote(saved),data);
  assert.deepEqual(saved,before);
  const copy=decodeNote(data,day);
  assert.equal(copy.text,saved.text);
  assert.deepEqual(copy.document.layout.widths,[1.2,0.8]);
  const cells=unpackLayout(copy.text,copy.document.layout);
  assert.deepEqual(cells.map(c=>[c.lane,c.source]),[[0,"旧批注"],[1,app],[1,"## 补充整理"],[1,"旧版追加"],[1,steps]]);
  assert.deepEqual(copy.document.demoProgress.map(p=>p.value),[progress(17)]);
  for(const text of [saved.text.replace("旧批注","新批注"),saved.text.replace("补充整理","其他内容")]){
    assert.throws(()=>encodeNote({...saved,text}));
  }
  assert.throws(()=>encodeNote({...saved,source:undefined}));
  const invalid=JSON.parse(data);
  invalid.layout=prefix.layout;
  assert.throws(()=>decodeNote(JSON.stringify(invalid),day));
});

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
