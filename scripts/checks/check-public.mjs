// Inspect the exact Git index, including previously tracked files. Never print matches.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { isPose, verifyPoses } from "./check-assets.mjs";
import { isUnitTest } from "../../test/unit.mjs";
const poses = new Map();

const git = (...args) =>
  execFileSync("git", args, { maxBuffer: 32 * 1024 * 1024 });
const approved = new Set([
  ".gitattributes",
  ".gitignore",
  "LICENSE",
  "README.md",
  "RELEASE.md",
  ".github/ISSUE_TEMPLATE/experience.md",
  ".github/ISSUE_TEMPLATE/materials.md",
  "community/schema.ts",
  "community/catalog.json",
  "community/catalog.mjs",
  "community/README.md",
  "community/submissions/README.md",
  "test/integration/resources.mjs",
  "test/integration/study-online.mjs",
  "test/integration/review-switch.mjs",
  "test/integration/bank-trend.mjs",
  "test/integration/mastery.mjs",
  "test/integration/practice-insight.mjs",
  "test/integration/live-scenes.mjs",
  "test/integration/personal-coach.mjs",
  "test/desktop/bank-start.mjs",
  "test/integration/stream-speech.mjs",
  "test/desktop/native-picker.mjs",
  "test/desktop/native-picker.ps1",
  "test/desktop/shelf-copy.mjs",
  "test/desktop/selection-proof.mjs",
  "index.html",
  "test/integration/learning-session.mjs",
  "test/integration/week-fold.mjs",
  "test/integration/lesson-requests.mjs",
  "test/desktop/demo-resume.mjs",
  "test/integration/demo-slider.mjs",
  "test/integration/tag-view.mjs",
  "test/integration/continued-note.mjs",
  "test/integration/service-management.mjs",
  "test/integration/library-evidence.mjs",
  "test/desktop/note-open.mjs",
  "test/desktop/history-import.mjs",
  "test/verify.mjs",
  "test/unit.mjs",
  "test/integration/flow.mjs",
  "test/desktop/desktop.mjs",
  "test/integration/textbook.mjs",
  "test/integration/material-access.mjs",
  "test/integration/banks.mjs",
  "test/integration/past-subject.mjs",
  "test/integration/bank-corrections.mjs",
  "test/integration/study-path.mjs",
  "test/integration/bank-proof.mjs",
  "test/integration/bank-edges.mjs",
  "test/integration/bank-edge-range.mjs",
  "test/integration/bank-numbering.mjs",
  "test/integration/reader-bank.mjs",
  "test/integration/bank-progress.mjs",
  "test/desktop/large-notes.mjs",
  "test/desktop/note-interruption.mjs",
  "test/desktop/offline-retry.mjs",
  "test/desktop/long-retrieval.mjs",
  "test/desktop/retry-passage.mjs",
  "test/desktop/backup-safety.mjs",
  "test/desktop/qwen.mjs",
  "test/integration/dictation.mjs",
  "package.json",
  "package-lock.json",
  "rust-toolchain",
  "tsconfig.json",
  "vite.config.ts",
  "scripts/build/环境.ps1",
  "scripts/build/构建试用版.ps1",
  "scripts/build/update-local.ps1",
  "test/desktop/update-local.ps1",
  "scripts/checks/check-public.mjs",
  "scripts/checks/check-assets.mjs",
  "src/mascots.json",
  "src/pastPaperMap.json",
  "src/pastPaperSources.json",
  ".github/workflows/windows.yml",
  "src-tauri/Cargo.lock",
  "src-tauri/Cargo.toml",
  "src-tauri/build.rs",
  "src-tauri/src/qwen/engine.py",
  "src-tauri/src/qwen/gpu.py",
  "src-tauri/src/qwen/ops.cu",
  "src-tauri/src/qwen/worker.py",
  "src-tauri/src/qwen/packages.json",
  "src-tauri/src/official/answer_archive.rs",
  "src-tauri/src/official/host/capture.rs",
  "src-tauri/tauri.conf.json",
]);
// Only these three reviewed, original learning examples are distributed with source.
// Keep the complete digest so no personal export can replace a demonstration.
const examples = new Map([
  ["resources/plan-7303732cdc79c6ca54bec244.zplan","7303732cdc79c6ca54bec244dd85bdb7a03ff89e0d93ee18e3474c400379171c"],
  ["resources/bank-644a622b3616f03c79ff4984.zqb","644a622b3616f03c79ff49843068e4946d1852c156519618b4861c8c6e45b0cf"],
  ["resources/note-62bc9d7bbdc0ccdc43d0e2b8.znote","62bc9d7bbdc0ccdc43d0e2b86c9569799ff26205b4b194299cf9a33af981a0b1"],
]);
const images = new Map([
  ["docs/images/pizza.svg", "fe61352ce53f0f41d081b6d6f2784ed584ef9e834b88f24af19cec735e276987"],
  // Only the reviewed, fictional examples in the README can be published.
  [
    "docs/images/sorting-note.png",
    "493349e4c12f9e2dd3c0b93e075a05d2a629e80e9edede5abf94165c4b583124",
  ],
  [
    "docs/images/tcp-answer.png",
    "02e5bc13c6bf779f0f84e1b65420930c1a5f60a01affe768e28480aec4723355",
  ],
  [
    "docs/images/note-map.png",
    "760cad99c77316523bf12f6b8e51817f4a88f51415d639efcaebcc15d39343e8",
  ],
  [
    "docs/images/review-cards.png",
    "58ef46795062cfc55a4a883313143914a28ff850934ccf25815b82a46f6060c7",
  ],
  [
    "docs/images/study-timer.png",
    "9aab4a67845120a007735abda9635f5fbea3ccb16a5118088209104b57dc8443",
  ],
  [
    "docs/images/weekly-plan.png",
    "83c97990129e856e15a4ebbe904c4031e5a1efdeebd18055e075e4978260992c",
  ],
  [
    "docs/images/weekly-review.png",
    "7afc5ff832c624ff15dda045b38b9de08d62f7cc75c94eb1906071d4170047e3",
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
    !isUnitTest(file) &&
    !examples.has(file) &&
    !images.has(file) &&
    !isPose(file) &&
    !/^src\/[a-zA-Z0-9_.-]+\.(?:ts|tsx|css)$/.test(file) &&
    !/^src-tauri\/src\/[a-zA-Z0-9_-]+\.rs$/.test(file)
  ) {
    reject(i + 1, "不在公开范围内");
    continue;
  }
  const blob = git("cat-file", "blob", sha);
  if (examples.has(file) && createHash("sha256").update(blob).digest("hex") !== examples.get(file))
    reject(i + 1, "示例资料变动，需要单独检查");
  if (isPose(file)) {
    poses.set(file, blob);
    continue;
  }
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
  for (const [reason, rule] of detectors) {
    // This exact string literal is the provider's documented balance route.
    // Keep checking the entire file for secrets and all other local paths.
    const source = reason === "本地路径" && file === "src-tauri/src/service_info.rs"
      ? text.replace(/"https:\/\/api\.moonshot\.cn\/v1\/users\/me\/balance"/g, '""')
      : text;
    if (rule.test(source)) reject(i + 1, reason);
  }
}
verifyPoses(poses);
if (failures) process.exitCode = 1;
else
  console.log(
    "已核对 " +
      files.length +
      " 个暂存区文件。提交前仍须人工检查变更和提交署名。",
  );
