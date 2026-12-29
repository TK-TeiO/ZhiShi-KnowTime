import {imeKey} from "./noteKeys";
import {useContext} from "react";
import {EditHistory} from "./useNoteSession";
import { useLayoutEffect, useRef, useState } from "react";
import {
  Columns2,
  PanelLeftOpen,
  PanelRightOpen,
  ArrowRight,
  ArrowDown,
  ImagePlus,
  Sigma,
  GripVertical,
  ArrowUp,
  ArrowLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CirclePlay,
  Code,
  Heading2,
  Plus,
  Redo2,
  Table2,
  Trash2,
  Undo2,
} from "lucide-react";
import { EquationInput } from "./Equation";
import { NoteImage, localImage } from "./NoteImage";
import { TableEditor } from "./TableEditor";
import { SnippetEditor } from "./SnippetEditor";
import { readSnippet, snippetSource, type Snippet } from "./noteSnippets";
import { inform } from "./PromptHost";
import {
  gridSource,
  emptyGrid,
  pasteGrid,
  readGrid,
  displayTex,
  readPhoto,
  photoBlock,
  type Photo,
  type Grid,
  type Assets,
} from "./richBlocks";
import "./richNotes.css";
import { SmartUI } from "./SmartUI";
import { DemoBoundary, DemoPage } from "./DemoSession";
import { StudyContent } from "./StudyContent";
import { Divider, laneStyle, LaneJump } from "./NoteFlow";
import {
  maxLanes,
  equalWidths,
  laneWidths,
  unpackLayout,
  packLayout,
  type Layout,
} from "./noteLayout";
import { pageCells, type Demo, type NoteBlock } from "./noteFormat";

export function DemoDeck({
  demos,
  jump,
  back,
  repair,
}: {
  demos: Demo[];
  jump: (page: number) => void;
  back?: () => void;
  repair?: () => void;
}) {
  const [selected, pick] = useState(0);
  const i = Math.min(selected, demos.length - 1);
  if (i < 0) return null;
  const item = demos[i],
    page = item.pages[0];
  return (
    <div className="kn-deck">
      <div className="kn-deck-bar">
        {back ? (
          <button className="ks-return" onClick={back}>
            <ArrowLeft />
            返回笔记
          </button>
        ) : (
          <strong>
            <CirclePlay />
            原问答中的演示
          </strong>
        )}
        <span className="spacer" />
        {demos.length > 1 && (
          <>
            <button
              aria-label="上一个演示"
              disabled={!i}
              onClick={() => pick(i - 1)}
            >
              <ChevronLeft />
            </button>
            <select
              aria-label="选择演示"
              value={i}
              onChange={(e) => pick(Number(e.target.value))}
            >
              {demos.map((d, j) => (
                <option key={j} value={j}>
                  {j + 1} / {demos.length}　{d.spec.title}
                </option>
              ))}
            </select>
            <button
              aria-label="下一个演示"
              disabled={i === demos.length - 1}
              onClick={() => pick(i + 1)}
            >
              <ChevronRight />
            </button>
          </>
        )}
        {repair ? (
          <button className="primary" onClick={repair}>
            补回到草稿
          </button>
        ) : (
          <button className="kn-origin" onClick={() => jump(page)}>
            {page < 0 ? "核心笔记" : "问答 " + (page + 1)}
            <ArrowUpRight />
          </button>
        )}
      </div>
      <DemoPage.Provider value={{page}}>
        <DemoBoundary key={item.fence} spec={item.spec} slot={item.slot ?? 0}>
          <SmartUI spec={item.spec} />
        </DemoBoundary>
      </DemoPage.Provider>
    </div>
  );
}

type Slot = { lane: number; at: number };
type Piece = NoteBlock & {
  id: string;
  lane: number;
  key: number;
  tex?: string;
  grid?: Grid;
  photo?: Photo;
  code?: Snippet;
};
type Props = {
  value: string;
  label: string;
  layout?: Layout;
  change: (s: string, layout?: Layout) => void;
  extras?: Demo[];
  assets: Assets;
  attach: (a: Assets) => void;
  pictures: { page: number; src: string }[];
  busy: (state: boolean) => void;
};
type Snapshot = {
  blocks: Piece[];
  text: string;
  layout?: Layout;
  widths: number[];
  lane: number;
};
const mathSource = (s: string) => "$$\n" + s + "\n$$";
const md = (source: string): NoteBlock => ({ kind: "markdown", source });
const blockTitle = (b: Piece) =>
  b.kind === "interactive"
    ? "交互演示"
    : b.photo
      ? "图片"
      : b.grid
        ? "表格"
        : b.tex !== undefined
          ? "公式"
          : /^(\x60{3}|~~~)/.test(b.source)
            ? "代码"
            : "文字";

export function NoteEditor({
  value,
  layout,
  label,
  change,
  extras = [],
  assets,
  attach,
  pictures,
  busy,
}: Props) {
  const next = useRef(0);
  function piece(b: NoteBlock): Piece {
    const source = b.source.replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, "");
    const base = {
      ...b,
      id: crypto.randomUUID(),
      lane: 0,
      source,
      key: next.current++,
    };
    if (b.kind !== "markdown") return base;
    const photo = readPhoto(source);
    if (photo) return { ...base, photo };
    const code=readSnippet(source);
    if(code)return {...base,code};
    const tex = displayTex(source);
    if (tex !== undefined) return { ...base, tex };
    const grid = readGrid(source);
    return grid ? { ...base, grid } : base;
  }
  function parts(s: string, layout?: Layout, lane = 0) {
    const blocks = pageCells(s, layout).map((b) => ({
      ...piece(b),
      id: layout || lane === 0 ? b.id : crypto.randomUUID(),
      lane: layout ? b.lane : lane,
    }));
    return blocks.length ? blocks : [{ ...piece(md(s)), lane }];
  }
  const [pieces, setPieces] = useState(() => parts(value, layout));
  const [widths, setWidths] = useState(() =>
    unpackLayout(value, layout) ? layout!.widths : [1],
  );
  const [selected, selectLane] = useState(0);
  const lane = Math.min(selected, widths.length - 1);
  const multi = widths.length > 1;
  const activeSource = () =>
    pieces
      .filter((b) => b.lane === lane)
      .map((b) => b.source)
      .join("\n\n");
  const [rawText, setRawText] = useState("");
  const [raw, showRaw] = useState(false);
  const unified=useContext(EditHistory);
  // Refresh content on undo without remounting the editor or closing source mode.
  const restored=useRef(unified?.epoch);
  useLayoutEffect(()=>{
    if(unified?.epoch===restored.current)return;
    restored.current=unified?.epoch;
    const updated=parts(value,layout);
    const keys=new Map(pieces.map(p=>[p.id,p.key]));
    const sizes=unpackLayout(value,layout)?layout!.widths:[1];
    setPieces(updated.map(p=>({...p,key:keys.get(p.id)??p.key})));
    setWidths(sizes);
    if(raw)setRawText(sizes.length===1?value:updated.filter(p=>p.lane===Math.min(lane,sizes.length-1)).map(p=>p.source).join("\n\n"));
    lastEdited.current=undefined;
    cursor.current=undefined;
  },[unified?.epoch]);
  const [past, undo] = useState<Snapshot[]>([]);
  const [future, redo] = useState<Snapshot[]>([]);
  const area = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const lastEdited = useRef<number | undefined>(undefined);
  const cursor = useRef<number | undefined>(undefined);
  const loading = useRef(false);
  const [pending, wait] = useState(false);
  const [drop, setDrop] = useState<Slot | null>(null);
  const [sizing, setSizing] = useState<number[]>();
  function blur() {
    lastEdited.current = undefined;
  }
  function snapshot() {
    return { blocks: pieces, text: value, layout, widths, lane };
  }
  function commit(blocks: Piece[], typing?: number, nextWidths = widths) {
    if (!blocks.length) blocks = [piece(md(""))];
    if (!unified && (typing === undefined || lastEdited.current !== typing))
      undo((old) => [...old.slice(-19), snapshot()]);
    lastEdited.current = typing;
    redo([]);
    const ordered = blocks.slice().sort((a, b) => a.lane - b.lane);
    setPieces(ordered);
    setWidths(nextWidths);
    const data = packLayout(ordered, nextWidths);
    change(data.text, data.layout);
  }
  function history(forward: boolean) {
    if(unified){unified.step(forward);return}
    const stack = forward ? future : past;
    if (!stack.length) return;
    (forward ? undo : redo)((old) => [...old, snapshot()]);
    (forward ? redo : undo)(stack.slice(0, -1));
    const item = stack.at(-1)!;
    setPieces(item.blocks);
    setWidths(item.widths);
    selectLane(item.lane);
    change(item.text, item.layout);
    cursor.current = undefined;
    blur();
  }
  function codeParts(source: string) {
    const rest = pieces.filter((b) => b.lane !== lane);
    const own = pieces.filter((b) => b.lane === lane);
    const next = parts(source).map((b) => {
      const match = own.findIndex((old) => old.source === b.source);
      return {
        ...b,
        lane,
        id: match < 0 ? crypto.randomUUID() : own.splice(match, 1)[0].id,
      };
    });
    return [...rest, ...next];
  }
  function toggleCode() {
    if (!raw) setRawText(multi ? activeSource() : value);
    showRaw(!raw);
    blur();
  }
  function choose(n: number) {
    selectLane(n);
    cursor.current = undefined;
  }
  function addLane(n: number) {
    if (widths.length >= maxLanes || pending) return;
    commit(
      pieces.map((p) => (p.lane >= n ? { ...p, lane: p.lane + 1 } : p)),
      undefined,
      laneWidths(widths,n),
    );
    choose(n);
    requestAnimationFrame(() =>
      area.current
        ?.querySelector<HTMLElement>('[data-lane="' + n + '"]')
        ?.scrollIntoView({ inline: "nearest", block: "nearest" }),
    );
  }
  function merge(n: number) {
    if (!multi || pending) return;
    const to = Math.max(0, n - 1);
    commit(
      pieces.map((p) =>
        p.lane >= n ? { ...p, lane: Math.max(0, p.lane - 1) } : p,
      ),
      undefined,
      laneWidths(widths,n,true),
    );
    choose(to);
  }
  function replace(b: Piece, patch: Partial<Piece>, typing = true) {
    commit(
      pieces.map((p) => (p === b ? { ...p, ...patch } : p)),
      typing ? b.key : undefined,
    );
  }
  function reveal(key: number) {
    cursor.current = key;
    requestAnimationFrame(() => {
      const el = area.current?.querySelector<HTMLElement>(
        '[data-piece="' + key + '"]',
      );
      el?.scrollIntoView({ block: "nearest" });
      const first = el?.querySelector<HTMLTextAreaElement>("textarea");
      first?.focus({ preventScroll: true });
      if (first?.getAttribute("aria-label") === "公式源码") first.select();
    });
  }
  function move(i: number, to: number) {
    if (!pieces[to] || pieces[to].lane !== pieces[i].lane) return;
    const copy = pieces.slice();
    copy.splice(to, 0, ...copy.splice(i, 1));
    commit(copy);
    selectLane(pieces[i].lane);
    reveal(pieces[i].key);
  }
  function transfer(i: number, { lane: n, at }: Slot) {
    const target = at > i ? at - 1 : at;
    if (n < 0 || n >= widths.length || (n === pieces[i].lane && target === i))
      return;
    const copy = pieces.slice();
    const [item] = copy.splice(i, 1);
    copy.splice(target, 0, { ...item, lane: n });
    commit(copy);
    selectLane(n);
    reveal(item.key);
  }
  function insert(blocks: Piece[], slot?: Slot) {
    const n = slot?.lane ?? lane;
    const items = pieces.slice();
    const active = items.findIndex(
      (p) => p.key === cursor.current && p.lane === n,
    );
    const at = slot?.at ?? (active < 0 ? items.length : active + 1);
    const next = blocks.map((b) => ({ ...b, lane: n }));
    if (items.length === 1 && !items[0].source.trim())
      items.splice(0, 1, ...next);
    else items.splice(at, 0, ...next);
    selectLane(n);
    commit(items);
    reveal(next[0].key);
  }
  function add(b: NoteBlock) {
    insert([piece(b)]);
  }
  function inline() {
    const el = area.current?.querySelector<HTMLTextAreaElement>(
      '[data-piece="' + cursor.current + '"] textarea[data-prose]',
    );
    const block = pieces.find((p) => p.key === cursor.current);
    if (!el || !block) {
      add(md("$x^2$"));
      return;
    }
    const start = el.selectionStart,
      end = el.selectionEnd;
    const tex = el.value.slice(start, end) || "x^2";
    replace(
      block,
      {
        source:
          el.value.slice(0, start) + "$" + tex + "$" + el.value.slice(end),
      },
      false,
    );
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + 1, start + tex.length + 1);
    });
  }
  function addImages(data: string[], at?: Slot) {
    const pool = { ...assets };
    const ids = new Map(Object.entries(pool).map(([id, data]) => [data, id]));
    const blocks = data.map((src) => {
      const id = ids.get(src) ?? crypto.randomUUID();
      ids.set(src, id);
      pool[id] = src;
      return piece(
        md(photoBlock({ id, width: 72, position: 50, alt: "", caption: "" })),
      );
    });
    if (
      Object.keys(pool).length > 256 ||
      Object.values(pool).reduce((total, data) => total + data.length, 0) >
        30 * 1024 * 1024
    ) {
      inform(
        "图片过多",
        "正文图片最多 256 张，编码后共 30 MB。请缩小图片或拆成多篇保存。",
      );
      return;
    }
    attach(pool);
    insert(blocks, at);
  }
  const latest = useRef(addImages);
  useLayoutEffect(() => {
    latest.current = addImages;
  });
  async function files(list: File[], at?: Slot) {
    if (loading.current || !list.length) return;
    if (list.length > 10)
      return inform("一次最多插入 10 张图片", "请分批选择。");
    loading.current = true;
    wait(true);
    busy(true);
    try {
      const data: string[] = [];
      for (const f of list) {
        data.push(await localImage(f));
        if (!area.current) return;
      }
      latest.current(data, at);
    } catch (e) {
      if (area.current)
        inform(
          "未插入图片",
          e instanceof Error && !(e instanceof DOMException)
            ? e.message
            : "无法读取图片，请检查文件后重试。",
        );
    } finally {
      loading.current = false;
      if (area.current) {
        wait(false);
        busy(false);
      }
    }
  }
  useLayoutEffect(
    () => () => {
      if (loading.current) busy(false);
    },
    [busy],
  );
  useLayoutEffect(() => {
    const paper = area.current?.closest<HTMLElement>(".ks-paper");
    if (!paper || raw) return;
    function paste(e: ClipboardEvent) {
      if (
        e.defaultPrevented ||
        paper!.hidden ||
        document.querySelector(".zs-prompt[open], .nc-dialog[open]")
      )
        return;
      const dt = e.clipboardData;
      if (!dt) return;
      const images = Array.from(dt.files).filter((f) =>
        f.type.startsWith("image/"),
      );
      const plain = dt.getData("text/plain");
      const field = e.target instanceof HTMLElement ? e.target : null;
      if (field?.closest(".nt-grid,.ns-edit,.nf-edit") && plain) return;
      if (
        field?.matches("[data-prose]") &&
        plain.includes("\t") &&
        field instanceof HTMLTextAreaElement &&
        !field.value.trim()
      ) {
        const values = pasteGrid(emptyGrid(1, 1), 0, 0, plain);
        if (values) {
          const b = pieces.find((p) => p.key === cursor.current);
          if (b && !b.source.trim()) {
            e.preventDefault();
            replace(b, { source: gridSource(values), grid: values }, false);
            return;
          }
        }
        // Preserve over-limit text instead of importing an accompanying screenshot.
        return;
      }
      if (images.length) {
        e.preventDefault();
        void files(images);
      }
    }
    paper.addEventListener("paste", paste);
    return () => paper.removeEventListener("paste", paste);
  });
  function pointerIndex(x: number, y: number) {
    const elements = Array.from(
      area.current?.querySelectorAll<HTMLElement>("[data-lane]") ?? [],
    );
    const target =
      elements.find((el) => el.getBoundingClientRect().right + 6 >= x) ??
      elements.at(-1);
    const n = Number(target?.dataset.lane ?? 0);
    const items = target ?? area.current;
    const next = Array.from(
      items?.querySelectorAll<HTMLElement>("[data-piece]") ?? [],
    ).find((el) => {
      const rect = el.getBoundingClientRect();
      return y < rect.top + rect.height / 2;
    });
    const at = next
      ? pieces.findIndex((p) => p.key === Number(next.dataset.piece))
      : pieces.length;
    return { lane: n, at };
  }
  function fileIndex(e: React.DragEvent<HTMLDivElement>) {
    return e.target === area.current && !e.clientY
      ? { at: pieces.length, lane }
      : pointerIndex(e.clientX, e.clientY);
  }
  function dragOver(e: React.DragEvent<HTMLDivElement>) {
    if (raw || pending || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setDrop(fileIndex(e));
  }
  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDrop(null);
    if (raw || pending) return;
    void files(Array.from(e.dataTransfer.files), fileIndex(e));
  }
  const scroll = useRef<HTMLDivElement>(null);
  const many =
    multi ||
    pieces.length > 1 ||
    pieces.some(
      (b) =>
        b.kind === "interactive" || b.photo || b.grid || b.code || b.tex !== undefined,
    );
  const renderBlock = (b: Piece, i: number) => (
    <div
      key={b.key}
      data-piece={b.key}
      data-drop={
        drop?.at === i
          ? "before"
          : !multi && drop?.at === pieces.length && i === drop.at - 1
            ? "after"
            : undefined
      }
      onFocusCapture={() => {
        selectLane(b.lane);
        cursor.current = b.key;
      }}
    >
      {many && (
        <div className="kn-tools kn-block-head">
          <span
            title="拖动调整顺序"
            className="nr-grip"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const paper = area.current?.closest(".ks-paper");
              if (paper) {
                const rect = paper.getBoundingClientRect();
                if (e.clientY < rect.top + 52) paper.scrollBy(0, -18);
                else if (e.clientY > rect.bottom - 45) paper.scrollBy(0, 18);
              }
              const row = scroll.current;
              if (row) {
                const bounds = row.getBoundingClientRect();
                if (e.clientX < bounds.left + 24) row.scrollBy(-25, 0);
                else if (e.clientX > bounds.right - 24) row.scrollBy(25, 0);
              }
              setDrop(pointerIndex(e.clientX, e.clientY));
            }}
            onPointerUp={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const at = pointerIndex(e.clientX, e.clientY);
              e.currentTarget.releasePointerCapture(e.pointerId);
              setDrop(null);
              transfer(i, at);
            }}
            onLostPointerCapture={() => setDrop(null)}
          >
            <GripVertical />
          </span>
          <small>
            {blockTitle(b)} · {i + 1}
          </small>
          <span className="spacer" />
          {multi && (
            <>
              <button
                title="移到左栏"
                disabled={!b.lane}
                onClick={() =>
                  transfer(i, { lane: b.lane - 1, at: pieces.length })
                }
              >
                <ArrowLeft />
              </button>
              <button
                title="移到右栏"
                disabled={b.lane === widths.length - 1}
                onClick={() =>
                  transfer(i, { lane: b.lane + 1, at: pieces.length })
                }
              >
                <ArrowRight />
              </button>
            </>
          )}
          <button
            title="上移内容块"
            disabled={pieces[i - 1]?.lane !== b.lane}
            onClick={() => move(i, i - 1)}
          >
            <ArrowUp />
          </button>
          <button
            title="下移内容块"
            disabled={pieces[i + 1]?.lane !== b.lane}
            onClick={() => move(i, i + 1)}
          >
            <ArrowDown />
          </button>
          <button
            title="移除内容块"
            className="kn-delete"
            onClick={() => commit(pieces.filter((p) => p !== b))}
          >
            <Trash2 />
          </button>
        </div>
      )}
      {b.kind === "interactive" ? (
        <StudyContent text={b.source} />
      ) : b.photo ? (
        <NoteImage
          photo={b.photo}
          src={assets[b.photo.id]}
          change={(photo, typing) =>
            replace(b, { source: photoBlock(photo), photo }, !!typing)
          }
          blur={blur}
        />
      ) : b.code ? (
        <SnippetEditor code={b.code} blur={blur}
          change={(code,typing)=>replace(b,{code,source:snippetSource(code)},!!typing)}/>
      ) : b.tex !== undefined ? (
        <EquationInput
          value={b.tex}
          onChange={(tex) => replace(b, { tex, source: mathSource(tex) })}
          blur={blur}
        />
      ) : b.grid ? (
        <TableEditor
          grid={b.grid}
          update={(grid, typing) =>
            replace(b, { grid, source: gridSource(grid) }, !!typing)
          }
          blur={blur}
        />
      ) : (
        <>
          <textarea
            data-prose
            aria-label={i ? label + " · " + (i + 1) : label}
            placeholder="写下你的想法，支持 Markdown、行内公式和粘贴图片"
            value={b.source}
            onBlur={blur}
            onChange={(e) => replace(b, { source: e.target.value })}
          />
          {/\$[^$\n]+\$|\\\(.+?\\\)/.test(b.source) &&
            blockTitle(b) === "文字" && (
              <div className="nb-markdown nf-inline-preview">
                <StudyContent text={b.source} />
              </div>
            )}
        </>
      )}
    </div>
  );
  return (
    <div
      className="kn-editor"
      ref={area}
      data-mixed={many && !raw}
      onDragOver={dragOver}
      onDrop={handleDrop}
      onDragEnd={() => setDrop(null)}
      onDragLeave={(e) => {
        if (
          !(e.relatedTarget instanceof Node) ||
          !e.currentTarget.contains(e.relatedTarget)
        )
          setDrop(null);
      }}
      onKeyDown={(e) => {
        if (raw || imeKey(e.nativeEvent)) return;
        if (
          (e.ctrlKey || e.metaKey) &&
          !e.altKey &&
          ["z", "y"].includes(e.key.toLowerCase()) &&
          !(
            e.target instanceof HTMLInputElement ||
            e.target instanceof HTMLTextAreaElement
          )
        ) {
          e.preventDefault();
          history(e.key.toLowerCase() === "y" || e.shiftKey);
          return;
        }
        if (e.altKey && e.code === "Equal") {
          e.preventDefault();
          add(md(mathSource("")));
        }
      }}
    >
      <div
        className="kn-tools nr-toolstrip"
        role="toolbar"
        aria-label="插入与编辑内容块"
      >
        {!raw && (
          <>
            <button title="添加文字块" onClick={() => add(md(""))}>
              <Plus />
              文字
            </button>
            <button
              title="添加小标题"
              aria-label="小标题"
              onClick={() => add(md("## 小标题"))}
            >
              <Heading2 />
            </button>
            <i />
            <button
              title="添加独立公式 (Alt+=)"
              onClick={() => add(md(mathSource("")))}
            >
              <Sigma />
              公式
            </button>
            <button title="将选中的文字转换为行内公式" onClick={inline}>
              行内
            </button>
            <button
              title="插入图片，也可拖入或粘贴"
              disabled={pending}
              onClick={() => input.current?.click()}
            >
              <ImagePlus />
              {pending ? "处理中" : "图片"}
            </button>
            <input
              hidden
              type="file"
              multiple
              aria-label="插入本机图片"
              ref={input}
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                void files(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            {pictures.length > 0 && (
              <select
                value=""
                aria-label="复用题图"
                onChange={(e) => {
                  if (e.target.value)
                    addImages([pictures[+e.target.value].src]);
                }}
              >
                <option value="">复用题图</option>
                {pictures.map((p, i) => (
                  <option value={i} key={i}>
                    问答 {p.page + 1} 的题图
                  </option>
                ))}
              </select>
            )}
            <button
              title="添加表格"
              onClick={() => add(md(gridSource(emptyGrid())))}
            >
              <Table2 />
              表格
            </button>
            <button
              title="添加代码块"
              onClick={() => add(md(snippetSource({language:"",body:""})))}
            >
              <Code />
              代码
            </button>
            {extras.length > 0 && (
              <select
                value=""
                aria-label="插入原问答演示"
                onChange={(e) => {
                  if (e.target.value)
                    add({
                      kind: "interactive",
                      source: extras[Number(e.target.value)].fence,
                    });
                }}
              >
                <option value="">插入演示</option>
                {extras.map((d, i) => (
                  <option value={i} key={i}>
                    {d.spec.title}
                  </option>
                ))}
              </select>
            )}
            <button
              title="在当前栏右侧加一栏"
              disabled={pending || widths.length >= maxLanes}
              onClick={() => addLane(lane + 1)}
            >
              <Columns2 />
              {multi ? "加栏" : "分栏"}
            </button>
            {multi&&<select aria-label="分栏比例" value="" onChange={e=>{
              const ratio=e.currentTarget.value;
              if(ratio)commit(pieces,undefined,ratio==="even"?equalWidths(widths.length):
                ratio==="wide-left"?[4/3,2/3]:[2/3,4/3]);
            }}>
              <option value="">栏宽比例</option>
              <option value="even">全部等宽</option>
              {widths.length===2&&<>
                <option value="wide-left">左宽 2∶1</option>
                <option value="wide-right">右宽 1∶2</option>
              </>}
            </select>}
            <span className="spacer" />
            <button
              aria-label="撤销内容修改"
              title="撤销"
              disabled={unified?!unified.canUndo:!past.length}
              onClick={() => history(false)}
            >
              <Undo2 />
            </button>
            <button
              aria-label="重做内容修改"
              title="重做"
              disabled={unified?!unified.canRedo:!future.length}
              onClick={() => history(true)}
            >
              <Redo2 />
            </button>
          </>
        )}
        <button aria-pressed={raw} disabled={pending} onClick={toggleCode}>
          {raw ? "返回内容块" : "源码"}
        </button>
      </div>
      {raw ? (
        <>
          {multi && (
            <small className="zl-raw">
              编辑第 {lane + 1} 栏的 Markdown，其他栏保持不变
            </small>
          )}
          <textarea
            aria-label={label}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              commit(codeParts(e.target.value), -1);
            }}
          />
        </>
      ) : multi ? (
        <>
          <LaneJump row={scroll} widths={widths} pick={choose} />
          <div className="zl-scroll" ref={scroll}>
            <div className="zl-grid" style={laneStyle(sizing ?? widths)}>
              {widths.map((_, n) => {
                const own = pieces.filter((b) => b.lane === n);
                return (
                  <section
                    key={n}
                    data-lane={n}
                    data-drop-lane={
                      (drop?.lane === n && drop.at === pieces.length) ||
                      undefined
                    }
                    className={"zl-edit" + (lane === n ? " selected" : "")}
                    onPointerDown={() => {
                      if (n !== lane) choose(n);
                    }}
                  >
                    <div className="zl-head">
                      <button
                        aria-pressed={n === lane}
                        onClick={() => choose(n)}
                      >
                        第 {n + 1} 栏 · {Math.round((sizing??widths)[n]/widths.length*100)}%
                      </button>
                      <span className="spacer" />
                      <button
                        disabled={pending || widths.length >= maxLanes}
                        title="在左侧加栏"
                        onClick={() => addLane(n)}
                      >
                        <PanelLeftOpen />
                      </button>
                      <button
                        disabled={pending || widths.length >= maxLanes}
                        title="在右侧加栏"
                        onClick={() => addLane(n + 1)}
                      >
                        <PanelRightOpen />
                      </button>
                      <button
                        disabled={pending}
                        title={
                          n
                            ? "合并到左栏，保留全部内容"
                            : "合并到右栏，保留全部内容"
                        }
                        onClick={() => merge(n)}
                      >
                        <Columns2 />
                      </button>
                    </div>
                    {own.map((b) => renderBlock(b, pieces.indexOf(b)))}
                    <button
                      className="zl-add"
                      onClick={() =>
                        insert([piece(md(""))], { at: pieces.length, lane: n })
                      }
                    >
                      <Plus />
                      {own.length ? "添加文字" : "写点什么，或拖入内容块"}
                    </button>
                    {n < widths.length - 1 && (
                      <Divider
                        index={n}
                        widths={widths}
                        preview={setSizing}
                        save={(w) => commit(pieces, undefined, w)}
                      />
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        pieces.map(renderBlock)
      )}
    </div>
  );
}
