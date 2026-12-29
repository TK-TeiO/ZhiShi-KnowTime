import { fromMarkdown } from "mdast-util-from-markdown";
import { shareCapture } from "./demoProgress.ts";
import type { AnswerMode, Thread, Message } from "./conversations";
import {
  initialView, pageEvent, pageSummary, parseReferences, readPages, simulatePages, validFrames,
  type PageSpec, type PageView, type Policy,
} from "./pageReplacement.ts";

export const imageQuestion = "请读图并讲解这道题。";
export const pageHint =
  '\n若为初始为空、首次装入计缺页的 FIFO 或 LRU 页面置换题，先用文字解释关键原因，再以 ~~~zhishi-ui 单独一行开头，下一行放 {"zhishi":1,"kind":"page-replacement","title":"页面置换","frames":页框数,"references":[按原顺序的整数页号],"algorithms":["FIFO","LRU"]}，末行单独写 ~~~。仅保留题目要求的算法。数字严格取自题目，保留零和重复页，漏读或模糊字段填 null，图文冲突用 confirm 数组列出待确认字段名。具体每步与统计由本机计算，不写程序、逐步表或其他演示。纯概念题不附数据。预装、特殊统计或其他算法仅用文字说明限制。\n';

export function isPageQuestion(q: string) {
  return /页面置换|页置换|换页算法|页框|缺页|物理块/i.test(q) && /FIFO|LRU|先进先出|最近最[久少]未?使用/i.test(q)
    || /FIFO/i.test(q) && /LRU/i.test(q) && /访问|引用串|页面/.test(q);
}

// Match the initial-state clause itself. In “初始为空，访问串为 1,2” the 1 starts the trace.
const otherPolicy = /\bOPT\b|最[佳优]置换|CLOCK|时钟置换|LFU|NRU|二次机会/i;
const preloaded = /预装|预先装入|(?:初始|开始时)(?:时|状态|页框|内存|内容|页面|中|里|的|\s)*(?:非空|不为空|已(?:经)?(?:装入|有)|有\s*页|包含|[:：为是有]\s*(?:页(?:面)?\s*)?[\[【(（]?\s*\d+(?!\d|\s*个?\s*空?页框))/;
const skipFaults = /(?:首次|初次|初始|第一次|空位|空框)[^，。！？\n]{0,10}不(?:计|算)|不(?:计|算|考虑).{0,8}(?:首次|初次|初始|第一次)/;
const conditions = (q: string) => {
  const frames = q.match(/(?<![\d.\-])(\d+)\s*(?:个|块)?\s*空?(?:闲的?)?(?:页框|物理块|物理页框|内存块)/)?.[1]
    ?? q.match(/页框数\s*(?:为|是|=|：|:)?\s*(\d+)/)?.[1];
  const list = q.match(/(?:访问(?:页面)?(?:序列|顺序|串)?|引用串|页面序列|走向)\s*(?:为|是|=|：|:)?\s*[\[（(]?\s*(\d+(?:(?:\s*[,，、;；→]\s*|\s+)\d+)+)(?![\d.\-]|\s*[,，、;；→]\s*[\d\-])/)?.[1];
  const algorithms: Policy[] = [];
  if (/FIFO|先进先出/i.test(q)) algorithms.push("FIFO");
  if (/LRU|最近最[久少]未?使用/i.test(q)) algorithms.push("LRU");
  return { frames: frames ? Number(frames) : undefined, references: list ? parseReferences(list) : undefined, algorithms };
};

function pageFence(spec: PageSpec) {
  return "~~~zhishi-ui\n" + JSON.stringify(spec) + "\n~~~";
}

function pageBlock(raw: string): PageSpec | undefined {
  if (raw.length > 36000 || !raw.includes('"page-replacement"')) return;
  try {
    const data = JSON.parse(raw);
    return readPages(data);
  } catch { return; }
}

// Operate on top-level Markdown fences only. Keep examples inside quotations and normal code intact.
function rewrite(text: string, visit: (spec: PageSpec) => string | undefined) {
  let start = 0, result = "";
  for (const node of fromMarkdown(text).children) {
    if (node.type !== "code" || !["zhishi-ui","json",""].includes(node.lang?.toLowerCase() ?? "")) continue;
    const a = node.position?.start.offset, b = node.position?.end.offset;
    if (a == null || b == null) continue;
    const spec = pageBlock(node.value);
    if (!spec) continue;
    const replacement = visit(spec);
    if (replacement === undefined) continue;
    result += text.slice(start, a) + replacement;
    start = b;
  }
  return result + text.slice(start);
}

// Only check explicit step claims and totals. Free-form explanations remain unverified.
function conflicts(text: string, spec: PageSpec) {
  const v = initialView(spec);
  if (!v) return "";
  const warnings = new Set<string>();
  const traces = new Map(spec.algorithms.map(policy => [policy,simulatePages(v,policy)]));
  for (const match of text.matchAll(/\b(FIFO|LRU)\s*(?:共|全程|累计|总计)?\s*缺页(?:次数|数)?\s*(?:为|是|共|[:：])?\s*(\d+)\s*次/gi)) {
    const policy = match[1].toUpperCase() as Policy;
    const end = traces.get(policy)?.at(-1);
    if (end && end.faults !== Number(match[2]))
      warnings.add(policy + " 本机全程缺页 " + end.faults + " 次，与上文不一致。");
  }
  for (const match of text.matchAll(/第\s*(\d+)\s*步[，,:：\s]*(FIFO|LRU)\s*(?:换出|淘汰)(?:了|页面|页|\s)*(\d+)(?![\d.])/gi)) {
    const policy = match[2].toUpperCase() as Policy;
    const step = Number(match[1]);
    if (!spec.algorithms.includes(policy) || !step || step > v.references.length) continue;
    const row = traces.get(policy)![step];
    if (row.out !== Number(match[3]))
      warnings.add("第 " + step + " 步 " + policy + " 本机结果为「" + pageEvent(row) + "」，与上文不一致。");
    if (warnings.size >= 4) break;
  }
  return warnings.size ? "\n\n> 请核对原题。" + [...warnings].join("") : "";
}

export function pageAnswer(q: string, text: string, mode: AnswerMode = "auto", image = false) {
  const targeted = isPageQuestion(q);
  const mentioned = text.includes('"page-replacement"');
  if (!targeted && !mentioned) return text;
  if (mode === "text") return rewrite(text, () => "").trim() || "本轮选择了只讲解，模型只返回了演示数据。";
  const extracted = conditions(q);
  const unsupported = otherPolicy.test(q) || preloaded.test(q) || skipFaults.test(q);
  let found = false;
  function prepare(spec: PageSpec) {
    found = true;
    // Only the local save action can supply a playback position.
    delete spec.view;
    if (unsupported) spec.unsupported = true;
    const check = new Set(spec.confirm);
    if (extracted.frames !== undefined && extracted.frames !== spec.frames) {
      if (spec.frames || !validFrames(extracted.frames)) check.add("frames");
      spec.frames = validFrames(extracted.frames) ? extracted.frames : undefined;
    }
    if (extracted.references && String(extracted.references) !== String(spec.references)) {
      if (spec.references) check.add("references");
      spec.references = extracted.references;
    }
    if (extracted.algorithms.length && !spec.unsupported) spec.algorithms = extracted.algorithms;
    if (check.size) spec.confirm = [...check];
    return pageFence(spec) + conflicts(text, spec);
  }
  const normalized = rewrite(text, prepare);
  if (found || (!targeted && !(image && mentioned)) || /zhishi-(?:steps|app)|"kind"\s*:\s*"(?!page-replacement)/i.test(text)) return normalized;
  if (!extracted.frames && !extracted.references && mode !== "demo" && !image && !unsupported && !mentioned) return text;
  if (!extracted.algorithms.length && image && mentioned) extracted.algorithms = ["FIFO","LRU"];
  const fallback = readPages({ zhishi: 1, kind: "page-replacement", title: "页面置换", ...extracted })!;
  if (mentioned) {
    if (/"ruleVersion"\s*:/.test(text)) return text;
    fallback.confirm = ["frames","references"];
  }
  return text + "\n\n" + prepare(fallback);
}

export type PageViews = Map<string, PageView>;
export function savePageViews(text: string, views?: PageViews) {
  if (!text.includes('"page-replacement"')) return text;
  return rewrite(text, spec => {
    const view = views?.get(JSON.stringify(spec)) ?? initialView(spec);
    if (!view || spec.unsupported) return;
    const summary = pageSummary(spec, view).replaceAll("\n", "  \n> ");
    return pageFence({ ...spec, view }) + "\n\n> **保存时的演算**  \n> " + summary;
  });
}

export function snapshotThread(thread: Thread, views: WeakMap<Message, PageViews>): Thread {
  return { ...thread, messages: thread.messages.map(m => {
    if (m.role !== "assistant") return m;
    const text = savePageViews(m.text, views.get(m));
    if (text === m.text) return m;
    const copy = { ...m, text };
    shareCapture(m, copy);
    return copy;
  }) };
}
