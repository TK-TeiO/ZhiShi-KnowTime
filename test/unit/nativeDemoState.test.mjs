import test from "node:test";
import assert from "node:assert/strict";
import { readDiagram, handshake } from "../../src/diagramSpec.ts";
import { readNativeSnapshot, maxQuantity, playbackSpeeds } from "../../src/nativeDemoState.ts";

function diagram(kind, props) {
  const spec = readDiagram("zhishi-ui", JSON.stringify({ zhishi: 1, title: "演示", kind, ...props }));
  assert.ok(spec);
  return spec;
}
function steps(count) {
  return diagram("steps", { steps: Array.from({ length: count }, (_, i) => ({ label: String(i), detail: "演算" })) });
}
const plot = { unit: "秒", labels: ["甲", "乙", "丙"], values: [12, 23, 9] };
const roundTrip = (state, spec) => {
  const restored = readNativeSnapshot(JSON.parse(JSON.stringify(state)), spec);
  assert.deepEqual(restored, state);
  return restored;
};

test("步骤保存步号、倍速和长列表展开状态，始终暂停，短列表不接受越界状态", () => {
  const spec = steps(9);
  const state = { kind: "steps", index: 8, speed: 1.5, expanded: true };
  for (const speed of playbackSpeeds) roundTrip({ ...state, speed }, spec);
  assert.deepEqual(readNativeSnapshot({ ...state, playing: true, text: "不应带入" }, spec), state);
  for (const patch of [{ index: -1 }, { index: 9 }, { index: 1.5 }, { speed: 0 }, { speed: 1.1 },
    { speed: "1" }, { speed: NaN }, { expanded: 1 }]) {
    assert.equal(readNativeSnapshot({ ...state, ...patch }, spec), undefined);
  }
  assert.equal(readNativeSnapshot({ ...state, index: 0 }, steps(8)), undefined);
  roundTrip({ ...state, index: 0, expanded: false }, steps(2));
});

test("TCP 保存重选的初始序号与 ACK 丢失状态，恢复后保留序号回绕", () => {
  const spec = diagram("tcp");
  const state = { kind: "tcp", index: 2, speed: 0.5, client: 0, server: 0xffffffff, loss: true };
  const { client, server, loss, index } = roundTrip(state, spec);
  const step = handshake(client, server, loss).steps[index];
  assert.equal(step.lost, true);
  assert.match(step.meta, /Ack 0$/);
  assert.equal(spec.server, 300);
  for (const patch of [{ client: -1 }, { client: 3.14 }, { server: 0x100000000 }, { server: null },
    { loss: "true" }, { index: 3 }, { speed: Infinity }]) {
    assert.equal(readNativeSnapshot({ ...state, ...patch }, spec), undefined);
  }
});

test("换算只能恢复当前数量滑块允许的整数", () => {
  for (const [base, max] of [[1, 12], [4, 20], [1000, 5000]]) {
    const spec = diagram("scale", { base, unit: "份", items: [{ name: "水", value: 90, unit: "克" }] });
    assert.equal(maxQuantity(base), max);
    for (const qty of [1, base, max]) roundTrip({ kind: "scale", qty }, spec);
    for (const qty of [0, 0.1, 2.2, max + 1, "2", NaN]) {
      assert.equal(readNativeSnapshot({ kind: "scale", qty }, spec), undefined);
    }
  }
});

test("趋势选点、比较排序分别保存，拒绝混用、越界和无效结构", () => {
  const trend = diagram("trend", plot);
  const compare = diagram("compare", plot);
  roundTrip({ kind: "trend", selected: 0 }, trend);
  roundTrip({ kind: "trend", selected: 2 }, trend);
  roundTrip({ kind: "compare", sorted: true }, compare);
  for (const state of [null, false, [], {}, { kind: "compare", sorted: true },
    { kind: "trend", selected: 3 }, { kind: "trend", selected: 0.1 }, { kind: "trend", selected: -1 }]) {
    assert.equal(readNativeSnapshot(state, trend), undefined);
  }
  assert.equal(readNativeSnapshot({ kind: "compare", sorted: "false" }, compare), undefined);
  assert.equal(readNativeSnapshot({ kind: "trend", selected: 2 }, compare), undefined);
  assert.equal(readNativeSnapshot({ kind: "program" }, { kind: "program" }), undefined);
  assert.equal(readNativeSnapshot({ kind: "page-replacement" }, { kind: "page-replacement" }), undefined);
});

import { analyzeFunction, emptyQuiz, quizResult, sortingSteps, submitQuiz, teachingExamples } from "../../src/teachingDemos.ts";
import { validatedProgress, demoSource } from "../../src/demoProgress.ts";

const [quiz, curve, sort] = teachingExamples.map(({spec}) => diagram(spec.kind, spec));
function invalid(spec) {
  assert.equal(readDiagram("zhishi-ui", JSON.stringify({zhishi:1, ...spec})), undefined);
}

test("测验仅接受完整且无歧义的题面和答案", () => {
  const [single,multiple,blank] = quiz.items;
  for (const items of [[], Array(11).fill(single), [null], [{...single,correct:[0,1]}],
    [{...single,options:["甲"]}], [{...single,options:["甲","甲 "]}], [{...multiple,correct:[1,1]}],
    [{...multiple,correct:[]}], [{...multiple,correct:[3]}], [{...multiple,correct:[1.5]}],
    [{...blank,accepted:[" "]}], [{...blank,accepted:[]}], [{...blank,explanation:""}]]) invalid({...quiz,items});
  assert.ok(diagram("quiz", {items:Array(10).fill(single)}));
});

test("交卷前隐藏答案，定位漏答，选择集合全等，填空归一化且不进入保存点", () => {
  const initial = emptyQuiz(quiz);
  assert.equal(submitQuiz(quiz,initial,[]),0);
  assert.doesNotMatch(quizResult(quiz,initial).summary,/参考答案|解析|导数|得分/);
  const ready = {...initial, responses:[[0],[2,0],null]};
  assert.equal(submitQuiz(quiz,ready,["","","　"]),2);
  for (const s of ["４　"," 四 "]) {
    const submitted = roundTrip(submitQuiz(quiz,ready,["","",s]),quiz);
    assert.equal(quizResult(quiz,submitted).score,"得分 3 / 3");
    assert.match(quizResult(quiz,submitted).summary,/参考答案.*4 或 四/);
  }
  for (const choice of [[0],[0,1,2]]) {
    const state = submitQuiz(quiz,{...ready,responses:[[0],choice,null]},["","","虚构输入"]);
    assert.equal(quizResult(quiz,state).score,"得分 1 / 3");
    const progress = validatedProgress([{slot:0,source:demoSource(quiz),value:{...state,text:"虚构输入"}}],[{spec:quiz}]);
    assert.deepEqual(progress[0].value,state);
    assert.doesNotMatch(JSON.stringify(progress),/虚构输入/);
  }
  for (const responses of [[[0],[2],"原文"],[[0],[2,2],false],[[],[0],true],[[3],[2],false],[]])
    assert.equal(readNativeSnapshot({...ready,submitted:true,responses},quiz),undefined);
});

test("函数顶点与切线，重根、无实根、一次、常数和恒零函数", () => {
  const state = roundTrip({kind:curve.kind,a:1,b:-2,c:-3,x:2},curve);
  assert.deepEqual(analyzeFunction(state),{roots:[-1,3],vertex:{x:1,y:-4},y:-3,slope:2,zero:false});
  assert.deepEqual(analyzeFunction({a:.1,b:.2,c:.1,x:-1}).roots,[-1]);
  assert.deepEqual(analyzeFunction({...state,c:2}).roots,[]);
  assert.deepEqual(analyzeFunction({...state,a:0}).roots,[-1.5]);
  for (const c of [0,3]) {
    const result = analyzeFunction({a:0,b:0,c,x:1});
    assert.equal(result.zero,c===0);
    assert.equal(result.slope,0);
    assert.equal(result.vertex,undefined);
  }
  for (const patch of [{a:10.01},{b:-11},{c:"1"},{x:.001}]) {
    invalid({...curve,...patch});
    assert.equal(readNativeSnapshot({...state,...patch},curve),undefined);
  }
});

test("两种排序每步仅比较一次、保留相等元素顺序，重开按输入和步号重算", () => {
  for (const algorithm of ["bubble","insertion"]) {
    const values = [3,1,3,2];
    const frames = sortingSteps(algorithm,values);
    assert.deepEqual(frames.at(-1).cells.map(c => c.origin),[1,3,0,2]);
    assert.equal(frames.at(-1).swaps,3);
    assert.deepEqual(values,[3,1,3,2]);
    frames.forEach((f,index) => {
      assert.equal(f.comparisons,index);
      const state = roundTrip({kind:"sorting",algorithm,values,index}, sort);
      assert.deepEqual(sortingSteps(state.algorithm,state.values)[state.index],f);
    });
    assert.equal(sortingSteps(algorithm,Array(16).fill(2)).length,16);
    assert.equal(sortingSteps(algorithm,Array.from({length:16},(_,i)=>-i)).length,121);
    for (const patch of [{values:[0]},{values:Array(17).fill(1)},{values:[1,1.2]},{values:[0,10000]},{algorithm:"exec"}]) {
      invalid({...sort,...patch});
      assert.equal(readNativeSnapshot({kind:"sorting",algorithm,values,index:0,...patch},sort),undefined);
    }
    assert.equal(readNativeSnapshot({kind:"sorting",algorithm,values,index:frames.length},sort),undefined);
  }
});
