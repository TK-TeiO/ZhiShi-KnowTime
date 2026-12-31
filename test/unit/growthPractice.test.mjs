import test from "node:test";
import assert from "node:assert/strict";
import {
  addLesson, cardRevision, currentLesson, lessonKey, practicePassage, practicePassages,
  practicePoints, reconcile, teacherEvidence,
} from "../../src/growth.ts";
import { demoBook, evaluate, practiceCard, promptFor, variantKey } from "../../src/teaching.ts";

const day="2026-10-20";
function fixture(){
  const d=demoBook(day);
  d.reviewCards=[];
  d.growth[0].lessons=[];
  const n={id:"n",kind:"知识笔记",day,text:"虚构的三只纸船。\n\n无关段落",
    document:{version:1,title:"不发送的标题",section:"文具",tags:["其他标签"],
      pages:[{question:"另一道题",answer:"另一页回答",picture:"私有图片"}]}};
  d.notes=[n,{...n,id:"other",text:"其他笔记"}];
  const p=practicePassages(d,n.id)[0];
  const l={id:"first",cardId:"",passage:p.ref,revision:p.ref.version,day,lookId:"kimi-q",
    task:d.book,summary:"再试一次",source:"自己核对",outcome:"待练习",retry:true};
  return {d,n,p,l};
}

test("只取指定篇，按选段和本轮发言白名单组装，不附元数据、自评、历史或图片",()=>{
  const {d,n,p}=fixture();
  assert.equal(p.text,"虚构的三只纸船。");
  assert.ok(practicePassages(d,n.id).every(row=>row.ref.noteId===n.id));
  assert.deepEqual(practicePassages(d,""),[]);
  const card={...practiceCard(p),attempts:5,grade:"忘了",answer:"旧答案"};
  const prompt=promptFor(card,"讲原理",[{role:"我",text:"三只",extra:"其他笔记"}],true);
  assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)),{选段:p.text,本轮:[{role:"我",text:"三只"}]});
  assert.doesNotMatch(prompt,/无关段落|私有图片|另一道题|旧答案|其他笔记|不发送的标题|其他标签/);
  for(const document of [{...n.document,localOnly:true},{...n.document,pages:[{excerpt:{}}]}]){
    const local={...d,notes:[{...n,document}]};
    assert.deepEqual(practicePassages(local,n.id),[]);
    assert.equal(practicePassage(local,p.ref),undefined);
  }
});

test("无卡小结可保存，无原文或授勋，删除笔记清理，修订后只留旧记录",()=>{
  const {d,n,p,l}=fixture();
  const card=practiceCard(p);
  const g=addLesson(d.growth[0],l,card);
  assert.equal(g.lessons.length,1);
  assert.equal(addLesson(g,l,card),g);
  assert.doesNotMatch(JSON.stringify(g),/三只纸船/);
  assert.equal(currentLesson(d,l),true);
  assert.equal(teacherEvidence(g,card),undefined);
  d.growth=[g];
  assert.deepEqual(reconcile(d,day)[0].lessons,[l]);
  assert.deepEqual(d.reviewCards,[]);
  d.notes=[{...n,text:"改成四只"}];
  assert.equal(currentLesson(d,l),false);
  assert.deepEqual(reconcile(d,day)[0].lessons,[l]);
  d.notes=[];
  assert.deepEqual(reconcile(d,day)[0].lessons,[]);
});

test("仅本人标记，同书同材料同版本后续独立新变式才突破，可重新标记或删除",()=>{
  const {d,l,p}=fixture();
  const points=(...lessons)=>practicePoints({...d.growth[0],lessons});
  const ai={...l,id:"second",source:"AI 陪练",retry:undefined,outcome:"借助提示"};
  assert.deepEqual(points(ai),[]);
  const success={...ai,id:"third",outcome:"独立变式",variantKey:variantKey("还有几只？")};
  assert.equal(points(success,l)[0].success,success);
  assert.equal(points(l,success)[0].success,undefined);
  assert.equal(points(ai,l)[0].success,undefined);
  assert.equal(points({...ai,retry:true},success,l)[0].success,undefined);
  for(const change of [{version:"new"},{noteId:"other"},{page:9},{block:"other"}]){
    const other={...success,passage:{...p.ref,...change}};
    assert.notEqual(lessonKey(other),lessonKey(l));
    assert.equal(points(other,l)[0].success,undefined);
  }
  assert.deepEqual(points(success),[]);
  const input={mode:"做变式",source:"自己核对",answerCount:1,hinted:false,confirmed:true,
    reason:"",question:p.text,variant:"还有 几只!",previous:[success]};
  assert.equal(evaluate(input),"待练习");
  assert.equal(evaluate({...input,variant:"有几只蓝船？"}),"独立变式");
});

test("卡片继续按题面版本区分，旧记录无标记时不生成薄弱点",()=>{
  const d=demoBook(day),g=d.growth[0],card=d.reviewCards[0];
  assert.deepEqual(practicePoints(g),[]);
  const l={...g.lessons[0],retry:true};
  assert.equal(currentLesson(d,l),true);
  d.reviewCards=[{...card,question:"新版问题"}];
  assert.equal(currentLesson(d,l),false);
  const success={...l,id:"new",retry:false,revision:cardRevision(d.reviewCards[0]),variant:"新题",outcome:"独立变式"};
  assert.equal(practicePoints({...g,lessons:[success,l]})[0].success,undefined);
});
