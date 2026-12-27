import { useLayoutEffect, useRef, useState } from "react";
import {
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
import { StudyContent } from "./StudyContent";
import { parseBody, type Demo, type NoteBlock } from "./noteFormat";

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
      <SmartUI key={item.fence} spec={item.spec} />
    </div>
  );
}

type Piece = NoteBlock & {
  key: number;
  tex?: string;
  grid?: Grid;
  photo?: Photo;
};
type Props = {
  value: string;
  label: string;
  change: (s: string) => void;
  extras?: Demo[];
  assets: Assets;
  attach: (a: Assets) => void;
  pictures: { page: number; src: string }[];
  busy: (state: boolean) => void;
};
type Snapshot = { blocks: Piece[]; text: string };
function join(pieces: Piece[]) {
  return pieces
    .map((p) => p.source)
    .filter((s) => s.trim())
    .join("\n\n");
}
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
    const base = { ...b, source, key: next.current++ };
    if (b.kind !== "markdown") return base;
    const photo = readPhoto(source);
    if (photo) return { ...base, photo };
    const tex = displayTex(source);
    if (tex !== undefined) return { ...base, tex };
    const grid = readGrid(source);
    return grid ? { ...base, grid } : base;
  }
  function parts(s: string) {
    const blocks = parseBody(s, true)
      .blocks.filter((b) => b.source.trim())
      .map(piece);
    return blocks.length ? blocks : [piece(md(s))];
  }
  const [pieces, setPieces] = useState(() => parts(value));
  const [raw, showRaw] = useState(false);
  const [past, undo] = useState<Snapshot[]>([]);
  const [future, redo] = useState<Snapshot[]>([]);
  const area = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const lastEdited = useRef<number | undefined>(undefined);
  const cursor = useRef<number | undefined>(undefined);
  const loading = useRef(false);
  const [pending, wait] = useState(false);
  const [drop, setDrop] = useState<number | null>(null);
  function blur() {
    lastEdited.current = undefined;
  }
  function commit(blocks: Piece[], typing?: number) {
    if (!blocks.length) blocks = [piece(md(""))];
    if (typing === undefined || lastEdited.current !== typing)
      undo((old) => [...old.slice(-19), { blocks: pieces, text: value }]);
    lastEdited.current = typing;
    redo([]);
    setPieces(blocks);
    change(join(blocks));
  }
  function history(forward: boolean) {
    const stack = forward ? future : past;
    if (!stack.length) return;
    (forward ? undo : redo)((old) => [...old, { blocks: pieces, text: value }]);
    (forward ? redo : undo)(stack.slice(0, -1));
    const item = stack[stack.length - 1];
    setPieces(item.blocks);
    change(item.text);
    blur();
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
    if (i < 0 || to === i || to < 0 || to >= pieces.length) return;
    const copy = pieces.slice();
    copy.splice(to, 0, ...copy.splice(i, 1));
    commit(copy);
    reveal(pieces[i].key);
  }
  function insert(blocks: Piece[], at?: number) {
    const items = pieces.slice();
    const active = items.findIndex((p) => p.key === cursor.current);
    const i = at ?? (active < 0 ? items.length : active + 1);
    if (items.length === 1 && !items[0].source.trim())
      items.splice(0, 1, ...blocks);
    else items.splice(i, 0, ...blocks);
    commit(items);
    reveal(blocks[0].key);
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
  function addImages(data: string[], at?: number) {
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
  async function files(list: File[], at?: number) {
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
        document.querySelector(".zs-prompt[open]")
      )
        return;
      const dt = e.clipboardData;
      if (!dt) return;
      const images = Array.from(dt.files).filter((f) =>
        f.type.startsWith("image/"),
      );
      const plain = dt.getData("text/plain");
      const field = e.target instanceof HTMLElement ? e.target : null;
      if (field?.closest(".nt-grid") && plain.includes("\t")) return;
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
      }
      if (images.length) {
        e.preventDefault();
        void files(images);
      }
    }
    paper.addEventListener("paste", paste);
    return () => paper.removeEventListener("paste", paste);
  });
  function pointerIndex(y: number) {
    const items = area.current?.querySelectorAll<HTMLElement>(
      ":scope > [data-piece]",
    );
    if (!items) return pieces.length;
    const at = Array.from(items).findIndex((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return at < 0 ? pieces.length : at;
  }
  function fileIndex(e: React.DragEvent<HTMLDivElement>) {
    return e.target === area.current && !e.clientY
      ? pieces.length
      : pointerIndex(e.clientY);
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
  const many =
    pieces.length > 1 ||
    pieces.some(
      (b) =>
        b.kind === "interactive" || b.photo || b.grid || b.tex !== undefined,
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
        if (raw || e.nativeEvent.isComposing) return;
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
          add(md(mathSource("\\frac{a}{b}")));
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
              onClick={() => add(md(mathSource("\\frac{a}{b}")))}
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
              onClick={() => add(md("~~~\n代码\n~~~"))}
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
            <span className="spacer" />
            <button
              aria-label="撤销内容修改"
              title="撤销"
              disabled={!past.length}
              onClick={() => history(false)}
            >
              <Undo2 />
            </button>
            <button
              aria-label="重做内容修改"
              title="重做"
              disabled={!future.length}
              onClick={() => history(true)}
            >
              <Redo2 />
            </button>
          </>
        )}
        <button
          aria-pressed={raw}
          disabled={pending}
          onClick={() => {
            if (raw) {
              setPieces(parts(value));
              undo([]);
              redo([]);
              blur();
            }
            showRaw(!raw);
          }}
        >
          {raw ? "返回内容块" : "源码"}
        </button>
      </div>
      {raw ? (
        <textarea
          aria-label={label}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      ) : (
        pieces.map((b, i) => (
          <div
            key={b.key}
            data-piece={b.key}
            data-drop={
              drop === i
                ? "before"
                : drop === pieces.length && i === drop - 1
                  ? "after"
                  : undefined
            }
            onFocusCapture={() => {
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
                      else if (e.clientY > rect.bottom - 45)
                        paper.scrollBy(0, 18);
                    }
                    setDrop(pointerIndex(e.clientY));
                  }}
                  onPointerUp={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const at = pointerIndex(e.clientY);
                    e.currentTarget.releasePointerCapture(e.pointerId);
                    setDrop(null);
                    move(i, at > i ? at - 1 : at);
                  }}
                  onLostPointerCapture={() => setDrop(null)}
                >
                  <GripVertical />
                </span>
                <small>
                  {blockTitle(b)} · {i + 1}
                </small>
                <span className="spacer" />
                <button
                  title="上移内容块"
                  disabled={!i}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp />
                </button>
                <button
                  title="下移内容块"
                  disabled={i === pieces.length - 1}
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
        ))
      )}
    </div>
  );
}
