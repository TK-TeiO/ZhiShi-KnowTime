import { localKnowledge, normalizeTags, tagKey } from "./answerKnowledge.ts";
import { roundOutline } from "./chatReading.ts";
import { appendProgress, validatedProgress } from "./demoProgress.ts";
import { checkedProgress, parseBody, supplementHeading, supplementLayout } from "./noteFormat.ts";
import {
  hasStudyPage,
  validLinks,
  type PageLink,
  type SavedNote,
  type StudyLibrary,
} from "./noteLinks.ts";
import { sectionPath } from "./noteTree.ts";
import type { Entry } from "./model";
import type { StudyDocument } from "./studyPages";

export type FilingRule = { tags: string[]; section: string };
export type Filing = { section: string; reason: string; candidates: string[] };

const general =
  /^(?:错题(?:本|整理|复习)?|错因|订正|复习|复盘|学习(?:笔记)?|笔记|整理|待整理|练习(?:题)?|例题|真题|解题|考点|考试|重点|难点|易错点|总结|问答|知识点|概念|自测|提问|入门|基础|知识笔记|已掌握)$/;
const subjects = new Set([
  "计算机网络",
  "数据结构",
  "操作系统",
  "计算机组成原理",
  "数据库",
  "概率论",
  "线性代数",
  "高等数学",
  "英语",
]);
const transport =
  /^(?:TCP|UDP|快速重传|重复确认|超时重传|三次握手|四次挥手|拥塞控制|传输层)$/;

export function topicTags(tags: string[] = []) {
  return normalizeTags(tags).filter((tag) => !general.test(tag));
}

function keys(tags: string[]) {
  return new Set(tags.map(tagKey));
}

function topicsOf(doc: StudyDocument) {
  return topicTags(doc.tags ?? doc.pages.flatMap((p) => p.tags ?? []));
}

function weight(tag: string) {
  return subjects.has(tag) ? 1 : 4;
}

// 仅用新笔记的显式标签推测所属学科，绝不将推测写回标签、旧笔记或问答。
function branch(tags: string[]) {
  if (!tags.length) return "";
  const subject =
    tags.find((t) => subjects.has(t)) ??
    localKnowledge(tags.join(" "), "").tags.find((t) => subjects.has(t));
  if (!subject) return tags[0];
  if (subject === "计算机网络" && tags.some((t) => transport.test(t)))
    return subject + "/传输层";
  if (subject === "操作系统" && tags.some(t=>/^(虚拟内存|页面置换|页表)$/.test(t)))
    return subject + "/内存管理";
  const detail = tags.find((t) => !subjects.has(t));
  return detail ? subject + "/" + detail : subject;
}

function groups(doc: StudyDocument, topics: string[]) {
  const bySubject = new Map<string, { count: number; tags: string[] }>();
  const allowed = keys(topics);
  for (const p of doc.pages) {
    const tags = topicTags(p.tags).filter((t) => allowed.has(tagKey(t)));
    const subject = branch(tags).split("/")[0];
    if (!subject) continue;
    const group = bySubject.get(subject) ?? { count: 0, tags: [] };
    group.count++;
    group.tags.push(...tags);
    bySubject.set(subject, group);
  }
  return [...bySubject.values()].sort((a, b) => b.count - a.count);
}

export function ruleKey(tags: string[]) {
  return JSON.stringify(normalizeTags(tags).map(tagKey).sort());
}

export function rememberRule(
  rules: FilingRule[],
  tags: string[],
  path: string,
) {
  const section = sectionPath(path);
  const selected = normalizeTags(tags);
  if (!section || !topicTags(selected).length) return rules;
  const key = ruleKey(selected);
  return [
    { tags: selected, section },
    ...rules.filter((rule) => ruleKey(rule.tags) !== key),
  ];
}

const unique = (items: string[]) => [...new Set(items)].slice(0, 3);
const pending = (reason: string, candidates: string[] = []): Filing => ({
  section: "待整理",
  reason,
  candidates: unique(candidates),
});

export function suggestFiling(
  doc: StudyDocument,
  books: Iterable<SavedNote> = [],
  rules: FilingRule[] = [],
  excludeId = "",
): Filing {
  const topics = topicsOf(doc);
  if (!topics.length) return pending("缺少具体主题，先放入待整理");
  const saved = [...books];
  const sections = new Set<string>();
  for (const n of saved) {
    let path = "";
    for (const layer of sectionPath(n.document.section).split("/")) {
      path = path ? path + "/" + layer : layer;
      if (path) sections.add(path);
    }
  }

  const allowed = keys(doc.tags ?? topics);
  const matching = rules
    .filter((r) => Array.isArray(r?.tags) && typeof r.section === "string")
    .map((r) => ({
      section: sectionPath(r.section),
      tags: normalizeTags(r.tags),
    }))
    .filter(
      (r) =>
        topicTags(r.tags).length &&
        sections.has(r.section) &&
        r.tags.every((t) => allowed.has(tagKey(t))),
    )
    .sort((a, b) => b.tags.length - a.tags.length);
  if (matching.length) {
    const first = matching[0];
    const tied = matching.filter((r) => r.tags.length === first.tags.length);
    if (tied.some((r) => r.section !== first.section))
      return pending(
        "多条规则同样匹配，可选一个分区",
        tied.map((r) => r.section),
      );
    return {
      section: first.section,
      reason: "使用已保存的规则 · " + first.tags.join(" + "),
      candidates: [],
    };
  }

  const clusters = groups(doc, topics);
  if (clusters.length > 1 && clusters[0].count === clusters[1].count)
    return pending(
      "多组主题同样重要，先保留在一篇",
      clusters.map((c) => branch(c.tags)),
    );
  const focus = clusters.length > 1 ? normalizeTags(clusters[0].tags) : topics;
  const path = branch(focus);
  const hints = normalizeTags([...focus, ...path.split("/")]);
  const scores = new Map<
    string,
    { section: string; score: number; count: number; hits: string[] }
  >();
  for (const n of saved) {
    if (n.id === excludeId) continue;
    const section = sectionPath(n.document.section);
    if (!section || section === "待整理") continue;
    const folder = keys(section.split("/"));
    const known = keys(topicsOf(n.document));
    const title = n.document.title.normalize("NFKC").toLowerCase();
    const hits = hints.filter(
      (t) =>
        known.has(tagKey(t)) ||
        folder.has(tagKey(t)) ||
        (t.length > 1 && title.includes(tagKey(t))),
    );
    // 同一学科的其他方向（例如应用层）不能仅靠学科名吸收具体主题。
    if (
      !hits.length ||
      (hints.some((t) => !subjects.has(t)) &&
        hits.every((t) => subjects.has(t)))
    )
      continue;
    const score = hits.reduce((sum, t) => sum + weight(t), 0);
    const current = scores.get(section);
    const count = (current?.count ?? 0) + 1;
    if (!current || current.score < score)
      scores.set(section, { section, score, count, hits });
    else current.count = count;
  }
  const ranked = [...scores.values()].sort(
    (a, b) => b.score - a.score || b.count - a.count,
  );
  const best = ranked[0];
  if (!best)
    return {
      section: path,
      reason: "根据主题建议新分区，保存后创建",
      candidates: [],
    };
  if (ranked[1]?.score === best.score && ranked[1].count === best.count)
    return pending(
      "几个分区同样匹配，可手动选择",
      ranked.map((item) => item.section),
    );
  return {
    section: best.section,
    reason:
      "已有 " +
      best.count +
      " 篇相关笔记 · " +
      best.hits.slice(0, 3).join("、"),
    candidates: [],
  };
}

export type Related = {
  target: SavedNote;
  page: number;
  reason: string;
  score: number;
};

export function relatedPages(
  doc: StudyDocument,
  index: number,
  library: StudyLibrary,
  id: string,
  links: PageLink[],
): Related[] {
  const topics = index < 0 ? topicsOf(doc) : topicTags(doc.pages[index]?.tags);
  const points = index < 0 ? (doc.points ?? []) : [];
  if (!topics.length && !points.length && !links.length) return [];
  const existing = new Set(links.map((l) => l.noteId));
  for (const refs of library.inbound.get(id)?.values() ?? [])
    for (const ref of refs) existing.add(ref.noteId);
  const results: Related[] = [];
  for (const target of library.books.values()) {
    if (target.id === id || existing.has(target.id)) continue;
    const other = target.document;
    const commonRef = validLinks(other).find(
      (ref) =>
        links.some(
          (l) =>
            l.from === index && l.noteId === ref.noteId && l.page === ref.page,
        ) && hasStudyPage(library.books.get(ref.noteId), ref.page),
    );
    const byPage = keys(other.pages.flatMap((p) => p.tags ?? []));
    let best: Related | undefined;
    for (let page = -1; page < other.pages.length; page++) {
      const raw = other.pages[page];
      // 整篇标签包含各原始页的汇总。优先让用户直接打开确有相关内容的页。
      const known = keys(
        raw
          ? topicTags(raw.tags)
          : topicTags(other.tags).filter((t) => !byPage.has(tagKey(t))),
      );
      const point = raw
        ? undefined
        : other.points?.find((p) => points.includes(p));
      const text = (
        raw
          ? raw.question + "\n" + raw.answer.slice(0, 800)
          : other.title +
            "\n" +
            (other.points ?? []).join("\n") +
            "\n" +
            target.text.slice(0, 800)
      )
        .normalize("NFKC")
        .toLowerCase();
      const shared = topics.filter((t) => known.has(tagKey(t)));
      const mentioned = topics.filter(
        (t) =>
          t.length > 1 && !known.has(tagKey(t)) && text.includes(tagKey(t)),
      );
      const sameRef = page === commonRef?.from;
      if (
        !sameRef &&
        !point &&
        topics.some((t) => !subjects.has(t)) &&
        [...shared, ...mentioned].every((t) => subjects.has(t))
      )
        continue;
      const score =
        shared.reduce((s, t) => s + 2 * weight(t), 0) +
        mentioned.reduce((s, t) => s + weight(t), 0) +
        (point ? 8 : 0) +
        (sameRef ? 5 : 0);
      // 同分时优先第一张有证据的原始页。
      if (
        !score ||
        (best &&
          (score < best.score || (score === best.score && best.page >= 0)))
      )
        continue;
      const reason = point
        ? "共同知识点 · " + point.slice(0, 52)
        : shared.length
          ? "共同标签 · " + shared.slice(0, 3).join("、")
          : mentioned.length
            ? "本页提到 · " + mentioned.slice(0, 3).join("、")
            : "引用了相同的笔记页";
      best = { target, page, reason, score };
    }
    if (best) results.push(best);
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 3);
}

// 对照整组原始问答的来源，整理指令本身不作为新题。没有编号的旧稿仅接受可核对的原始位置。
export function sameSource(draft: Entry, saved: SavedNote) {
  const a = draft.document,
    b = saved.document;
  if (!a?.pages.length || a.pages.length !== b.pages.length) return false;
  if (
    a.originIds?.length === a.pages.length &&
    b.originIds?.length === b.pages.length
  )
    return a.originIds.every((id, i) => !!id && id === b.originIds![i]);
  const source = draft.source;
  if (
    !source ||
    source.threadId !== saved.source?.threadId ||
    source.messageIndex !== saved.source.messageIndex ||
    source.at !== saved.source.at
  )
    return false;
  return (
    source.at !== undefined ||
    a.pages.every(
      (p, i) =>
        p.question === b.pages[i].question && p.answer === b.pages[i].answer,
    )
  );
}

// 整段收录有时在目录后附带旧整理里的演示。只认本次生成且未改动的原文草稿，
// 不按外形相似的 AI 提炼结果猜测。标记不随笔记入库或导出。
const collections = new WeakMap<Entry, string>();
export function markRoundCollection(draft: Entry) {
  collections.set(draft, draft.text);
}
export function isRoundCollection(draft: Entry) {
  const text = collections.get(draft);
  return text !== undefined && text === draft.text;
}

// 已入库的整段笔记可能只有一问。自测题可编辑，只看原始目录及其后附的内容。
// 此判断用于标签计数和定位旧目录，不能据此授权将新稿追加到旧稿。
function savedOutline(note: Entry) {
  const pages = note.document?.pages;
  if (!note.id || !note.text || !pages?.length || !pages.every(p => p.question) ||
      (pages.length === 1 && note.text === pages[0].answer)) return;
  const outline = roundOutline(pages);
  if (note.text === outline || note.text.startsWith(outline + "\n\n")) return outline;
}
export function isSavedRoundCollection(note: Entry) {
  return savedOutline(note) !== undefined;
}

// 只对同一会话中已完整收录的前几轮提供追加。不能用相同标题、相似正文或分支猜来源。
export function canContinueNote(draft: Entry, saved: SavedNote) {
  const prior = saved.document, next = draft.document;
  if (!next || !saved.id || draft.id || !draft.source?.threadId ||
      saved.source?.threadId !== draft.source.threadId ||
      saved.source.messageIndex >= draft.source.messageIndex ||
      next.localOnly || prior.localOnly || !prior.pages.length || !isRoundCollection(draft) ||
      prior.pages.length >= next.pages.length ||
      !prior.pages.every((p,i) => !p.excerpt && !!p.originId && next.pages[i].originId === p.originId))
    return false;
  const ids = new Set<string>();
  for (const page of next.pages) {
    if (page.excerpt || !page.originId || ids.has(page.originId) || !page.question.trim() || !page.answer.trim())
      return false;
    ids.add(page.originId);
  }
  return true;
}

export function continueNote(saved: SavedNote, draft: Entry): SavedNote {
  if (!canContinueNote(draft, saved)) throw Error("问答来源已变化，请重新选择。");
  const prior = saved.document, fresh = draft.document!;
  const extra = fresh.pages.slice(prior.pages.length);
  const pages = [...prior.pages, ...extra];
  const outline = prior.layout ? undefined : savedOutline(saved);
  const demos = draft.text.slice(roundOutline(fresh.pages).length);
  const plainOutline = saved.text === outline;
  const refresh = plainOutline || (outline !== undefined && saved.text === outline + demos);
  // 旧页可能已经手写批注、调过分栏或移除了原图。保留原对象和所有页码。
  return {
    ...saved,
    source: draft.source,
    text: refresh ? roundOutline(pages) + demos : saved.text,
    document: {
      ...prior,
      ...(plainOutline && fresh.demoProgress && {demoProgress: fresh.demoProgress}),
      pages,
      originIds: pages.map(p => p.originId!),
      tags: normalizeTags([...(prior.tags ?? []), ...extra.flatMap(p => p.tags ?? [])]),
    },
  };
}

// 仅在用户主动展开建议时处理当前稿件。预览用独立副本，采纳前不改标签。
export function localTagPreview(
  doc: StudyDocument,
  index: number,
  text: string,
  question: string,
) {
  const changes: { page: number; tags: string[] }[] = [];
  function additions(page: number, before: string[], tags: string[]) {
    const known = keys(before);
    const fresh = normalizeTags(tags).filter((tag) => !known.has(tagKey(tag)));
    if (fresh.length) changes.push({ page, tags: fresh });
    return fresh;
  }
  const pages = doc.pages.map((p, i) => {
    if (index >= 0 && index !== i) return p;
    const before = p.tags ?? [];
    const fresh = additions(
      i,
      before,
      localKnowledge(p.question, p.answer).tags,
    );
    return fresh.length ? { ...p, tags: [...before, ...fresh] } : p;
  });
  const before =
    doc.tags ?? normalizeTags(doc.pages.flatMap((p) => p.tags ?? []));
  const incoming = changes.flatMap((item) => item.tags);
  if (index < 0)
    incoming.push(...localKnowledge(doc.title + "\n" + question, text).tags);
  const fresh = additions(-1, before, incoming);
  return { changes, next: { ...doc, pages, tags: [...before, ...fresh] } };
}

export function editNoteTags(
  doc: StudyDocument,
  index: number,
  input: string[],
): StudyDocument {
  const tags = normalizeTags(input);
  const before = doc.tags ?? doc.pages.flatMap((p) => p.tags ?? []);
  if (index < 0) {
    const keep = keys(tags);
    return {
      ...doc,
      tags,
      pages: doc.pages.map((p) => {
        if (!p.tags?.some((t) => !keep.has(tagKey(t)))) return p;
        return { ...p, tags: p.tags.filter((t) => keep.has(tagKey(t))) };
      }),
    };
  }
  const pages = doc.pages.map((p, i) => (i === index ? { ...p, tags } : p));
  const removed = keys(doc.pages[index].tags ?? []);
  const remaining = keys(pages.flatMap((p) => p.tags ?? []));
  return {
    ...doc,
    tags: normalizeTags([
      ...before.filter(
        (t) => !removed.has(tagKey(t)) || remaining.has(tagKey(t)),
      ),
      ...tags,
    ]),
    pages,
  };
}

// 更新只补齐原先标为缺失的图片，不复活用户已明确移除的图或标签，不改变页面顺序。
export function updateDraft(
  saved: SavedNote,
  draft: Entry,
  append: boolean,
): SavedNote {
  const fresh = draft.document!;
  const old = saved.document;
  let text = saved.text;
  let {layout, demoProgress} = old;
  if (append && !text.includes(draft.text)) {
    text = [saved.text, supplementHeading, draft.text].filter(Boolean).join("\n\n");
    layout = supplementLayout(text, layout);
    if (demoProgress || fresh.demoProgress) {
      // 先按各自原文验证，避免已删演示的保存点被同位置的新增演示复用。
      const prior = parseBody(saved.text).clips;
      const kept = validatedProgress(demoProgress, prior);
      const added = checkedProgress(draft.text, fresh.demoProgress) ?? [];
      demoProgress = checkedProgress(text, appendProgress(kept, added, prior.length));
    }
  }
  return {
    ...saved,
    source: draft.source ?? saved.source,
    text,
    document: {
      ...old,
      ...(layout && {layout}),
      ...(old.demoProgress || demoProgress ? {demoProgress} : {}),
      originIds: fresh.originIds ?? old.originIds,
      tags: old.tags ?? fresh.tags,
      points: old.points ?? fresh.points,
      pages: old.pages.map((p, i) => {
        const page = fresh.pages[i];
        return {
          ...p,
          originId: page.originId ?? p.originId,
          tags: p.tags ?? (old.tags ? undefined : page.tags),
          ...(p.missing && page.picture
            ? { picture: page.picture, missing: undefined }
            : {}),
        };
      }),
    },
  };
}
