import { retainDemos } from "./noteFormat.ts";
import {uniqueBookRefs,type BookRef} from "./bookRef.ts";
import { captured, type DemoProgress } from "./demoProgress.ts";
import { roundOutline } from "./chatReading.ts";
import { plainProse } from "./noteProse.ts";
import { localKnowledge, normalizeTags } from "./answerKnowledge.ts";
import { markRoundCollection, suggestFiling } from "./noteFiling.ts";
import type { Entry } from "./model";
import {
  buildPrompt,
  contextTurns,
  type Message,
  type Thread,
} from "./conversations.ts";

export type StudyPage = {
  demoProgress?: DemoProgress;
  excerpt?: import('./excerpts').Excerpt;
  layout?: import("./noteLayout").Layout;
  tags?: string[];
  originId?: string;
  question: string;
  answer: string;
  picture?: string;
  missing?: boolean;
};
export type StudyDocument = {
  bookRef?: import("./bookRef").BookRef;
  bookRefs?: import("./bookRef").BookRef[];
  demoProgress?: DemoProgress;
  board?: import('./noteBoard').Board;
  localOnly?: true;
  layout?: import("./noteLayout").Layout;
  assets?: import("./richBlocks").Assets;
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
// 对话不另存图片。只在本地从仍在库中的同一轮问答找回题图。
// 题目相同、来自另一会话、图片有冲突或用户已从笔记中移除时都不猜测。
export function savedPictures(thread: Thread, notes: Entry[]) {
  const found = new Map<Message, string>();
  const wanted = new Map<string, Message>();
  const blocked = new Set<string>();
  for (const m of thread.messages) {
    if (m.role !== "user" || !m.imageAttached || !m.originId) continue;
    if (wanted.has(m.originId)) blocked.add(m.originId);
    wanted.set(m.originId, m);
  }
  if (!wanted.size || !thread.id) return found;
  for (const note of notes) {
    if (!note.id || note.kind !== "知识笔记" || note.source?.threadId !== thread.id ||
        !Array.isArray(note.document?.pages) || note.document.localOnly) continue;
    for (const page of note.document.pages) {
      const id = page.originId;
      if (!id || blocked.has(id) || page.excerpt || page.missing) continue;
      const m = wanted.get(id);
      if (!m || page.question !== m.text) continue;
      const prior = found.get(m);
      if (!page.picture?.startsWith("data:image/png;base64,") || (prior && prior !== page.picture)) {
        blocked.add(id);
        found.delete(m);
      } else found.set(m, page.picture);
    }
  }
  return found;
}
export function heading(text: string) {
  return text
    .match(/^\s*#\s+(.+)$/m)?.[1]
    ?.replace(/\*\*/g, "")
    .trim()
    .slice(0, 120);
}
// 同一套收录规则用于预览、提炼和保存。普通的重复整理只补演示，
// 首篇独立笔记或带原图的新错题仍作为原始问答保留。
function noteRounds(
  messages: Message[],
  end = messages.length,
  single = false,
) {
  const rounds: { question?: Message; reply: Message; index: number }[] = [];
  const priorSummaries: Message[] = [];
  let question: Message | undefined;
  for (let i = 0; i < end; i++) {
    const reply = messages[i];
    if (reply.role === "user") {
      question = reply;
      continue;
    }
    if (reply.role !== "assistant") continue;
    if (single) {
      if (i === end - 1) rounds.push({ question, reply, index: i });
    } else if (
      reply.action === "note" &&
      rounds.length &&
      !question?.imageAttached
    ) {
      priorSummaries.push(reply);
    } else {
      rounds.push({ question, reply, index: i });
    }
    question = undefined;
  }
  return { rounds, priorSummaries, pending: question };
}

export function prepareNoteSummary(messages: Message[], history: boolean, saved?: ReadonlyMap<Message, string>) {
  const { rounds } = noteRounds(messages);
  const question =
    "把本对话整理成笔记。合并重复内容，把追问放到对应的知识点下，采用最终确认的更正。";
  const pictures = rounds.filter(
    (r) => r.question && (pictureFor(r.question) || saved?.get(r.question)),
  ).length;
  const missing =
    rounds.filter((r) => r.question?.imageAttached).length - pictures;
  // 笔记检索仅授权给原问答。只给模型传入可用轮次的文字，附图在保存时本地组装。
  const eligible = rounds.filter(
    (r) => !r.question?.viaNotes && !r.reply.evidence,
  );
  const turns = history
    ? eligible
        .slice()
        .reverse()
        .map(
          ({ question: q, reply }) => contextTurns(q ? [q, reply] : [reply])[0],
        )
    : [];
  const plan = buildPrompt(turns, question, "", history);
  let count = 0,
    sent = 0;
  for (const turn of turns) {
    if (count + turn.count > plan.count) break;
    count += turn.count;
    sent++;
  }
  if (plan.noteOmitted && sent) {
    // 提炼时过滤过的旧摘要也占原始消息位置。将长度边界映回原对话。
    const first = eligible[eligible.length - sent];
    plan.noteOmitted = first.index - (first.question ? 1 : 0);
  }
  return {
    question,
    plan,
    total: rounds.length,
    pictures,
    missing,
    sent,
    privateRounds: rounds.length - eligible.length,
  };
}

// Stable across edits to tags and across repeated saves of one answer.
export function turnOrigin(thread: Thread, index: number, question: Message | undefined, reply: Message) {
  return reply.originId ?? question?.originId ?? (reply.at === undefined
    ? undefined : "legacy:" + JSON.stringify([thread.id, index, reply.at]));
}

export function collectPages(
  thread: Thread,
  day: string,
  summaryIndex?: number,
  single = false,
  saved?: ReadonlyMap<Message, string>,
): Entry | undefined {
  const summary =
    summaryIndex === undefined ? undefined : thread.messages[summaryIndex];
  if (summaryIndex !== undefined && summary?.role !== "assistant") return;
  const pages: StudyPage[] = [];
  const references:BookRef[]=[];
  const points = new Set<string>();
  function include(question: Message | undefined, reply: Message, i: number) {
    if(question?.bookRefs)references.push(...question.bookRefs);
    const picture = question && (pictureFor(question) ?? saved?.get(question));
    const knowledge =
      reply.knowledge ?? localKnowledge(question?.text ?? "", reply.text);
    for (const point of knowledge.points) points.add(point);
    // 旧对话有时间戳时按原始回答构造本地来源，避免重复提炼指令改变同源判断。
    const originId = turnOrigin(thread, i, question, reply);
    const demoProgress = captured(reply);
    pages.push({
      question: question?.text || "回答 " + (i + 1),
      answer: reply.text,
      ...(demoProgress && {demoProgress}),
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
  const {
    rounds,
    priorSummaries,
    pending: question,
  } = noteRounds(thread.messages, end, single);
  let source: Entry["source"];
  for (const { question: original, reply, index: i } of rounds) {
    if (i < boundary) summaryOmitted++;
    include(original, reply, i);
    source = { threadId: thread.id, messageIndex: i, at: reply.at };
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
  const core =
    summary?.text.replace(/^\s*#\s+[^\n]+\n+/, "").trim() ||
    roundOutline(pages);
  const originIds = pages.flatMap((p) => (p.originId ? [p.originId] : []));
  const {text, demoProgress} = retainDemos(
    core, pages,
    priorSummaries.map(m => ({text: m.text, demoProgress: captured(m)})),
    summary && captured(summary),
  );
  const document: StudyDocument = {
    version: 1,
    ...(references.length?{bookRefs:uniqueBookRefs(references)}:{}),
    ...(demoProgress && {demoProgress}),
    title,
    section: "",
    pages,
    tags: normalizeTags(pages.flatMap((p) => p.tags ?? [])),
    points: [...points],
    ...(originIds.length ? { originIds } : {}),
    ...(summaryOmitted ? { summaryOmitted } : {}),
  };
  document.section = suggestFiling(document).section;
  const draft: Entry = {
    id: "",
    day,
    kind: "知识笔记",
    text,
    source,
    ...(single ? { question: first.question } : {}),
    document,
  };
  if (!summary && !single) markRoundCollection(draft);
  return draft;
}
// 列表只需要首个结果，打开后才遍历其余页面。-1 是核心笔记。
export function* matchingNotePages(
  note: Entry,
  term: string,
): Generator<number> {
  const needle = term.trim().replace(/\s+/g, " ").toLowerCase();
  if (!needle) return;
  const match = (value?: string) =>
    !!value && plainProse(value).replace(/\s+/g, " ").toLowerCase().includes(needle);
  const doc = note.document;
  if (
    [note.day, note.question, note.text, doc?.title, doc?.section].some(match) || doc?.board?.cards.some(c => match(c.text))
  )
    yield -1;
  if (!doc) return;
  for (const [index, page] of doc.pages.entries()) {
    const meta = page.excerpt;
    if ([page.question, page.answer, meta?.comment, meta?.role, meta?.source, meta?.url].some(match)) yield index;
  }
}

export { sequenceFrom, type Sequence } from "./diagramSpec.ts";
