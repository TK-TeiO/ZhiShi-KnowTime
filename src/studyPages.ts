import { localKnowledge, normalizeTags } from "./answerKnowledge.ts";
import { suggestFiling } from "./noteFiling.ts";
import type { Entry } from "./model";
import type { Message, Thread } from "./conversations";

export type StudyPage = {
  tags?: string[];
  originId?: string;
  question: string;
  answer: string;
  picture?: string;
  missing?: boolean;
};
export type StudyDocument = {
  tags?: string[];
  points?: string[];
  originIds?: string[];
  version: 1;
  title: string;
  section: string;
  pages: StudyPage[];
  links?: import("./noteLinks").PageLink[];
  // 原始问答按时间排列，前几页只留在本机，不参与本次 AI 提炼。
  summaryOmitted?: number;
};

// 消息对象只在当前运行中持有原图。序列化对话、历史上下文和复盘资料时都不包含缓存。
const pictures = new WeakMap<Message, string>();
export function rememberPicture(message: Message, data: string) {
  if (
    message.imageAttached &&
    /^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(data)
  )
    pictures.set(message, data);
}
export const pictureFor = (m: Message) => pictures.get(m);
export function heading(text: string) {
  return text
    .match(/^\s*#\s+(.+)$/m)?.[1]
    ?.replace(/\*\*/g, "")
    .trim()
    .slice(0, 120);
}
export function collectPages(
  thread: Thread,
  day: string,
  summaryIndex?: number,
  single = false,
): Entry | undefined {
  const summary =
    summaryIndex === undefined ? undefined : thread.messages[summaryIndex];
  if (summaryIndex !== undefined && summary?.role !== "assistant") return;
  const pages: StudyPage[] = [];
  const points = new Set<string>();
  function include(question: Message | undefined, reply: Message, i: number) {
    const picture = question && pictureFor(question);
    const knowledge =
      reply.knowledge ?? localKnowledge(question?.text ?? "", reply.text);
    for (const point of knowledge.points) points.add(point);
    // 旧对话有时间戳时按原始回答构造本地来源，避免重复提炼指令改变同源判断。
    const originId =
      reply.originId ??
      question?.originId ??
      (reply.at === undefined
        ? undefined
        : "legacy:" + JSON.stringify([thread.id, i, reply.at]));
    pages.push({
      question: question?.text || "回答 " + (i + 1),
      answer: reply.text,
      tags: normalizeTags(knowledge.tags),
      ...(originId ? { originId } : {}),
      ...(picture
        ? { picture }
        : question?.imageAttached
          ? { missing: true }
          : {}),
    });
  }
  let summaryOmitted = 0;
  const boundary =
    !single && summary?.action === "note" ? (summary.noteOmitted ?? 0) : 0;
  const end =
    summaryIndex === undefined
      ? thread.messages.length
      : summaryIndex + (single ? 1 : 0);
  let source: Entry["source"], question: Message | undefined;
  for (let i = 0; i < end; i++) {
    const message = thread.messages[i];
    if (message.role === "user") {
      question = message;
      continue;
    }
    if (message.role !== "assistant") continue;
    if (
      (single && i !== summaryIndex) ||
      // 只合并整理指令产生的重复摘要，保留首篇和用户附图的独立错题。
      (!single &&
        message.action === "note" &&
        pages.length > 0 &&
        !question?.imageAttached)
    ) {
      question = undefined;
      continue;
    }
    if (i < boundary) summaryOmitted++;
    include(question, message, i);
    source = { threadId: thread.id, messageIndex: i, at: message.at };
    question = undefined;
  }
  if (
    !single &&
    summary &&
    question &&
    (question.imageAttached || !pages.length)
  ) {
    include(question, summary, summaryIndex!);
  }
  // 核心笔记来自本次整理回答，是否附图只影响原始问答的收录。
  if (summary && summaryIndex !== undefined) {
    source = {
      threadId: thread.id,
      messageIndex: summaryIndex,
      at: summary.at,
    };
  }
  if (!pages.length) return;
  const first = pages[0];
  const title =
    heading(summary?.text || "") ||
    thread.title ||
    first.question.split("\n")[0].slice(0, 64);
  const text =
    summary?.text.replace(/^\s*#\s+[^\n]+\n+/, "").trim() ||
    pages
      .map((p, i) => i + 1 + ". " + p.question.split("\n")[0].slice(0, 90))
      .join("\n");
  const originIds = pages.flatMap((p) => (p.originId ? [p.originId] : []));
  const document: StudyDocument = {
    version: 1,
    title,
    section: "",
    pages,
    tags: normalizeTags(pages.flatMap((p) => p.tags ?? [])),
    points: [...points],
    ...(originIds.length ? { originIds } : {}),
    ...(summaryOmitted ? { summaryOmitted } : {}),
  };
  document.section = suggestFiling(document).section;
  return {
    id: "",
    day,
    kind: "知识笔记",
    text,
    source,
    ...(single ? { question: first.question } : {}),
    document,
  };
}
// 列表只需要首个结果，打开后才遍历其余页面。-1 是核心笔记。
export function* matchingNotePages(
  note: Entry,
  term: string,
): Generator<number> {
  const needle = term.trim().replace(/\s+/g, " ").toLowerCase();
  if (!needle) return;
  const match = (value?: string) =>
    value?.replace(/\s+/g, " ").toLowerCase().includes(needle);
  const doc = note.document;
  if (
    [note.day, note.question, note.text, doc?.title, doc?.section].some(match)
  )
    yield -1;
  if (!doc) return;
  for (const [index, page] of doc.pages.entries()) {
    if (match(page.question) || match(page.answer)) yield index;
  }
}

type Step = {
  label: string;
  detail: string;
  from?: "left" | "right";
  lost?: boolean;
  cells?: string[];
  states?: [string, string];
  meta?: string;
  why?: string;
  status?: string;
};
export type Sequence = {
  title: string;
  left?: string;
  right?: string;
  steps: Step[];
};
export function sequenceFrom(text: string): Sequence | undefined {
  if (text.length > 36000) return;
  try {
    const value = JSON.parse(text);
    const valid = (x: unknown, limit: number) =>
      typeof x === "string" && !!x.trim() && x.length <= limit;
    if (
      !valid(value?.title, 120) ||
      !Array.isArray(value.steps) ||
      value.steps.length < 2 ||
      value.steps.length > 40
    )
      return;
    const pair = value.left !== undefined || value.right !== undefined;
    if (pair && !(valid(value.left, 48) && valid(value.right, 48))) return;
    for (const step of value.steps) {
      if (!valid(step?.label, 100) || !valid(step.detail, 650)) return;
      if (
        pair ? !["left", "right"].includes(step.from) : step.from !== undefined
      )
        return;
      if (
        step.cells !== undefined &&
        (!Array.isArray(step.cells) ||
          step.cells.length > 8 ||
          !step.cells.every((c: unknown) => valid(c, 48)))
      )
        return;
      if (
        step.states !== undefined &&
        (!pair ||
          !Array.isArray(step.states) ||
          step.states.length !== 2 ||
          !step.states.every((v: unknown) => valid(v, 40)))
      )
        return;
      if (step.meta !== undefined && !valid(step.meta, 100)) return;
      if (step.why !== undefined && !valid(step.why, 120)) return;
      if (step.status !== undefined && !valid(step.status, 90)) return;
      if (step.lost !== undefined && typeof step.lost !== "boolean") return;
    }
    return value;
  } catch {
    return;
  }
}
