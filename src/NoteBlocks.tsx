import { useRef, useState } from "react";
import {
  ArrowDown,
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

type Piece = NoteBlock & { key: number };
type Props = {
  value: string;
  label: string;
  change: (s: string) => void;
  extras?: Demo[];
};
const markdown = (source: string, key: number): Piece => ({
  kind: "markdown",
  source,
  key,
});
// 新增和移动内容块时才补空行。仅进入编辑、切换阅读或导出不会改写源文本。
function join(pieces: Piece[]) {
  return pieces.reduce((text, p, i) => {
    if (!i || !text || !p.source) return text + p.source;
    const gap =
      (text.match(/\n*$/)?.[0].length ?? 0) +
      (p.source.match(/^\n*/)?.[0].length ?? 0);
    return text + "\n".repeat(Math.max(0, 2 - gap)) + p.source;
  }, "");
}

export function NoteEditor({ value, label, change, extras = [] }: Props) {
  const next = useRef(0);
  function parts(s: string) {
    const blocks = parseBody(s, true)
      .blocks.filter((b) => b.source.trim())
      .map((b) => ({
        ...b,
        source: b.source.replace(/^\n+|\n+$/g, ""),
        key: next.current++,
      }));
    return blocks.length ? blocks : [markdown(s, next.current++)];
  }
  const [pieces, setPieces] = useState<Piece[]>(() => parts(value));
  const [raw, showRaw] = useState(false);
  const [past, undo] = useState<{ blocks: Piece[]; text: string }[]>([]);
  const [future, redo] = useState<{ blocks: Piece[]; text: string }[]>([]);
  const area = useRef<HTMLDivElement>(null);
  const lastEdited = useRef<number | undefined>(undefined);
  function commit(blocks: Piece[], typing?: number) {
    if (!blocks.length) blocks = [markdown("", next.current++)];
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
    const { blocks, text } = stack[stack.length - 1];
    setPieces(blocks);
    change(text);
    lastEdited.current = undefined;
  }
  function move(i: number, to: number) {
    const copy = pieces.slice();
    copy.splice(to, 0, ...copy.splice(i, 1));
    commit(copy);
  }
  function add(b: NoteBlock) {
    const key = next.current++;
    commit([...pieces.filter((p) => p.source.trim()), { ...b, key }]);
    requestAnimationFrame(() => {
      const el = area.current?.querySelector<HTMLElement>(
        '[data-piece="' + key + '"]',
      );
      el?.scrollIntoView({ block: "nearest" });
      el?.querySelector("textarea")?.focus();
    });
  }
  const many =
    pieces.length > 1 || pieces.some((b) => b.kind === "interactive");
  return (
    <div className="kn-editor" ref={area} data-mixed={many && !raw}>
      <div className="kn-tools">
        {!raw && (
          <>
            <button
              title="添加文字块"
              onClick={() => add({ kind: "markdown", source: "" })}
            >
              <Plus />
              文字
            </button>
            <button
              title="添加小标题"
              onClick={() => add({ kind: "markdown", source: "## 小标题" })}
            >
              <Heading2 />
            </button>
            <button
              title="添加表格"
              onClick={() =>
                add({
                  kind: "markdown",
                  source: "| 项目 | 说明 |\n| --- | --- |\n| 内容 | 备注 |",
                })
              }
            >
              <Table2 />
              表格
            </button>
            <button
              title="添加代码块"
              onClick={() =>
                add({ kind: "markdown", source: "~~~\n代码\n~~~" })
              }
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
          onClick={() => {
            if (raw) {
              setPieces(parts(value));
              undo([]);
              redo([]);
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
          <div data-piece={b.key} key={b.key}>
            {many && (
              <div className="kn-tools kn-block-head">
                <small>
                  {b.kind === "interactive" ? "交互演示" : "文字"} · {i + 1}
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
            ) : (
              <textarea
                aria-label={i ? label + " · " + (i + 1) : label}
                placeholder="写下你的想法，支持 Markdown"
                value={b.source}
                onBlur={() => {
                  lastEdited.current = undefined;
                }}
                onChange={(e) =>
                  commit(
                    pieces.map((p) =>
                      p === b ? { ...p, source: e.target.value } : p,
                    ),
                    b.key,
                  )
                }
              />
            )}
          </div>
        ))
      )}
    </div>
  );
}
