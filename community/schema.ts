// 同一份规则供客户端和维护者工具使用。DNS 与响应正文由桌面下载器单独检查。
const suffix = { bank: ".zqb", plan: ".zplan", note: ".znote" };
export type CatalogEntry = {
  kind: keyof typeof suffix;
  title: string;
  author: string;
  description: string;
  license: string;
  version: string;
  url: string;
  bytes: number;
  sha256: string;
};

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}

function text(value: unknown, label: string, max: number) {
  ensure(typeof value === "string" && value !== "" && value.trim() === value &&
    value.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(value),
    label + "须为 1 至 " + max + " 个字符，请去掉首尾空格、换行和控制字符。");
  return value;
}

export function validateUrl(url: string, extension: string): void {
  text(url, "下载地址", 2048);
  const reason = "请提供公网 HTTPS 的 " + extension + " 文件直链，不含账号、端口、查询参数或片段。";
  ensure(/^https:\/\/[^/@:]+\//i.test(url) && !/[\\\s?#]/u.test(url), reason);
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw Error(reason); }
  const host = parsed.hostname;
  ensure(host.includes(".") && !/(?:\.\d+|\.local|\.localhost|\.internal)$/i.test(host) &&
    host.length <= 253 && host.split(".").every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s)) &&
    parsed.pathname.toLowerCase().endsWith(extension.toLowerCase()), reason);
}

function fields(value: unknown, keys: string[]) {
  ensure(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)),
    "资料字段缺失或含有多余内容，请重新导出。");
  return value as Record<string, unknown>;
}

function entry(value: unknown): CatalogEntry {
  const v = fields(value, ["kind", "title", "author", "description", "license", "version", "url", "bytes", "sha256"]);
  const { kind, bytes, sha256, url } = v;
  ensure(kind === "bank" || kind === "plan" || kind === "note", "仅支持题库、计划书和笔记。");
  ensure(typeof url === "string", "缺少下载地址。");
  validateUrl(url, suffix[kind]);
  ensure(typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes > 0 && bytes <= 16 * 1024 * 1024,
    "资料大小应在 1 字节至 16 MiB 之间。");
  ensure(typeof sha256 === "string" && /^[a-f0-9]{64}$/.test(sha256), "资料的 SHA-256 校验值无效。");
  return {
    kind, title: text(v.title, "标题", 120), author: text(v.author, "作者", 80),
    description: text(v.description, "简介", 500), license: text(v.license, "授权说明", 200),
    version: text(v.version, "版本", 40), url, bytes, sha256,
  };
}

function decode(raw: string, max: number): unknown {
  ensure(raw.length <= max && new TextEncoder().encode(raw).length <= max, "目录或投稿文件过大。");
  try { return JSON.parse(raw.replace(/^\uFEFF/, "")); } catch { throw Error("无法读取 JSON，请核对来源文件。"); }
}

export function parseSubmission(raw: string): CatalogEntry {
  return entry(decode(raw, 16 * 1024));
}

export function parseCatalog(raw: string): CatalogEntry[] {
  const v = fields(decode(raw, 2 * 1024 * 1024), ["format", "version", "items"]);
  ensure(v.format === "zhishi-catalog" && v.version === 1 && Array.isArray(v.items), "不支持此目录格式或版本。");
  ensure(v.items.length <= 1000, "目录最多包含 1000 份资料。");
  const urls = new Set<string>(), hashes = new Set<string>();
  return v.items.map((item, i) => {
    try {
      const result = entry(item);
      const href = new URL(result.url).href;
      ensure(!urls.has(href) && !hashes.has(result.sha256), "下载地址或文件内容重复。");
      urls.add(href);
      hashes.add(result.sha256);
      return result;
    } catch (error) {
      throw Error("目录第 " + (i + 1) + " 项有误。" + (error instanceof Error ? error.message : ""));
    }
  });
}
