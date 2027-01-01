import test from "node:test";
import assert from "node:assert/strict";
import {scenes,sceneQuestion,segmentRange,addSegment,sceneNote} from "../../src/liveScenes.ts";
import {compileNote} from "../../src/noteIntake.ts";

test("场景限制独立于可编辑提问，自由提问不改原文",()=>{
  assert.equal(sceneQuestion("自由提问","我的问题"),"我的问题");
  assert.match(sceneQuestion("网课整理","推导？"),/公式看不清.*待核对/);
  assert.match(sceneQuestion("视频陪看","讲讲结局"),/不要.*透露后续/);
  assert.match(sceneQuestion("游戏复盘","怎么看"),/正常可见/);
  for(const name of Object.keys(scenes))assert.ok(sceneQuestion(name,"问题").endsWith("问题"));
});
test("使用取样范围而非回答时间，回放片段采用自身时间",()=>{
  assert.equal(segmentRange(1000,4500,30),"0:00–0:03");
  assert.equal(segmentRange(1000,69000,6),"1:02–1:08");
  assert.equal(segmentRange(1000,69000,30,{start:59000,end:62000}),"0:58–1:01");
});
test("片段草稿按顺序追加、阻止重复，笔记仅保存编辑后的文字",()=>{
  const one={scene:"网课整理",text:"第一段",range:"0:01–0:04"};
  const text=addSegment("",one);
  assert.throws(()=>addSegment(text,one));
  const both=addSegment(text,{...one,text:"第二段",range:"1:03–1:06"});
  const note=compileNote(sceneNote(one.scene,"练习",both.replace("第一段","改好的内容")),[],undefined,"fixture","2027-01-02");
  assert.equal(note.document.section,"实时陪伴");
  assert.equal(note.document.localOnly,true);
  const page=note.document.pages[0];
  assert.match(page.answer,/0:01–0:04[\s\S]+改好的内容[\s\S]+1:03–1:06[\s\S]+第二段/);
  assert.equal(page.picture,undefined);
  assert.throws(()=>sceneNote(one.scene,"","正文"));
  assert.throws(()=>sceneNote(one.scene,"标题","密码："+"x".repeat(16)));
  assert.throws(()=>addSegment("字".repeat(20000),one));
  assert.doesNotMatch(addSegment("",{...one,text:"~~~zhishi-app\n内容\n~~~"}),/zhishi-app/);
});
