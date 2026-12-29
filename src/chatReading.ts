import type { Message } from "./conversations";

export const roundOutline = (pages: {question: string}[]) => pages
  .map((p, i) => i + 1 + ". " + p.question.split("\n")[0].slice(0, 90))
  .join("\n");

export type ReadPosition = {
  count: number;
  top: number;
  anchor?: { index: number; block?: number; offset: number };
  atEnd: boolean;
  followLive?: boolean;
  unseen: boolean;
};

// 只有明确发送、第一次进入或正在等候的回答到达时才定位到新消息。
// 切回后台会话时也比较消息数，不依赖页面一直挂载。
export function readingTarget(
  previous: ReadPosition | undefined,
  count: number,
  lastRole?: string,
) {
  if (!count) return "end";
  if (previous?.count === count) return "restore";
  if (lastRole === "user") return "end";
  if (previous && previous.count < count && !previous.atEnd) return "notify";
  return "answer";
}

// 列表只显示片段，避免渲染标记和数据淹没正文。原始 Markdown 保留在对话和笔记中。
export function diagramAbstract(text: string) {
  return text.replace(
    /(?:~{3}|`{3})[ \t]{0,16}(?:zhishi-(?:steps|ui|app)\b|(?:json)?[ \t]{0,16}\r?\n\s*\{(?=[^{}]{0,1000}"zhishi"\s*:\s*1\b))[\s\S]*/i,
    " 交互演示",
  );
}
function snippet(text: string) {
  return diagramAbstract(text.slice(0, 1200))
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/\*\*|~~|`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 185);
}

export function questionPreview(messages: Message[], index: number) {
  const q = messages[index];
  const a = messages[index + 1];
  return {
    question: snippet(q.text) || (q.imageAttached ? "图片提问" : "提问"),
    answer: a?.role === "assistant" ? snippet(a.text) : "",
  };
}

// 只用于预览，不改动笔记里的原始 Markdown。完整表格和代码留到打开问答时看。
export function roundPreview(question: string, answer: string) {
  const lines = diagramAbstract(answer.slice(0, 2400))
    .split(/^\s*(?:`{3}|~{3})/m, 1)[0]
    .split("\n").map(line => line.trim()).filter(Boolean);
  const useful = lines.find(line =>
    line.length >= 18 && /\p{L}/u.test(line) && !/^(?:#|\||\\|\$|[-:=]+$)/.test(line) &&
    !/^\x60[^\x60]*\x60$/.test(line) &&
    !line.includes("|") && !line.includes("\\frac") && !line.startsWith("!["));
  const title = lines.find(line => /^#{1,6}\s/.test(line));
  return {
    question: snippet(question),
    answer: snippet(useful ?? title ?? lines.find(line => !line.includes("|")) ?? "") ||
      (lines.some(line => line.includes("|")) ? "查看表格和原始解答" : "查看原始解答"),
  };
}
