import test from "node:test";
import {addSubject,annualId,subjectOf,subjectYears} from "../../src/pastSubject.ts";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {readAnswerLines} from "../../src/pastAnswers.ts";

test("速查表按题分开多选答案，缺行或多行均拒绝",()=>{
  const rows=[{str:"标题",hasEOL:true},{str:"答案 A ",hasEOL:false},{type:"beginMarkedContent"},{str:"BC D",hasEOL:true}];
  assert.deepEqual(readAnswerLines(rows,"121"),["A","BC","D"]);
  for(const widths of ["111","2111","1012"])assert.deepEqual(readAnswerLines(rows,widths),[]);
});

test("六科按年度连续收录，题图区域与客观题答案数量一致",()=>{
  const load=name=>JSON.parse(readFileSync(new URL("../../src/"+name+".json",import.meta.url),"utf8"));
  const map=load("pastPaperMap"),assets=load("pastPaperSources");
  const first={english1:2000,english2:2010,math1:1987,math2:1987,politics:2003,cs408:2009};
  let total=0;
  for(const [subject,start] of Object.entries(first)){
    for(const role of ["answers","questions"])assert.equal(Object.keys(assets).filter(f=>f.startsWith("all-"+subject+"-"+role)).length,1);
    for(let y=start;y<=2027;y++){
      const key=subject+"-"+y,layout=map[key];total++;
      assert.ok(layout?.answers.length&&layout.items.length,key);
      assert.match(layout.widths,subject==="politics"&&y<=2004?/^[1-5]+$/:/^[1-4]+$/);
      let count=0;
      for(const [number,topic,regions,size,points] of layout.items){
        assert.ok(number&&topic&&regions.length&&Number.isInteger(size)&&size>=0&&Number.isInteger(points*2),key);
        for(const [page,start,end] of regions)assert.ok(page>0&&start>=0&&end>start,key);
        count+=size;
      }
      assert.equal(count,layout.widths.length,key);
    }
  }
  assert.equal(Object.keys(map).length,total);
  assert.ok(assets["2027-408.zip"]&&assets["2027-math-politics-english.zip"]);
});

test("补齐整科不替换旧年份、草稿、模拟和其他科目的同年试卷",()=>{
  const make=(s,y)=>({id:annualId(s,y),title:s,year:String(y)});
  const old=make("math2",2025),other=make("math1",2026),next=make("math2",2026);
  old.previous={edition:1};
  const current=[old,other],free=()=>false;
  assert.equal(subjectOf({id:"upstream-math1-2026-copy"}),"");
  assert.deepEqual(subjectYears("math2",[2026,2025],current),[2026]);
  const installed=addSubject(current,[next],free);
  assert.equal(installed[1],old);
  assert.deepEqual(subjectYears("math2",[2026,2025],installed),[]);
  assert.throws(()=>addSubject(current,[next,old],free),/变化/);
  assert.throws(()=>addSubject(current,[next,next],free),/变化/);
  assert.throws(()=>addSubject([], [other,next],free),/变化/);
  assert.throws(()=>addSubject(current,[next],id=>id===next.id),/草稿/);
  assert.deepEqual(current,[old,other]);
});
