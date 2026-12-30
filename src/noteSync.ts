import { localOnly } from "./excerpts.ts";
import type { Entry } from "./model";
import { encodeNote, decodeNote, maxNoteBytes } from "./noteFormat.ts";
import { linkFields, validLinks } from "./noteLinks.ts";
import { readableNote } from "./noteTree.ts";

export type Target = { repo: string; repoId: string; branch: string };
export type Remote = { library?: string | null; target: Target; files: Record<string, string> };
type Base = Record<string, { sha: string; digest: string }>;
export type GitHubSync = {
  target: Target;
  base: Base;
  enabled: boolean;
  last?: number;
  conflicts?: number;
};

export function repoName(input: string) {
  const value = input.trim().replace(/^https:\/\/github\.com\//i, "")
    .replace(/\/$/, "").replace(/\.git$/i, "");
  if (!/^[\w-]{1,39}\/[\w.-]{1,100}$/.test(value) || /\/\.{1,2}$/.test(value))
    throw Error("请粘贴 GitHub 仓库首页地址，或填写 用户名/仓库名。");
  return value;
}

const validId = (s: unknown): s is string =>
  typeof s === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(s) && !(s in Object.prototype);
const invalid = "笔记同步文件无效，未覆盖本地内容。";
const checkDay = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s));
const bytes = new TextEncoder();
// The legacy, plaintext codec must continue to reject protected excerpts.
export function encodeSync(id: string, note?: Entry, scope?: "encrypted") {
  if (!validId(id)) throw Error("笔记编号无效。");
  if (scope !== "encrypted" && localOnly(note)) throw Error("旧版仅本机摘录不能写入明文同步目录。");
  const sync = { version: 1, id };
  if (!note) return JSON.stringify({ format: "zhishi-deleted", sync });
  if (note.kind !== "知识笔记" || note.id !== id || !checkDay(note.day))
    throw Error("请核对笔记类型、日期与编号。");
  const links = validLinks(readableNote(note).document)
    .map(linkFields);
  if (links.some((l) => !validId(l.noteId))) throw Error("笔记引用编号无效。");
  const raw = JSON.stringify({
    ...JSON.parse(encodeNote(note)),
    sync: { ...sync, day: note.day, links },
  });
  if (bytes.encode(raw).length > maxNoteBytes)
    throw Error("单篇同步文件超过 32 MB，请拆分笔记。");
  return raw;
}

export function decodeSync(id: string, raw: string, local?: Entry, scope?: "encrypted"): Entry | undefined {
  if (!validId(id) || bytes.encode(raw).length > maxNoteBytes) throw Error(invalid);
  let data;
  try { data = JSON.parse(raw); } catch { throw Error(invalid); }
  const s = data?.sync;
  if (s?.version !== 1 || s.id !== id) throw Error(invalid);
  if (data.format === "zhishi-deleted") {
    if (raw !== encodeSync(id)) throw Error(invalid);
    return;
  }
  if (!checkDay(s.day) || !Array.isArray(s.links)) throw Error(invalid);
  const entry = decodeNote(raw, s.day);
  if (scope !== "encrypted" && localOnly(entry)) throw Error(invalid);
  entry.id = id;
  const doc = entry.document;
  const links = validLinks({ ...doc, links: s.links });
  if (links.length !== s.links.length || links.some((l) => !validId(l.noteId)))
    throw Error(invalid);
  doc.links = links.map(linkFields);
  // Local navigation references must never be supplied by the repository.
  if (local?.source) entry.source = local.source;
  if (local?.document) {
    const prior = local.document;
    if(prior.bookRef)doc.bookRef=prior.bookRef;
    if(prior.bookRefs)doc.bookRefs=prior.bookRefs;
    doc.originIds = prior.originIds;
    doc.summaryOmitted = prior.summaryOmitted;
    doc.pages.forEach((page, i) => {
      if (prior.pages[i]?.question === page.question)
        page.originId = prior.pages[i].originId;
    });
  }
  return entry;
}

const cache = new WeakMap<Entry, string>();
async function digest(n?: Entry) {
  if (!n) return "deleted";
  const cached = cache.get(n);
  if (cached) return cached;
  const hash = await crypto.subtle.digest("SHA-256", bytes.encode(encodeSync(n.id, n)));
  const result = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  cache.set(n, result);
  return result;
}

// Compare each side with the last durable common version. A missing Git file
// is not a deletion. Only an explicit tombstone can propagate a deletion.
export async function reconcile(
  notes: Entry[], prior: Base, files: Remote["files"],
  read: (sha: string) => Promise<string>,
  excluded: readonly string[] = [],
) {
  const base = { ...prior };
  const paused = new Set(excluded);
  const local = new Map<string, Entry>();
  const others = new Set<string>();
  for (const n of notes) {
    if (n.kind !== "知识笔记") others.add(n.id);
    else {
      if (!validId(n.id) || local.has(n.id)) throw Error("知识笔记编号无效或重复。");
      local.set(n.id, n);
    }
  }
  const ids = new Set([...Object.keys(prior), ...local.keys(), ...Object.keys(files)]);
  const push: { id: string; note?: Entry; digest: string; previous?: string }[] = [];
  const changes = new Map<string, Entry | undefined>();
  const added: Entry[] = [];
  let conflicts = 0;
  for (const id of ids) {
    if (!validId(id) || others.has(id)) throw Error(invalid);
    const n = local.get(id), before = prior[id], sha = files[id];
    // Ignore both directions, including remote tombstones and missing files.
    if (paused.has(id) || localOnly(n)) continue;
    if (before && !sha) throw Error("同步目录缺少已记录的文件。请在 GitHub 恢复文件，或断开后重新合并。");
    const here = await digest(n);
    if (!sha || sha === before?.sha) {
      if (here !== before?.digest) push.push({ id, note: n, previous: sha, digest: here });
      continue;
    }
    const incoming = decodeSync(id, await read(sha), n);
    const there = await digest(incoming);
    base[id] = { sha, digest: there };
    if (here === there) continue;
    if (before?.digest === there) {
      push.push({ id, note: n, previous: sha, digest: here });
      continue;
    }
    if (n && here !== before?.digest) {
      // Keep a changed local copy even when the remote change is a deletion.
      const copy = readableNote(n);
      const newId = crypto.randomUUID();
      const doc = copy.document;
      copy.id = newId;
      copy.document = {
        ...doc, title: doc.title.slice(0, 224) + "（本机冲突副本）",
        links: validLinks(doc).map((l) => l.noteId === id ? { ...l, noteId: newId } : l),
      };
      added.push(copy);
      conflicts++;
      push.push({ id: newId, note: copy, digest: await digest(copy) });
    } else if (!n && before && before.digest !== "deleted") {
      // A remote edit wins over a concurrent local deletion.
      conflicts++;
    }
    if (n) changes.set(id, incoming);
    else if (incoming) added.push(incoming);
  }
  const merged = changes.size || added.length
    ? [...added, ...notes.flatMap((n) => changes.has(n.id) ? changes.get(n.id) ?? [] : n)]
    : notes;
  return { base, notes: merged, push, conflicts };
}
