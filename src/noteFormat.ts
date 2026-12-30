import { readBoard, hasWriting, contentPreview } from "./noteBoard.ts";
import { plainProse } from "./noteProse.ts";
import { localOnly, readExcerpt } from "./excerpts.ts";
import { revisionOf, unpackLayout, type Layout } from "./noteLayout.ts";
import {
  assetId,
  richTree,
  photoSummary,
  usedAssets,
  type Assets,
} from "./richBlocks.ts";
import { fromMarkdown } from "mdast-util-from-markdown";
import { readDiagram, type Diagram } from "./diagramSpec.ts";
import { appendProgress, demoSource, progressToken, savedPoint, validatedProgress, type DemoProgress } from "./demoProgress.ts";
import type { Entry } from "./model";
import type { SavedNote } from "./noteLinks";
import { readableNote, sectionPath } from "./noteTree.ts";
import type { StudyPage } from "./studyPages";

export type Clip = { spec: Diagram; fence: string };
export type NoteBlock = { kind: "markdown" | "interactive"; source: string };
export type Demo = Clip & { pages: number[]; slot?: number };

// 与阅读器使用同一 Markdown 解析器、同一组件校验器。嵌套列表和引用整体保留，
// 避免把普通代码示例里的围栏当成真正的组件。各块拼回去必须逐字等于原稿。
export function parseBody(text: string, split = false) {
  const blocks: NoteBlock[] = [],
    clips: Clip[] = [];
  const plain = (source: string) => {
    if (source) blocks.push({ kind: "markdown", source });
  };
  let offset = 0;
  if (split || /zhishi/i.test(text)) {
    const root = split ? richTree(text) : fromMarkdown(text);
    for (const node of root.children) {
      const start = node.position?.start.offset,
        end = node.position?.end.offset;
      if (start === undefined || end === undefined) continue;
      const before = clips.length;
      const pending: typeof root.children = [node];
      while (pending.length) {
        const item = pending.pop()!;
        if ("children" in item) {
          for (let i = item.children.length - 1; i >= 0; i--)
            pending.push(item.children[i]);
        } else if (item.type === "code") {
          const lang = item.lang || "";
          const spec = readDiagram(lang, item.value + "\n");
          if (!spec) continue;
          const fence = "~".repeat(
            Math.max(
              3,
              ...(item.value.match(/~+/g) ?? []).map((x) => x.length + 1),
            ),
          );
          clips.push({
            spec,
            fence: fence + lang + "\n" + item.value + "\n" + fence,
          });
        }
      }
      if (clips.length === before) {
        if (split) {
          plain(text.slice(offset, end));
          offset = end;
        }
        continue;
      }
      plain(text.slice(offset, start));
      blocks.push({ kind: "interactive", source: text.slice(start, end) });
      offset = end;
    }
  }
  plain(text.slice(offset));
  return { blocks, clips };
}

// 未编辑的旧笔记也有可定位编号。首次排版时接续原编号，之后不再依赖块序。
export function pageCells(text: string, layout?: Layout) {
  const stored = unpackLayout(text, layout);
  if (stored)
    return stored.map((c) => ({
      ...c,
      kind: parseBody(c.source).clips.length
        ? ("interactive" as const)
        : ("markdown" as const),
    }));
  return parseBody(text, true)
    .blocks.filter((c) => c.source.trim())
    .map((b, i) => {
      const source = b.source.replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, "");
      return {
        ...b,
        source,
        lane: 0,
        id: "old-" + i + "-" + revisionOf(source),
      };
    });
}

export const supplementHeading = "## 补充整理";

// 旧版同源更新只拼接了正文。必须逐字核对完整旧布局和固定追加标记，
// 才能把补充内容接在最后一栏。旧块、栏宽和原文不变，不用于导入纠错。
export function supplementLayout(text: string, layout?: Layout,heading=supplementHeading) {
  if (!layout || !Array.isArray(layout.items) || layout.items.length > text.length + 1) return layout;
  let end = 0;
  for (const item of layout.items) {
    if (!item || !Number.isSafeInteger(item.length) || item.length < 1) return layout;
    end += (end ? 2 : 0) + item.length;
    if (end >= text.length) return layout;
  }
  const marker = (end ? "\n\n" : "") + heading + "\n\n";
  if (!text.startsWith(marker, end) || !unpackLayout(text.slice(0, end), layout)) return layout;
  const extra = text.slice(end + marker.length);
  if (!extra.trim()) return layout;
  const lane = layout.widths.length - 1;
  const parts = pageCells(extra).map(c => c.source);
  const add = parts.join("\n\n") === extra ? parts : [extra];
  return {
    ...layout, revision: revisionOf(text),
    items: [...layout.items, ...[heading, ...add].map(s => ({id: crypto.randomUUID(), lane, length: s.length}))],
  };
}

function portableLayout(text: string, layout?: Layout) {
  if (!layout || layout.widths.length === 1) return;
  check(!!unpackLayout(text, layout));
  return {
    widths: layout.widths,
    revision: layout.revision,
    items: layout.items.map(({ length, lane }, i) => ({
      length,
      lane,
      id: "b" + i,
    })),
  };
}
function importLayout(text: string, value: unknown, version: number) {
  if (value === undefined) return;
  check((version === 3 || version === 4 || version === 5) && !!unpackLayout(text, value as Layout));
  return portableLayout(text, value as Layout);
}
const pageCache = new WeakMap<StudyPage, Clip[]>();
function pageClips(p: StudyPage) {
  let clips = pageCache.get(p);
  if (!clips) {
    clips = parseBody(p.answer).clips;
    pageCache.set(p, clips);
  }
  return clips;
}
export function demoIndex(text: string, pages: StudyPage[], core?: DemoProgress) {
  const all = new Map<string, Demo>();
  const marked = new Set<number>();
  function add(clips: Clip[], i: number, progress?: DemoProgress) {
    if (clips.length) marked.add(i);
    for (const [slot, clip] of clips.entries()) {
      const state = progress && savedPoint(progress, slot, demoSource(clip.spec));
      const key = JSON.stringify(clip.spec) + (state ? "/" + progressToken(state.value) : "");
      const known = all.get(key);
      if (!known) all.set(key, { ...clip, pages: [i], ...(slot ? {slot} : {}) });
      else if (known.pages.at(-1) !== i) known.pages.push(i);
    }
  }
  add(parseBody(text).clips, -1, core);
  pages.forEach((p, i) => add(pageClips(p), i, p.demoProgress));
  const demos = [...all.values()];
  return { demos, marked, extra: demos.filter((d) => d.pages[0] !== -1) };
}

// 合并多次整理时，跳过旧摘要的文字，但不可丢弃只在这些摘要里出现的演示。
export function retainDemos(
  text: string,
  pages: StudyPage[],
  omitted: {text: string; demoProgress?: DemoProgress}[],
  demoProgress?: DemoProgress,
) {
  if (!omitted.length) return {text, demoProgress};
  const core = parseBody(text).clips;
  const seen = new Set<string>();
  function include(spec: Diagram, point?: DemoProgress[number]) {
    const key = JSON.stringify(spec);
    const state = point ? key + "/" + progressToken(point.value) : key;
    if (seen.has(state)) return false;
    seen.add(key);
    seen.add(state);
    return true;
  }
  function remember(clips: Clip[], progress?: DemoProgress) {
    clips.forEach(({spec}, slot) => include(spec, progress && savedPoint(progress, slot, demoSource(spec))));
  }
  const current = validatedProgress(demoProgress, core);
  remember(core, current);
  for (const p of pages) remember(pageClips(p), p.demoProgress);
  const parts = [text];
  const extra: DemoProgress = [];
  for (const summary of omitted) {
    const clips = parseBody(summary.text).clips;
    const progress = validatedProgress(summary.demoProgress, clips);
    for (const [slot, clip] of clips.entries()) {
      const point = progress && savedPoint(progress, slot, demoSource(clip.spec));
      if (!include(clip.spec, point)) continue;
      // 旧摘要文字及部分重复演示已被省略，原序号不能直接沿用。
      if (point) extra.push({...point, slot: parts.length - 1});
      parts.push(clip.fence);
    }
  }
  const result = parts.join("\n\n");
  return {text: result, demoProgress: checkedProgress(result, appendProgress(current, extra, core.length))};
}

// 旧版可能只存下文字。仅查原会话中可核实的消息，绝不按标题、位置或相似问题猜测来源。
export function recoverableDemos(
  note: Entry,
  chat: import("./conversations").ChatBook,
) {
  const src = note.source;
  if (!note.id || !src) return [];
  const thread = chat.threads.find((t) => t.id === src.threadId);
  if (!thread) return [];
  const ids = new Set(
    note.document?.pages.map((p) => p.originId).filter(Boolean),
  );
  const extra: Clip[] = [];
  const original = (spec: Diagram) => JSON.stringify(
    spec.kind === "page-replacement" ? { ...spec, view: undefined } : spec,
  );
  const known = new Set(
    demoIndex(note.text, note.document?.pages ?? []).demos.map((d) =>
      original(d.spec),
    ),
  );
  for (let i = 0; i < thread.messages.length && i <= src.messageIndex; i++) {
    const message = thread.messages[i];
    if (message.role !== "assistant") continue;
    const direct =
      i === src.messageIndex && src.at !== undefined && src.at === message.at;
    const legacy =
      message.at === undefined
        ? undefined
        : "legacy:" + JSON.stringify([thread.id, i, message.at]);
    if (
      !direct &&
      !(message.originId && ids.has(message.originId)) &&
      !(legacy && ids.has(legacy))
    )
      continue;
    for (const clip of parseBody(message.text).clips) {
      const id = original(clip.spec);
      if (!known.has(id)) {
        known.add(id);
        extra.push(clip);
      }
    }
  }
  return extra;
}

const previewCache = new WeakMap<Entry, { count: number; excerpt: string }>();
export function notePreview(n: Entry) {
  const cached = previewCache.get(n);
  if (cached) return cached;
  const { demos } = demoIndex(n.text, n.document?.pages ?? [], n.document?.demoProgress);
  const excerpt = demos.length
    ? parseBody(n.text)
        .blocks.filter((b) => b.kind === "markdown")
        .map((b) => b.source)
        .join(" ")
        .trim() || demos.map((d) => d.spec.title).join(" · ")
    : n.text || n.document?.pages.find(p => p.excerpt)?.answer || contentPreview(n.document?.board);
  const result = {
    count: demos.length,
    excerpt: plainProse(photoSummary(excerpt))
      .slice(0, 1200)
      .replace(
        /(^|\n)\s*(?:\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])(?=\s*(?:\n|$))/g,
        (_, lead) => lead + "[公式]",
      )
      .replace(/\$([^$\n]+)\$|\\\((.+?)\\\)/g, (_, a, b) => a ?? b)
      .replace(/^\s*\|?:?---+:?\s*\|.*$/gm, "")
      .replace(/\|/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  };
  previewCache.set(n, result);
  return result;
}

export const maxNoteBytes = 32 * 1024 * 1024;
const tooLarge = "单篇知时笔记文件最大为 32 MB。";
function checkSize(s: string) {
  if (
    s.length > maxNoteBytes ||
    new TextEncoder().encode(s).length > maxNoteBytes
  )
    throw Error(tooLarge);
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("笔记内容不完整或格式无效，请检查文件。");
}
function str(s: unknown, required = false, max = 2000000) {
  check(typeof s === "string" && s.length <= max && (!required || s.trim()));
  return s;
}
function strings(a: unknown) {
  if (a === undefined) return;
  check(Array.isArray(a) && a.length <= 4096);
  return a.map((v) => str(v, true, 1000));
}
function body(a: unknown) {
  check(Array.isArray(a) && a.length <= 4096);
  const raw = a
    .map((b) => {
      check(b && (b.kind === "markdown" || b.kind === "interactive"));
      return str(b.source, b.kind === "interactive");
    })
    .join("");
  const text = str(raw, true);
  const actual = parseBody(text).blocks;
  check(
    actual.length === a.length &&
      actual.every((b, i) => b.kind === a[i].kind && b.source === a[i].source),
  );
  return text;
}
export function image(s: unknown) {
  if (s === undefined) return;
  check(
    typeof s === "string" &&
      /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(s),
  );
  const header = atob(s.slice(22, 54));
  check(header.length === 24 && header.slice(12, 16) === "IHDR");
  const size = new DataView(
    Uint8Array.from(header, (c) => c.charCodeAt(0)).buffer,
  );
  const pixels = size.getUint32(16) * size.getUint32(20);
  check(pixels > 0 && pixels <= 40000000);
  return s;
}

// 便携文件只收录这一篇的内容。库内记录 ID、来源会话、跨笔记链接和配置均不出库。
export function checkedProgress(text: string, raw: unknown) {
  if (!Array.isArray(raw) || !raw.length) return;
  return validatedProgress(raw, parseBody(text).clips);
}

export function encodeNote(entry: Entry) {
  const { document: d, text, question } = readableNote(entry);
  const assets = usedAssets(text, d.pages, d.assets);
  const layout = entry.id && entry.source?.threadId && d.pages.length && !localOnly(entry)
    ? supplementLayout(text, d.layout) : d.layout;
  const data = JSON.stringify({
    format: "zhishi-note",
    ...(d.board ? { board: readBoard(d.board,image), localOnly: localOnly(entry) || undefined } : {}),
    version: d.board ? 5 : localOnly(entry) ? 4 :
      (d.layout?.widths.length ?? 1) > 1 ||
      d.pages.some((p) => (p.layout?.widths.length ?? 1) > 1)
        ? 3
        : assets
          ? 2
          : 1,
    layout: portableLayout(text, layout),
    assets,
    title: d.title,
    section: d.section,
    tags: d.tags,
    points: d.points,
    question,
    blocks: parseBody(text).blocks,
    demoProgress: checkedProgress(text, d.demoProgress),
    pages: d.pages.map((p) => ({
      excerpt: p.excerpt === undefined ? undefined : readExcerpt(p.excerpt),
      question: p.question,
      tags: p.tags,
      layout: portableLayout(p.answer, p.layout),
      blocks: parseBody(p.answer).blocks,
      demoProgress: checkedProgress(p.answer, p.demoProgress),
      picture: p.picture,
      missing: p.missing,
    })),
  });
  // 文件必须能被当前版本重新完整打开。
  decodeNote(data, entry.day);
  return data;
}
export function decodeNote(raw: string, day: string): SavedNote {
  checkSize(raw);
  let file;
  try {
    file = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("无法读取文件，请选择知时导出的 .zsn 笔记。");
  }
  check(file?.format === "zhishi-note");
  if (file.version !== 1 && file.version !== 2 && file.version !== 3 && file.version !== 4 && file.version !== 5)
    throw Error("当前版本无法打开这种知时笔记，请检查版本。");
  const board = file.version === 5 ? readBoard(file.board,image) : undefined;
  check(board || file.board === undefined);
  const privateNote = file.version === 4 || (file.version === 5 && file.localOnly === true);
  check(Array.isArray(file.pages) && file.pages.length <= 2048);
  const pages: StudyPage[] = [];
  for (const p of file.pages) {
    check(
      p &&
        (p.missing === undefined || typeof p.missing === "boolean") &&
        !(p.missing && p.picture),
    );
    const answer = body(p.blocks);
    const progress = checkedProgress(answer, p.demoProgress);
    check(p.excerpt === undefined || privateNote);
    pages.push({
      ...(p.excerpt === undefined ? {} : { excerpt: readExcerpt(p.excerpt) }),
      question: str(p.question, true),
      answer,
      ...(progress && {demoProgress: progress}),
      ...(p.layout === undefined
        ? {}
        : { layout: importLayout(answer, p.layout, file.version) }),
      tags: strings(p.tags),
      picture: image(p.picture),
      missing: p.missing,
    });
  }
  const text = ((privateNote && pages.some(p => p.excerpt)) || hasWriting(board)) && Array.isArray(file.blocks) && !file.blocks.length ? "" : body(file.blocks);
  let assets: Assets | undefined;
  if (file.version === 2 || (file.version >= 3 && file.assets !== undefined)) {
    check(
      file.assets &&
        typeof file.assets === "object" &&
        !Array.isArray(file.assets),
    );
    const pairs = Object.entries(file.assets);
    check(pairs.length > 0 && pairs.length <= 256);
    assets = {};
    for (const [key, bytes] of pairs) {
      check(assetId(key) && typeof bytes === "string");
      assets[key] = image(bytes)!;
    }
    check(
      Object.keys(usedAssets(text, pages, assets) ?? {}).length ===
        pairs.length,
    );
  }
  const section = sectionPath(str(file.section, false, 1024));
  const progress = checkedProgress(text, file.demoProgress);
  check(section.split("/").length <= 64);
  return {
    id: "",
    kind: "知识笔记",
    day,
    text,
    question: file.question === undefined ? undefined : str(file.question),
    document: {
      version: 1,
      ...(progress && {demoProgress: progress}),
      ...(privateNote ? { localOnly: true as const } : {}),
      ...(board ? {board} : {}),
      ...(assets ? { assets } : {}),
      ...(file.layout === undefined
        ? {}
        : { layout: importLayout(text, file.layout, file.version) }),
      title: str(file.title, true, 240),
      section,
      tags: strings(file.tags),
      points: strings(file.points),
      pages,
    },
  };
}
