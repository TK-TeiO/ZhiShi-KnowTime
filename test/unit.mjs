import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Shared with the public index check. Only direct children of test/unit qualify.
export const isUnitTest = path => /^test\/unit\/[A-Za-z0-9][A-Za-z0-9_-]*\.test\.mjs$/.test(path);

export function unitFiles(entries) {
  const files = [];
  for (const entry of entries) {
    if (entry.isFile() && !entry.name.endsWith(".mjs")) continue;
    const path = "test/unit/" + entry.name;
    if (!entry.isFile() || !isUnitTest(path))
      throw Error("单元测试目录仅支持平铺的 <名称>.test.mjs 文件，请检查目录与文件名");
    files.push(path);
  }
  if (!files.length) throw Error("test/unit 中没有发现单元测试");
  return files.sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = unitFiles(readdirSync(new URL("./unit/", import.meta.url), { withFileTypes: true }));
  console.log("单元测试文件数 " + files.length);
  const run = spawnSync(process.execPath, [
    "--experimental-strip-types", "--test", "--test-reporter=tap", ...files
  ], { cwd: new URL("../", import.meta.url), stdio: "inherit", windowsHide: true });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
}
