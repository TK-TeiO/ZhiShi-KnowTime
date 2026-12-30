import {
  clip,
  matchesPassageScope,
  passages,
  type Passage,
  type Scope,
} from "./knowledgeBase.ts";
import type { Entry } from "./model";

export const keyOf = (p: Passage) =>
  JSON.stringify([p.ref.noteId, p.ref.page, p.ref.block, p.ref.version]);
export const samePage = (a: Passage, b: Passage) =>
  a.ref.noteId === b.ref.noteId && a.ref.page === b.ref.page;

// 只能从当前结果进入同页。命中的长块保留检索时的窗口，避免在两处勾选同一个块却发出不同文字。
export function pageMaterials(
  notes: Entry[],
  scope: Scope,
  matches: Passage[],
  anchor: Passage,
): Passage[] {
  const hits = matches.filter((p) => samePage(p, anchor));
  const note = notes.find((n) => n.id === anchor.ref.noteId);
  if (!note || !hits.length || !matchesPassageScope(note, hits[0], scope)) return [];
  const byKey = new Map(hits.map((p) => [keyOf(p), p]));
  const page = passages(note).filter((p) => samePage(p, anchor));
  // 重复的长段即使在命中位置与开头截出不同文字，也只展示命中项。
  const originals = new Set(page.filter((p) => byKey.has(keyOf(p))).map((p) => p.text));
  const seen = new Set(hits.map((p) => p.text));
  const rows: Passage[] = [];
  for (const p of page) {
    const hit = byKey.get(keyOf(p));
    if (hit) rows.push(hit);
    else {
      if (originals.has(p.text)) continue;
      const text = clip(p.text, 0);
      if (seen.has(text)) continue;
      seen.add(text);
      rows.push({ ...p, text });
    }
  }
  return rows;
}

// 手动补选和在后续页勾选的材料也要出现在匹配视图里。
export function visibleMatches(matches: Passage[], chosen: Passage[], cap: number) {
  const rows = matches.slice(0, cap);
  const included = new Set(rows.map(keyOf));
  for (const p of chosen) {
    if (!included.has(keyOf(p))) rows.push(p);
    included.add(keyOf(p));
  }
  const more = matches.slice(cap).some((p) => !included.has(keyOf(p)));
  return { rows, more };
}

// 关键词变化后只保留仍匹配的手选段。笔记刷新时，标题、位置或截取内容变化也要重新确认。
export function retainSelection(
  previous: Passage[],
  matches: Passage[],
  extras?: (p: Passage) => Passage[],
) {
  const kept: Passage[] = [];
  for (const old of previous) {
    const key = keyOf(old);
    const found = matches.find((p) => keyOf(p) === key)
      ?? extras?.(old).find((p) => keyOf(p) === key);
    if (found && old.title === found.title && old.section === found.section &&
      old.part === found.part && old.text === found.text)
      kept.push(found);
  }
  return kept;
}
