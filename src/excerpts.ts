import type { Entry } from "./model";
import type { Message } from "./conversations";
import type { StudyPage } from "./studyPages";
import { captured } from "./demoProgress.ts";
import { readableNote } from "./noteTree.ts";

export const roles = ["知识", "题目", "解答", "纠正", "演示", "理解", "问答"] as const;
export const origins = ["ChatGPT 官网", "Gemini 官网", "其他网页", "内置问答", "我的理解", "知时 MCP", "本地文件"] as const;
export type Excerpt = {
  source: typeof origins[number];
  role: typeof roles[number];
  url?: string;
  comment?: string;
  imageAfter?: boolean;
  series?: string;
};
export type Piece = StudyPage & { privateRound?: boolean; excerpt: Excerpt; key: string; checked: boolean };

// Legacy .zsn flag. Restricts AI retrieval and plaintext export for sync, not the encrypted library.
export function localOnly(note?: Entry) {
  const d = note?.document;
  return !!(d?.localOnly || d?.pages?.some(p => p.excerpt));
}

// Only an explicitly entered public-facing path is kept. Never keep login
// callback routes, userinfo, query parameters, or URL fragments.
export function referenceUrl(input: string) {
  if (!input.trim()) return "";
  try {
    const url = new URL(input);
    if (url.protocol === "https:" && !url.username && !url.password &&
        !url.port && input.length <= 2048 &&
        !/(?:^|\.)(?:auth|accounts|login)\./i.test(url.hostname) &&
        !/\/(?:auth|oauth2?|login|callback|token|reset|verify)(?:\/|$)/i.test(decodeURIComponent(url.pathname))) {
      return url.origin + url.pathname;
    }
  } catch { /* Invalid or malformed escaped URL. */ }
  return "";
}

export function readExcerpt(value: unknown): Excerpt {
  const v = value as Excerpt;
  if (!v || (v.series !== undefined && (typeof v.series !== "string" || !/^[a-f0-9-]{36}$/i.test(v.series))) ||
      (v.imageAfter !== undefined && typeof v.imageAfter !== "boolean") || !origins.includes(v.source) || !roles.includes(v.role) ||
      (v.comment !== undefined && (typeof v.comment !== "string" || v.comment.length > 4000)) ||
      (v.url !== undefined && (typeof v.url !== "string" || !v.url || referenceUrl(v.url) !== v.url)))
    throw Error("摘录信息不完整，请检查笔记文件。");
  return { source: v.source, role: v.role, imageAfter: v.imageAfter, series: v.series, comment: v.comment, url: v.url };
}

export function firstLine(text: string) {
  return text.trim().split("\n")[0]?.replace(/^[#>*\s-]+/, "").replace(/\*\*/g, "").slice(0, 64).trim();
}
export function titleFor(pieces: Piece[]) {
  const p = pieces.find(x => x.checked && x.question) ?? pieces.find(x => x.checked);
  return p ? firstLine(p.question) || firstLine(p.answer) || (p.picture ? "图片摘录" : "我的摘录") : "我的摘录";
}

// Preserve ordinary Markdown. Text copied from a web page is never a trusted
// executable fence, including nested lists, quotes and escaped language names.
export function staticText(raw: string) {
  return raw.replace(/\r\n?/g, "\n").replace(/\u0000/g, "")
    .replace(/(\x60{3,}|~{3,})[ \t]*zhishi-[^\s\x60]*/gi, "$1text")
    .replace(/(https?:\/\/[^\s<>()\[\]"'，。]+)/gi, (_, link: string) =>
      referenceUrl(link) || "〔已省略链接〕")
    .replace(/\]\((?:javascript|data|file|vbscript):[^)\n]*\)/gi,"]")
    .replace(/!\[([^\]]*)\]\([^)\n]*\)/g, "〔待补图 $1〕")
    .trim();
}

export function pieceFor(text: string, source: Excerpt["source"], picture?: string): Piece {
  const answer = staticText(text);
  return {
    key: crypto.randomUUID(), checked: true, question: "", answer, picture,
    missing: !picture && answer.includes("〔待补图") || undefined,
    excerpt: { source, role: source === "我的理解" ? "理解" : "知识" },
  };
}

export function roundPieces(messages: Message[], picture: (m: Message) => string | undefined, index?: number) {
  const pieces: Piece[] = [];
  let prior: Message | undefined;
  messages.forEach((m, i) => {
    if (m.role === "user") prior = m;
    if (m.role !== "assistant") return;
    if (m.text.trim() && (index === undefined || i === index)) {
      const img = prior && picture(prior);
      const demoProgress = captured(m);
      pieces.push({
        ...pieceFor("", "内置问答"), answer: m.text,
        ...(demoProgress && {demoProgress}),
        privateRound: !!(prior?.viaNotes || m.evidence),
        question: prior?.text.trim() || "内置回答", picture: img,
        missing: (prior?.imageAttached && !img) || undefined,
        excerpt: { source: "内置问答", role: "解答" },
      });
    }
    prior = undefined;
  });
  return pieces;
}

export function samePiece(a: Piece, b: Piece) {
  return !(a.missing && !a.answer) && a.excerpt.source === b.excerpt.source &&
    a.answer === b.answer && a.picture === b.picture && a.question === b.question;
}

export function collectExcerpts(pieces: Piece[], target: Entry | undefined, id: string, day: string, title: string) {
  const selected = pieces.filter(p => p.checked);
  if (!selected.length) throw Error("请至少勾选一条摘录。");
  const base = target ? readableNote(target) : readableNote({
    kind: "知识笔记", id, day, text: "",
  });
  const series = crypto.randomUUID();
  const pages = selected.map(p => {
    const url = referenceUrl(p.excerpt.url || "");
    if (p.excerpt.url?.trim() && !url) throw Error("来源请填写有效的 HTTPS 页面地址，或留空。");
    return {
      question: p.question.trim() || firstLine(p.answer) || (p.picture ? "图片摘录" : "待补图"),
      answer: p.answer.trim() || (p.picture ? "见原图" : "待补图"),
      ...(p.demoProgress && {demoProgress: p.demoProgress}),
      picture: p.picture, missing: !p.picture && p.missing || undefined,
      excerpt: readExcerpt({ ...p.excerpt, series: p.excerpt.role === "演示" && p.picture ? series : undefined, url: url || undefined, comment: p.excerpt.comment?.trim() || undefined }),
    };
  });
  return {
    ...base,
    document: {
      ...base.document, localOnly: true as const,
      title: target ? base.document.title : (title.trim() || titleFor(selected)).slice(0,120),
      section: target ? base.document.section : "摘录",
      pages: [...base.document.pages, ...pages],
    },
  };
}
