import { localOnly } from "./excerpts.ts";
import { photoSummary } from "./richBlocks.ts";
import type { Entry, Data } from "./model";
import type { ChatBook } from "./conversations";

export type StudyPrefs = {
  minutes?: number;
  at?: string;
  skipped?: string;
  later?: number;
};
export function progress(ms: number, minutes: number) {
  const target = minutes * 60000;
  return {
    remaining: Math.max(0, target - ms),
    percent: target > 0 ? Math.min(100, Math.floor((ms * 100) / target)) : 0,
  };
}

// 只在用户打开应用、当天没有写过每日总结且未处于计时或休息时显示。
export function shouldCheckIn(
  d: Pick<Data, "study" | "notes" | "active">,
  today: string,
  now: number,
) {
  const prefs = d.study;
  if (
    !prefs?.at ||
    d.active ||
    prefs.skipped === today ||
    (prefs.later ?? 0) > now
  )
    return false;
  const at = Date.parse(today + "T" + prefs.at + ":00");
  return (
    Number.isFinite(at) &&
    now >= at &&
    !d.notes.some((n) => n.kind === "每日总结" && n.day === today)
  );
}
export function noteOrigin(chat: ChatBook, note: Entry) {
  const source = note.source;
  if (!source) return;
  const thread = chat.threads.find((t) => t.id === source.threadId);
  const message = thread?.messages[source.messageIndex];
  // 清空会话后相同序号可能指向新回答。旧版无时间戳，新生成的回答都带有时间戳。
  if (message?.role === "assistant" && message.at === source.at) return source;
}
export function noteFromAnswer(
  chat: ChatBook,
  index: number,
  today: string,
): Entry | undefined {
  const thread = chat.threads.find((t) => t.id === chat.selected);
  const answer = thread?.messages[index];
  if (!thread || answer?.role !== "assistant") return;
  const question = thread.messages
    .slice(0, index)
    .reverse()
    .find((m) => m.role === "user")?.text;
  return {
    id: "",
    day: today,
    kind: "知识笔记",
    question,
    text: answer.text,
    source: { threadId: thread.id, messageIndex: index, at: answer.at },
  };
}
export function sharedNotes(notes: Entry[], days: string[]) {
  return notes
    .filter((n) => !localOnly(n) && days.includes(n.day))
    .map(({ kind, day, text, question }) => ({
      kind,
      day,
      text: photoSummary(text),
      ...(question ? { question } : {}),
    }));
}
