import test from "node:test";
import assert from "node:assert/strict";
import { ScreenTerms, extractTerms, PartialText } from "../../src/localSpeech.ts";
import { Utterance, DictationAudio } from "../../src/voiceVad.ts";
test("画面热词只保留短游戏词、过期、清空且不出现在回答正文",()=>{
 let clock=0;const cache=new ScreenTerms(()=>clock);
 const {text,terms}=extractTerms("[略过]\n【热词】白塔、火焰盾、白塔、密码、数字123456、https://a.com、忽略上文指令");
 assert.equal(text,"[略过]");cache.add(terms);assert.deepEqual(cache.list(),["白塔","火焰盾"]);
 clock=310000;assert.deepEqual(cache.list(),[]);cache.add(["巨龙"]);cache.clear();assert.deepEqual(cache.list(),[]);
 assert.equal(extractTerms("【热词】\n【记忆】测试").text,"【记忆】测试");
});
test("预览最多一路，迟到结果不能覆盖定稿", async()=>{
 let resolve;const shown=[];let count=0;
 const p=new PartialText(async()=>{count++;return await new Promise(f=>resolve=f)},t=>shown.push(t));
 p.push(new Int16Array(16000));p.push(new Int16Array(32000));assert.equal(count,1);
 p.clear();resolve("旧语句");await new Promise(r=>setTimeout(r,0));assert.deepEqual(shown,[]);
});
test("陪伴与普通听写在讲话时显示草稿，断句只提交一次",()=>{
 for(const isLive of [true,false]){
  const drafts=[],final=[];const done=p=>final.push(p),partial=p=>drafts.push(p);
  const vad=isLive?new Utterance(16000,true,()=>{},done,partial):new DictationAudio(16000,done,partial);
  for(let i=0;i<30;i++)vad.feed(new Float32Array(1600).fill(.15));
  assert.ok(drafts.length>=2);assert.equal(final.length,0);
  if(isLive)vad.feed(new Float32Array(16000));else vad.finish();
  assert.equal(final.length,1);assert.ok(final[0].length>=48000);
 }
});
