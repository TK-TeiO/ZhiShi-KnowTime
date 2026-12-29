import test from "node:test";
import assert from "node:assert/strict";
import { readDiagram, handshake } from "./src/diagramSpec.ts";
import { readNativeSnapshot, maxQuantity, playbackSpeeds } from "./src/nativeDemoState.ts";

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
