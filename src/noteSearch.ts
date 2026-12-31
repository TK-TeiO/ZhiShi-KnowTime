import type { Entry } from "./model";
import { tagKey, normalizeTags } from "./answerKnowledge.ts";
import { matchingNotePages } from "./studyPages.ts";
import {plainProse} from "./noteProse.ts";

export function noteTags(note: Entry): string[] {
  const doc = note.document;
  if (!doc) return [];
  // 标记为空数组表示用户主动清空，不再从旧页推导。
  return normalizeTags(doc.tags ?? doc.pages.flatMap((p) => p.tags ?? []));
}

type Query = { tags: string[]; text: string; any: boolean };
export function parseNoteQuery(input: string): Query {
  const tags: string[] = [];
  const text = input.replace(
    /(^|\s)[#＃](?:"((?:[^"\\]|\\.)+)"|([^\s]+))/gu,
    (_all, _space, quoted, word) => {
      const tag =
        quoted === undefined ? word : quoted.replace(/\\(["\\])/g, "$1");
      if (!normalizeTags([tag]).length) return _all;
      tags.push(tag);
      return " ";
    },
  );
  const any = tags.length > 1 && /(?:^|\s)\|(?=\s|$)/.test(text);
  return {
    tags: normalizeTags(tags),
    any,
    text: (any ? text.replace(/(^|\s)\|(?=\s|$)/g, " ") : text)
      .trim()
      .replace(/\s+/g, " "),
  };
}
export function noteQuery({ tags, text, any }: Query) {
  const prefix = tags
    .map((t) => "#" + (/[\s"]/.test(t) ? JSON.stringify(t) : t))
    .join(any ? " | " : " ");
  return [prefix, text].filter(Boolean).join(" ");
}
export function tagCounts(notes: Entry[]) {
  const counts = new Map<string, { label: string; count: number }>();
  for (const n of notes)
    for (const label of noteTags(n)) {
      const key = tagKey(label);
      const item = counts.get(key);
      if (item) item.count++;
      else counts.set(key, { label, count: 1 });
    }
  return [...counts.values()].sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN"),
  );
}

export function* noteMatches(
  note: Entry,
  input: string | Query,
): Generator<number> {
  const q = typeof input === "string" ? parseNoteQuery(input) : input;
  const doc = note.document;
  if (!q.tags.length) {
    const needle = q.text.toLowerCase();
    if (!needle) return;
    const matches = matchingNotePages(note, needle);
    const first = matches.next();
    if (!first.done) {
      yield first.value;
      yield* matches;
    } else if (
      doc &&
      ((!!tagKey(needle) &&
        noteTags(note).some((t) => tagKey(t).includes(tagKey(needle)))) ||
        doc.points?.some((p) => p.toLowerCase().includes(needle)))
    )
      yield -1;
    return;
  }
  if (!doc) return;
  const keys = new Set(noteTags(note).map(tagKey));
  const wanted = q.tags.map(tagKey).filter((key) => keys.has(key));
  if (!wanted.length || (!q.any && wanted.length !== q.tags.length)) return;
  const pages = new Set<number>();
  if (q.text) {
    for (const i of matchingNotePages(note, q.text)) pages.add(i);
    if (doc.points?.some((p) => p.toLowerCase().includes(q.text.toLowerCase())))
      pages.add(-1);
    if (!pages.size) return;
  }
  // 目录和标签在篇级过滤，打开时优先显示命中的原始问答页。
  const preferred: number[] = [];
  const partial: number[] = [];
  for (let i = 0; i < doc.pages.length; i++) {
    if (q.text && !pages.has(i)) continue;
    const tags = doc.pages[i].tags?.map(tagKey) ?? [];
    if (wanted.every((k) => tags.includes(k))) preferred.push(i);
    else if (wanted.some((k) => tags.includes(k))) partial.push(i);
  }
  preferred.push(...partial);
  for (const i of preferred) {
    pages.delete(i);
    yield i;
  }
  if (q.text) yield* pages;
  else if (!preferred.length) yield -1;
}

export function searchPreview(note:Entry,q:Query){
  if(!q.text)return;
  const index=noteMatches(note,q).next().value;
  if(typeof index!=="number")return;
  const d=note.document,p=d?.pages[index];
  const fields=p?[p.question,p.answer,p.excerpt?.comment,p.excerpt?.source]:
    [note.text,note.question,d?.title,d?.section,...(d?.points??[]),...(d?.board?.cards.map(c=>c.text)??[])];
  for(const value of fields){
    if(!value)continue;
    const plain=plainProse(value).replace(/\s+/g," ");
    const needle=q.text.toLowerCase(),at=plain.toLowerCase().indexOf(needle);
    if(at<0)continue;
    // Keep a direct formula match. Otherwise start after the last formula
    // instead of clipping its LaTeX source into the search-result snippet.
    let start=Math.max(0,at-75),end=at+q.text.length+135;
    for(const match of plain.matchAll(/\$\$[\s\S]*?\$\$/g)){
      const from=match.index!,to=from+match[0].length;
      if(from>=end)break;
      if(to<=at)start=Math.max(start,to);
      else if(from>=at+q.text.length)end=from;
    }
    return plain.slice(start,end).trim();
  }
}
