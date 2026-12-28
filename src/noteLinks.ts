import type { Entry } from "./model";
import type { StudyDocument } from "./studyPages";

// -1 是核心笔记。原始问答按收录顺序固定，编辑题目、改名或移除题图都不会重排。
export type PageLink = { from: number; noteId: string; page: number; anchor?:string; fromAnchor?:string };
export type SavedNote = Entry & { document: StudyDocument };
export type PageRef = Omit<PageLink,"from">;

function validAnchor(a:unknown){
  return a===undefined||typeof a==="string"&&/^[a-z0-9]{1,8}-[a-z0-9]{1,8}-[a-z0-9]{1,8}\.\d{1,8}\.\d{1,8}$/.test(a);
}
export function linkFields({from,noteId,page,anchor,fromAnchor}:PageLink):PageLink{
  return {from,noteId,page,...(anchor?{anchor}:{}),...(fromAnchor?{fromAnchor}:{})};
}
function reverse(noteId:string,l:PageLink):PageRef{
  return {noteId,page:l.from,...(l.fromAnchor?{anchor:l.fromAnchor}:{}),...(l.anchor?{fromAnchor:l.anchor}:{})};
}

export function hasStudyPage(
  note: Entry | undefined,
  page: number,
): note is SavedNote {
  return (
    !!note?.document &&
    note.document.version === 1 &&
    Number.isInteger(page) &&
    page >= -1 &&
    page < note.document.pages.length
  );
}

export function validLinks(doc: StudyDocument) {
  if (!Array.isArray(doc.links)) return [];
  return doc.links.filter(
    (link) =>
      link &&
      typeof link.noteId === "string" &&
      link.noteId &&
      Number.isInteger(link.from) &&
      link.from >= -1 &&
      link.from < doc.pages.length &&
      Number.isInteger(link.page) &&
      validAnchor(link.anchor) && validAnchor(link.fromAnchor) &&
      link.page >= -1,
  );
}

export function sameLink(a: PageLink, b: PageLink) {
  return a.from === b.from && a.noteId === b.noteId && a.page === b.page &&
    a.anchor===b.anchor && a.fromAnchor===b.fromAnchor;
}

export function addPageLink(
  links: PageLink[],
  sourceId: string,
  link: PageLink,
) {
  if (
    (link.noteId === sourceId && link.from === link.page && link.fromAnchor===link.anchor) ||
    links.some((item) => sameLink(item, link))
  )
    return links;
  return [...links, link];
}

// 只持久化引用方向。反向引用由当前笔记库推导，删除来源或修改标题后不会留下过期副本。
export function studyLibrary(notes: Entry[]) {
  const books = new Map<string, SavedNote>();
  const inbound = new Map<string, Map<number, PageRef[]>>();
  for (const note of notes) {
    if (!note.id || !hasStudyPage(note, -1)) continue;
    books.set(note.id, note);
    for (const link of validLinks(note.document)) {
      if (link.noteId === note.id) continue; // 同篇的反向引用从当前草稿推导
      let pages = inbound.get(link.noteId);
      if (!pages) inbound.set(link.noteId, (pages = new Map()));
      let refs = pages.get(link.page);
      if (!refs) pages.set(link.page, (refs = []));
      refs.push(reverse(note.id,link));
    }
  }
  return { books, inbound };
}

export type StudyLibrary = ReturnType<typeof studyLibrary>;

export function pageConnections(
  library: StudyLibrary,
  noteId: string,
  links: PageLink[],
  page: number,
) {
  const outgoing = links.filter((link) => link.from === page);
  const incoming = [...(library.inbound.get(noteId)?.get(page) ?? [])];
  for (const link of links) {
    if (link.noteId === noteId && link.page === page)
      incoming.push(reverse(noteId,link));
  }
  return { outgoing, incoming };
}
