import {test} from "node:test";
import assert from "node:assert/strict";
import {example} from "../../src/bankImport.ts";
import {catalogEntry,summarizeBank,openIndexed,bankRows,install,problemKey} from "../../src/questionBank.ts";
import {bankSnapshot} from "../../src/bankStorage.ts";

test("题库目录保留练习定位，正文、答案和图片只在打开时提供",()=>{
  const bank=structuredClone(example);
  bank.questions[0].picture="test-picture";
  const summary=summarizeBank(bank);
  assert.equal(catalogEntry(bank.id,summary),summary);
  assert.equal(catalogEntry("other",summary).pending,true);
  assert.equal(catalogEntry(bank.id,{...summary,questions:[{}]}).pending,true);
  assert.deepEqual(bankRows([summary]).map(r=>r.note.id),bankRows([bank]).map(r=>r.note.id));
  for(const field of ["question","picture","answer","hint"])assert.ok(!(field in summary.questions[0]));
  const loaded=openIndexed(summary,structuredClone(bank));
  const q=loaded.questions[0];
  assert.equal(problemKey(loaded,q),summary.questions[0].key);
  q.answer+="修订";
  assert.notEqual(problemKey(loaded,q),summary.questions[0].key);
  assert.throws(()=>openIndexed(summary,{...bank,questions:bank.questions.slice().reverse()}));
  assert.throws(()=>openIndexed(summary,{...bank,edition:bank.edition+1}));
});

test("替换先读取旧版，普通保存只发送引用，题库变动时只附带新内容",()=>{
  const index=summarizeBank(example),banks=[index];
  assert.deepEqual(bankSnapshot(banks,banks,8),{reuseRevision:8});
  const next={...example,edition:example.edition+1};
  assert.throws(()=>install(banks,next),/原题库/);
  const [edited]=install(banks,next,example);
  assert.equal(edited.previous.edition,example.edition);
  const other={...example,id:"second"};
  const {items}=bankSnapshot([edited,other,catalogEntry("third")],[index,other],9);
  assert.equal(items[0].bank,edited);
  assert.deepEqual(items[0].search,edited.questions.map(q=>q.question));
  assert.deepEqual(items.slice(1),[{reuseId:"second"},{reuseId:"third"}]);
});
