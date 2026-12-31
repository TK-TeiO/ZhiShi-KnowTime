import {test} from "node:test";
import assert from "node:assert/strict";
import {blank} from "../../src/model.ts";
import {newKnowledgeNote} from "../../src/noteTree.ts";
import {photoBlock} from "../../src/richBlocks.ts";
import {sharePlan,shareNote,draftText,parseTemplate,templateFile,templatePatch,verifyTemplateImages} from "../../src/sharedTemplates.ts";

const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const wrap=t=>parseTemplate(templateFile(t));
const item=(id,parent,name,target=45)=>({id,parent,name,target,due:"2099-09-28",done:true});
const all=[item("p","", "虚构计划"),item("a","p","图论"),item("b","a","遍历"),item("c","p","排序"),item("secret","","其他计划")];
const branch=sharePlan(all,all[0],all[0].name);
const note=newKnowledgeNote("2099-09-27","私人目录");
note.id="private-note-id";
note.source={threadId:"private-thread",messageIndex:7};
note.text="虚构例题\n\n$O(n)$";
note.document.title="复杂度";
note.document.tags=["个人信息"];
note.document.pages=[{question:"未分享问题",answer:"未分享回复",picture:png}];

test("计划按任务树导出，不传其他计划、截止日期、完成进度或记录",()=>{
  const t=wrap(branch);
  assert.deepEqual(t.rows.map(r=>r.level),[0,1,0]);
  assert.deepEqual(Object.keys(t.rows[0]).sort(),["level","name","target"]);
  assert.doesNotMatch(templateFile(branch),/secret|其他计划|due|2099|done|parent|"id"/);
  assert.deepEqual(sharePlan(all,all[1],"专题").rows,[{name:"遍历",target:45,level:0}]);
  const d={...blank(),items:all};
  const patch=templatePatch(d,t),newItems=patch.items.slice(all.length);
  assert.deepEqual(Object.keys(patch),["items"]);
  assert.equal(newItems[0].name,"虚构计划（副本）");
  assert.equal(newItems[2].parent,newItems[1].id);
  assert.equal(newItems[3].parent,newItems[0].id);
  assert.ok(newItems.every(i=>!i.due&&!i.done&&i.target===45));
  assert.equal(new Set([...newItems,...all].map(i=>i.id)).size,all.length+newItems.length);
});
test("错误层级、越界值、隐藏字段、未知版本及过大的文件均拒绝",()=>{
  for(const changes of [{version:2},{format:"other"},{rows:[{...branch.rows[0],level:1}]},
    {rows:[{...branch.rows[0],target:-1}]},{rows:Array(201).fill(branch.rows[0])},
    {rows:[all[0]]},{rows:[null]},{rows:{}},{logs:[]},{target:1.2},{title:""}]){
    assert.throws(()=>parseTemplate(JSON.stringify({...branch,...changes})));
  }
  assert.throws(()=>parseTemplate("啊".repeat(6_000_000)),/16 MiB/);
  assert.throws(()=>sharePlan([...all,{...all[1],parent:"b"}],all[0],"循环"),/重复/);
});
test("笔记只保留公开版文字、标题和明确所选配图，重复导入不覆盖原稿",async()=>{
  const t=wrap(shareNote(note,"算法讲义",note.text,[]));
  await verifyTemplateImages(t);
  assert.doesNotMatch(templateFile(t),/未分享|私人|private|2099|个人信息|base64/);
  assert.throws(()=>shareNote({...note,document:{...note.document,localOnly:true}},t.title,t.text,[]));
  const img=wrap(shareNote(note,t.title,t.text,[png]));
  const d=blank();
  const first=templatePatch(d,img).notes[0];
  const second=templatePatch({...d,notes:[first]},img).notes[0];
  assert.notEqual(first.id,second.id);
  assert.notEqual(first.document.title,second.document.title);
  assert.equal(first.document.section,"共享笔记");
  assert.equal(first.source,undefined);
  assert.deepEqual(Object.values(first.document.assets),[png]);
  assert.notDeepEqual(Object.keys(first.document.assets),Object.keys(second.document.assets));
  assert.equal(d.notes.length,0);
  await assert.rejects(()=>verifyTemplateImages({...img,pictures:[png.slice(0,80)]}),/配图/);
});
test("分享副本不携带原始图片 ID、互动代码和可识别的口令",()=>{
  const id=crypto.randomUUID();
  const text=draftText(["笔记",photoBlock({id,width:50,position:0,alt:"",caption:"配图"}),"~~~zhishi-app\nhidden-data\n~~~"].join("\n\n"));
  assert.ok(!text.includes(id));
  assert.doesNotMatch(text,/hidden-data|zhishi-app/);
  for(const raw of ["password="+"x".repeat(18),"file:///test","![外链](https://example.com/image.png)","~~~zhishi-app\n{}\n~~~"]){
    assert.throws(()=>shareNote(note,"笔记",raw,[]));
  }
  assert.throws(()=>parseTemplate(JSON.stringify({...shareNote(note,"标题",text,[]),source:note.source})));
});
