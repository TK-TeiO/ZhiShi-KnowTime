import type { Message } from "./conversations";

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
