// 在维护者自己的可信检出中运行。只读本地文件，不下载投稿或执行其内容。
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, writeFileSync, unlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { parseCatalog, parseSubmission } from "./schema.ts";
import { bankFile, parseBank } from "../src/questionBank.ts";
import { checkSecrets } from "../src/quickIntake.ts";

const catalog = new URL("catalog.json", import.meta.url);

function read(path, limit) {
  const stats = lstatSync(path);
  if (!stats.isFile() || stats.size > limit) throw Error("请使用大小合规的本地普通文件。");
  return readFileSync(path);
}

function decode(bytes) {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function verify(entry, file) {
  if (file.length !== entry.bytes || createHash("sha256").update(file).digest("hex") !== entry.sha256)
    throw Error("投稿与下载文件的长度或 SHA-256 不符。");
  for (const value of Object.values(entry)) if (typeof value === "string") checkSecrets(value);
  const raw = decode(file);
  let canonical;
  if (entry.kind === "bank") {
    const bank = parseBank(raw);
    if (entry.title !== bank.title) throw Error("题库标题与投稿不符。");
    canonical = bankFile(bank);
    for (const q of bank.questions) {
      for (const [key, value] of Object.entries(q))
        if (key !== "picture" && typeof value === "string") checkSecrets(value);
    }
    for (const value of [bank.id, bank.title, bank.author, bank.revisionNote]) if (value) checkSecrets(value);
  } else {
    const { parseTemplate, templateFile } = await import("../src/sharedTemplates.ts");
    const t = parseTemplate(raw);
    if (entry.kind !== t.kind || entry.title !== t.title) throw Error("资料类型或标题与投稿不符。");
    canonical = templateFile(t);
    if (t.kind === "note") checkSecrets(t.text);
    else for (const row of t.rows) checkSecrets(row.name);
  }
  if (!isDeepStrictEqual(JSON.parse(raw), JSON.parse(canonical)))
    throw Error("文件含非分享字段或格式已改变，请用知时重新导出。");
}

export function revise(current, change) {
  const items = parseCatalog(current);
  if (typeof change === "string") {
    const index = items.findIndex(item => item.sha256 === change);
    if (index < 0) throw Error("未找到要下架的完整 SHA-256，目录未改。");
    items.splice(index, 1);
  } else {
    items.push(change);
  }
  const next = JSON.stringify({ format: "zhishi-catalog", version: 1, items }, null, 2) + "\n";
  parseCatalog(next);
  return next;
}

function save(current, next) {
  const temp = new URL(".catalog-" + randomUUID() + ".tmp", catalog);
  writeFileSync(temp, next, { flag: "wx" });
  try {
    if (!read(catalog, 2 * 1024 * 1024).equals(current)) throw Error("目录已变动，请重试。");
    renameSync(temp, catalog);
  } catch (err) {
    unlinkSync(temp);
    throw err;
  }
}

async function run(args) {
  const [command, input, file] = args;
  const current = read(catalog, 2 * 1024 * 1024);
  const raw = decode(current);
  if (command === "check" && args.length === 1) {
    console.log("目录结构通过，共 " + parseCatalog(raw).length + " 项。");
  } else if (command === "remove" && args.length === 2) {
    save(current, revise(raw, input));
    console.log("本地目录已移除一项。原作者文件和他人已下载的副本不受影响。");
  } else if (["check", "add"].includes(command) && args.length === 3) {
    const entry = parseSubmission(decode(read(input, 16 * 1024)));
    await verify(entry, read(file, 16 * 1024 * 1024));
    const next = revise(raw, entry);
    if (command === "add") save(current, next);
    console.log(command === "add" ? "已录入本地目录，尚未发布。" : "文件及目录校验通过，未写入。请人工复核授权、正文和题图。");
  } else {
    throw Error("用法为 check、check 投稿.json 资料文件、add 投稿.json 资料文件 或 remove 完整SHA256");
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run(process.argv.slice(2)).catch(err => {
    console.error(err.code ? "文件操作失败，请检查路径、编码和权限。" : err.message);
    process.exitCode = 1;
  });
}
