import {test} from "node:test";
import assert from "node:assert/strict";
import {clip,lookup,passages,retrieve} from "../../src/knowledgeBase.ts";
import {prepareLibraryQuestion,sentPreview} from "../../src/libraryEvidence.ts";

const entry=(text="第一段。\n\n第二段。")=>({
  id:"n1",day:"2026-06-07",kind:"知识笔记",text,
  document:{title:"复习资料",section:"学习/高数",version:1,tags:["高数"],
    pages:[{question:"条件在这里",answer:"计算例子",tags:["条件一"]},
      {question:"另一个问题",answer:"另一个结论",tags:["条件二"]}]}});
const ask=(note,rows,scope={})=>prepareLibraryQuestion([note],"请根据笔记解答",rows,true,scope);

test("本次只发已选的字句，引用编号遵循预览顺序，不发其他页和文档属性",()=>{
  const note=entry();
  const [a,b]=passages(note);
  const sent=ask(note,[b,a],{section:"学习"});
  assert.notEqual(typeof sent,"string");
  assert.deepEqual(sent.evidence,{strict:true,refs:[b.ref,a.ref]});
  assert.ok(sent.plan.prompt.indexOf("第二段。")<sent.plan.prompt.indexOf("第一段。"));
  assert.doesNotMatch(sent.plan.prompt,/计算例子|另一个问题|条件二|学习\/高数/);
  assert.equal(sent.plan.usesMemory,false);
  assert.equal(sentPreview(sent.evidence,0,lookup([note],b.ref)),undefined);
});

test("发出前核对片段的内容、位置、标题、标签、范围、重复和摘录限制",()=>{
  const note=entry();
  const [a,,q]=passages(note);
  for(const [n,rows,scope] of [
    [note,[a,a]], [note,[]], [note,Array(9).fill(a)],
    [note,[a],{section:"学习/政治"}],[note,[q],{tag:"条件二"}],[note,[q],{note:"其他"}],
    [note,[{...a,text:"没有选过的内容"}]],[note,[{...a,part:"换位置"}]],
    [note,[{...a,section:"换分区"}]],[note,[{...a,title:"换标题"}]],
    [note,[{...a,clipAt:Infinity}]],[{...note,text:"原文已改"},[a]],
    [{...note,document:{...note.document,localOnly:true}},[a]],
    [{...note,document:{...note.document,pages:[{question:"题",answer:"摘录",excerpt:{}}]}},[a]],
  ])assert.equal(typeof ask(n,rows,scope),"string");
  assert.notEqual(typeof ask(note,[q],{tag:"条件一"}),"string");
});

test("发送长段只记位置，含全角字、表情和省略号的首中尾节选都能回看，变更或缺失时不猜",()=>{
  const note=entry("…起点标记"+"中英😊".repeat(360)+"运算标记"+"等".repeat(1100)+"末尾标记…");
  for(const term of ["起点标记","运算标记","末尾标记"]){
    const p=retrieve([note],term).find(p=>p.text.includes(term));
    assert.ok(p);
    const {evidence}=ask(note,[p]);
    assert.doesNotMatch(JSON.stringify(evidence),/运算标记|末尾标记|起点标记/);
    assert.equal(sentPreview(evidence,0,lookup([note],p.ref)),p.text);
    assert.equal(sentPreview(evidence,0,lookup([{...note,text:note.text+"变更"}],p.ref)),undefined);
    assert.equal(sentPreview(evidence,0,lookup([],p.ref)),undefined);
    assert.equal(sentPreview({...evidence,excerpts:[{start:0,length:1500}]},0,lookup([note],p.ref)),undefined);
    assert.equal(sentPreview(evidence,0,lookup([note],passages(note).at(-1).ref)),undefined);
  }
  const edge=entry("a".repeat(640)+"b");
  const row=passages(edge)[0];
  const piece={...row,text:clip(row.text,0)};
  const {evidence}=ask(edge,[piece]);
  assert.equal(sentPreview(evidence,0,lookup([edge],piece.ref)),piece.text);
});
