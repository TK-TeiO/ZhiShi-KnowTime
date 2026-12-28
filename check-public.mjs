// Inspect the exact Git index, including previously tracked files. Never print matches.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";

const git = (...args) =>
  execFileSync("git", args, { maxBuffer: 32 * 1024 * 1024 });
const approved = new Set([
  ".gitattributes",
  ".gitignore",
  "LICENSE",
  "README.md",
  "index.html",
  "model.test.mjs",
  "noteSync.test.mjs",
  "petMemory.test.mjs",
  "librarySync.test.mjs",
  "package.json",
  "package-lock.json",
  "rust-toolchain",
  "tsconfig.json",
  "vite.config.ts",
  "环境.ps1",
  "构建试用版.ps1",
  "update-local.ps1",
  "check-public.mjs",
  ".github/workflows/windows.yml",
  "src-tauri/Cargo.lock",
  "src-tauri/Cargo.toml",
  "src-tauri/build.rs",
  "src-tauri/src/official/answer_archive.rs",
  "src-tauri/src/official/host/capture.rs",
  "src-tauri/tauri.conf.json",
]);
const images = new Map([
  [
    "界面预览.png",
    "f71b34dd2b052889fc4b8c178f40b4cea55d2aa1d7dc801c48df6ec2a9677348",
  ],
  [
    "桌宠互动.png",
    "5c55166298e1a771cbc496008656f929da5b15435e3bba8b1cea10dba4235afd",
  ],
  [
    "桌宠预览.png",
    "793f0803c71d4c47f2a4aa1f73f93eced6728e014c7e9f4ad903bcef2ec6090c",
  ],
  [
    "src-tauri/icons/icon.ico",
    "2a1fcab2c76c05b5d77729b3baab51bdf7ed9ea177d7798dd0c774c8f59c27ed",
  ],
]);
const identifiers = [
  process.env.USERPROFILE,
  process.env.USERNAME,
  process.env.COMPUTERNAME,
]
  .filter((x) => x && x.length >= 5)
  .map((x) => x.toLowerCase());
const detectors = [
  [
    "密钥",
    /(?:\bsk-(?:proj-)?[\w-]{16,}|\bgh[pousr]_[\w]{20,}|\bgithub_pat_[\w]{15,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer +[a-z0-9_.-]{24,})/i,
  ],
  [
    "明文授权",
    /(?:password|token|api_?key|secret)["']?\s*[:=]\s*["'][^"'\r\n]{12,}["']/i,
  ],
  [
    "个人联系方式",
    /(?:^|[^\dA-Za-z])1[3-9]\d{9}(?![\dA-Za-z])|(?:^|\W)\d{17}[\dXx]\b|[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i,
  ],
  [
    "个人资料",
    /姓名[：:]|手机号[：:]|住址[：:]|身份证[号：:]|\u7701.{1,10}市.{1,10}[区县].{1,18}路/,
  ],
  [
    "本地路径",
    /(?:[a-z]:[\\/](?:Users|Documents and Settings|Element|document)[\\/]|\/(?:Users|home)\/[^/ ]+\/)/i,
  ],
];
let failures = 0;
function reject(i, reason) {
  console.error(
    "第 " + i + " 个文件未通过检查（" + reason + "），请在本机核对。",
  );
  failures++;
}
const files = git("ls-files", "--stage", "-z")
  .toString()
  .split("\0")
  .filter(Boolean);
for (const [i, row] of files.entries()) {
  const [meta, file] = row.split("\t");
  const [mode, sha, stage] = meta.split(" ");
  if (!/^100(644|755)$/.test(mode) || stage !== "0") {
    reject(i + 1, "链接或未解决的冲突");
    continue;
  }
  if (
    !approved.has(file) &&
    !images.has(file) &&
    !/^src\/[a-zA-Z0-9_.-]+\.(?:ts|tsx|css)$/.test(file) &&
    !/^src-tauri\/src\/[a-zA-Z0-9_-]+\.rs$/.test(file)
  ) {
    reject(i + 1, "不在公开范围内");
    continue;
  }
  const blob = git("cat-file", "blob", sha);
  if (images.has(file)) {
    if (createHash("sha256").update(blob).digest("hex") !== images.get(file))
      reject(i + 1, "图像变动，需要单独检查");
    continue;
  }
  if (blob.includes(0) || blob.length > 2000000) {
    reject(i + 1, "二进制或异常大小");
    continue;
  }
  const text = blob.toString();
  if (
    identifiers.some(
      (id) =>
        text.toLowerCase().includes(id) ||
        basename(file).toLowerCase().includes(id),
    )
  )
    reject(i + 1, "本机身份信息");
  for (const [reason, rule] of detectors)
    if (rule.test(text)) reject(i + 1, reason);
}
if (failures) process.exitCode = 1;
else
  console.log(
    "已核对 " +
      files.length +
      " 个暂存区文件。提交前仍须人工检查变更和提交署名。",
  );
