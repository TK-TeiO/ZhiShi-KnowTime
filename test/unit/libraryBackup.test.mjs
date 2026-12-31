import test from "node:test";
import assert from "node:assert/strict";
import {checkBackupSize, encodeBackup, maxBackupBytes, previewBackup, restoreCopy} from "../../src/libraryBackup.ts";

const day="2026-12-02";
const picture="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
function sample(){
  const ref={noteId:"n",page:-1,block:"1",version:"v"};
  const base={id:"base",name:"虚构练习",parent:"",done:false,target:0,due:""};
  return {
    items:[base,{...base,id:"t",name:"分数",parent:"base"}],book:"base",task:"t",active:null,
    logs:[{id:"l",task:"t",title:"练习",start:20,end:30,bookId:"base",sessionId:"s"}],
    schedule:[{id:"a",task:"t",day,start:120,end:180,weekly:true,skips:[day]}],
    weekTemplates:[{id:"w",name:"复习",entries:[{task:"t",offset:1,start:120,end:180}]}],
    notes:[{id:"n",kind:"知识笔记",day,text:"二分之一",source:{threadId:"h",messageIndex:0},
      document:{version:1,title:"分数",section:"示例",tags:["数学"],originIds:["q"],
        links:[{from:-1,noteId:"n",page:0}],pages:[{question:"一半是多少？",answer:"1/2",picture,originId:"q"}]}}],
    sectionMaps:{"示例":{moved:{n:{x:1,y:1}},added:[["n","m"]]}},
    noteShelf:{stars:["n"],recent:["n"]},filingRules:[{tags:["数学"],section:"示例"}],
    reviewCards:[{id:"c",kind:"知识点",question:"一半",answer:"1/2",why:"均分",source:{ref,start:0,length:4},
      origin:"手工",initial:"一半",due:day,step:1,attempts:1,last:day,grade:"会了"}],
    reviewScans:[{id:"n",version:"v"}],
    growth:[{bookId:"base",goal:"复习",stageKind:"最终阶段",completedStages:[{goal:"第一节",day}],awards:[{kind:"练习册",key:"k",day,lookId:"a",basis:"学习",rule:1}],lessons:[
      {id:"r",cardId:"c",revision:"v",task:"t",day,lookId:"a",source:"自己核对",outcome:"待练习",summary:"重练",passage:{...ref},retry:true}]}],
    chat:{folders:[{id:"f",name:"计划"}],selected:"h",threads:[{id:"h",title:"数学",folder:"f",updated:1,
      messages:[{role:"user",text:"一半是多少？",originId:"q",evidence:{refs:[{...ref}],strict:true}}],bookmarks:[0]}]},
  };
}
test("学习备份 v1：计划、图文、出处、复习、选段练习与对话从内存往返",()=>{
  const original=sample();
  const preview=previewBackup(encodeBackup({...original,active:{task:"t",since:1}}));
  assert.deepEqual(JSON.parse(preview.body),original);
  assert.match(preview.summary,/复习卡 1/);
});
test("学习备份：导出与恢复时分别移除嵌套配置",()=>{
  const secret="DO_NOT_COPY";
  function inject(d){
    Object.assign(d,{model:secret,endpoint:secret,github:{token:secret},librarySync:{token:secret},
      petService:{key:secret},traits:{events:[secret]},memory:secret,liveChoices:secret});
    Object.assign(d.chat.threads[0],{provider:secret,apiModel:secret,chatCodex:{model:secret},glmThinking:true});
    d.chat.threads[0].messages[0].serviceLabel=secret;
    d.chat.threads[0].messages[0].evidence.refs[0].token=secret;
    d.notes[0].document.pages[0].endpoint=secret;
    d.reviewCards[0].source.ref.apiKey=secret;
    d.growth[0].lessons[0].passage.endpoint=secret;
    d.sectionMaps["示例"].moved.n.secret=secret;
    return d;
  }
  const raw=encodeBackup(inject(sample()));
  assert.ok(!raw.includes(secret));
  const file=JSON.parse(raw);
  inject(file.data);
  assert.deepEqual(JSON.parse(previewBackup(JSON.stringify(file)).body),sample());
});
test("学习备份：拒绝过大文件、错误版本、循环任务、畸形卡片和外链题图",()=>{
  assert.throws(()=>checkBackupSize(maxBackupBytes+1));
  assert.throws(()=>previewBackup("{"));
  assert.throws(()=>previewBackup("{}"));
  for(const change of [v=>v.version=2,v=>v.data.items[1].parent="t",v=>v.data.notes.push(v.data.notes[0]),
    v=>v.data.reviewCards[0].source.ref=null,v=>v.data.notes[0].document.pages[0].picture="https://example.invalid/a.png"]){
    const file=JSON.parse(encodeBackup(sample()));
    change(file);
    assert.throws(()=>previewBackup(JSON.stringify(file)));
  }
});
test("学习备份：取消选择或取消确认均不写入",async()=>{
  const body=previewBackup(encodeBackup(sample())).body;
  const forbidden=()=>assert.fail("不应继续");
  await restoreCopy(body,async()=>null,forbidden,forbidden);
  await restoreCopy(body,async()=>"test",async()=>false,forbidden);
  assert.equal(await restoreCopy(body,async()=>"test",async()=>true,async(dir,input)=>{
    assert.equal(input,body);return dir;
  }),"test");
});
