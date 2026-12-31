import test from "node:test";
import assert from "node:assert/strict";
import { isUnitTest, unitFiles } from "../unit.mjs";

const file = name => ({ name, isFile: () => true });

test("新增单测按名称稳定排序，与发布检查共用路径规则", () => {
  const files = unitFiles([file("z.test.mjs"), file("a-new.test.mjs"), file("README.md")]);
  assert.deepEqual(files, ["test/unit/a-new.test.mjs", "test/unit/z.test.mjs"]);
  assert.ok(files.every(isUnitTest));
  for (const path of ["test/desktop/a.test.mjs", "test/unit/.env.test.mjs",
    "test/unit/../a.test.mjs", "test/unit/a.test.mjs.bak", "test/unit/a.mjs"])
    assert.equal(isUnitTest(path), false);
});

test("空套件、误命名脚本和子目录不能静默通过", () => {
  assert.throws(() => unitFiles([]), /没有发现/);
  assert.throws(() => unitFiles([file("a.test.mjs"), file("bad.mjs")]), /文件名/);
  assert.throws(() => unitFiles([{ name: "sub", isFile: () => false }]), /目录/);
});
