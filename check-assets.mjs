import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

// 固定 23 套经过人工核对的成品图。经典伙伴由组件绘制。
export const isPose = file => /^src\/mascots\/[a-z0-9-]+-(idle|study|nap|think|happy)\.png$/.test(file);

export function verifyPoses(files) {
  const hash = createHash("sha256");
  for (const file of [...files.keys()].sort()) {
    hash.update(file.slice("src/mascots/".length)).update(files.get(file));
  }
  if (files.size !== 115 || hash.digest("hex") !==
      "2bc367d1639cd2c3e84c2c859c04ad0c3b9d894ae6645eb10a1ec60c52b2a072")
    throw Error("桌宠成品图有变动，需逐张核对后再发布。");
}

if (process.argv.includes("--dist")) {
  const catalog = JSON.parse(readFileSync("src/mascots.json", "utf8"));
  const files = new Map();
  for (const look of catalog) {
    for (const pose of ["idle", "happy", "study", "nap", "think"]) {
      const path = "src/mascots/" + look.id + "-" + pose + ".png";
      if (!isPose(path) || files.has(path)) throw Error("伙伴清单异常");
      files.set(path, readFileSync(path));
    }
  }
  verifyPoses(files);
  const sha = data => createHash("sha256").update(data).digest("hex");
  const required = new Set([...files.values()].map(sha));
  let code = "";
  const png = [];
  for (const name of readdirSync("dist/assets")) {
    const path = "dist/assets/" + name;
    if (name.endsWith(".js")) code += readFileSync(path, "utf8");
    if (!name.endsWith(".png")) continue;
    if (!required.delete(sha(readFileSync(path)))) throw Error("构建含有未审核或重复的图片");
    png.push(name);
  }
  if (required.size || !png.every(name => code.includes(name)) ||
      !["install_voice", "voice_status", "更换伙伴", "qwen-q", "kimi-q"].every(s => code.includes(s)))
    throw Error("构建缺少已审核的桌宠动作图、切换入口或语音安装入口");
  console.log("已核对 24 款桌宠、115 张动作图和语音安装入口。");
}
