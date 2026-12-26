import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  Clock3,
  FileText,
  IndentDecrease,
  IndentIncrease,
  ListTree,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { Data, Item } from "./model";
import {
  branchEnd,
  changeLevel,
  emptyImportRow,
  importItems,
  importLimit,
  readTaskDraft,
  removeRow,
  rowError,
  type ImportRow,
} from "./planImportModel";
import { heading } from "./studyPages";
import { ask } from "./PromptHost";
import "./planImport.css";

type Props = {
  text: string;
  newBook?: boolean;
  d: Data;
  close: () => void;
  apply: (items: Item[], bookId: string, created?: Item) => void;
};

function destinations(items: Item[], book: string) {
  const children = new Map<string, Item[]>();
  for (const item of items) {
    if (!children.has(item.parent)) children.set(item.parent, []);
    children.get(item.parent)!.push(item);
  }
  const values = [{ id: book, label: "直接放在计划书下" }];
  function walk(id: string, prefix: string) {
    for (const child of children.get(id) ?? []) {
      const label = prefix + child.name;
      values.push({ id: child.id, label });
      walk(child.id, label + " / ");
    }
  }
  walk(book, "");
  return values;
}

export function PlanImport({ text, d, close, apply, newBook }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [book, setBook] = useState(newBook ? "" : d.book);
  const [initialTitle] = useState(() => heading(text) || "新学习计划");
  const [title, setTitle] = useState(initialTitle);
  const [parent, setParent] = useState(d.book);
  const locations = useMemo(() => destinations(d.items, book), [d.items, book]);
  const [initial] = useState(() => readTaskDraft(text, false, newBook));
  const [rows, setRows] = useState(initial.rows);
  const [previewRows, setPreviewRows] = useState(initial.rows);
  const [ignored, setIgnored] = useState(initial.ignored);
  const [editing, setEditing] = useState(!initial.rows.length);
  const [source, setSource] = useState(text);
  const [plain, setPlain] = useState(false);
  const [undo, setUndo] = useState<ImportRow[]>();
  const parsed = useMemo(
    () => readTaskDraft(source, plain, newBook),
    [source, plain, newBook],
  );
  const firstInvalid = rows.findIndex((r) => !!rowError(r));
  const destinationValid =
    locations.some((p) => p.id === parent) &&
    d.items.some((x) => !x.parent && x.id === book);
  const roots = rows.filter((r) => !r.level).length;
  const full = rows.length >= importLimit;
  const error = !book
    ? !title.trim()
      ? "请填写新计划书名称"
      : d.items.some((i) => !i.parent && i.name === title.trim())
        ? "已有同名计划书，请换个名称或选择已有计划书"
        : ""
    : !destinationValid
      ? "请选择有效的计划书和上级任务"
      : firstInvalid >= 0
        ? "第 " + (firstInvalid + 1) + " 行，" + rowError(rows[firstInvalid])
        : "";
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function focus(row: ImportRow) {
    requestAnimationFrame(() => {
      const el = dialog.current?.querySelector<HTMLInputElement>(
        '[data-row="' + row.id + '"] .pi-name',
      );
      el?.focus();
      el?.scrollIntoView({ block: "nearest" });
    });
  }
  function add(index?: number) {
    if (full) return;
    const at = index === undefined ? rows.length : branchEnd(rows, index);
    const row = emptyImportRow(index === undefined ? 0 : rows[index].level);
    setRows([...rows.slice(0, at), row, ...rows.slice(at)]);
    setUndo(undefined);
    focus(row);
  }
  function adjust(index: number, delta: -1 | 1) {
    setRows(changeLevel(rows, index, delta));
    setUndo(undefined);
    focus(rows[index]);
  }
  function update(index: number, fields: Partial<ImportRow>) {
    setRows(rows.map((row, i) => (i === index ? { ...row, ...fields } : row)));
    setUndo(undefined);
  }
  function confirm() {
    if (error || !rows.length) return;
    if (book) return apply(importItems(rows, parent), book);
    const root = {
      id: crypto.randomUUID(),
      name: title.trim(),
      parent: "",
      done: false,
      target: 0,
      due: "",
    };
    apply(importItems(rows, root.id), root.id, root);
  }
  async function cancel() {
    if (
      (rows !== initial.rows || source !== text || title !== initialTitle) &&
      !(await ask({
        title: "放弃本次任务修改？",
        message: "预览中的修改将丢失，原回答和计划书都会保留。",
        action: "放弃修改",
        danger: true,
      }))
    )
      return;
    close();
  }
  async function preview() {
    if (
      rows !== previewRows &&
      rows.length &&
      !(await ask({
        title: "重新识别任务？",
        message: "这会替换手动调整过的任务预览。",
        action: "替换预览",
        danger: true,
      }))
    )
      return;
    setPreviewRows(parsed.rows);
    setRows(parsed.rows);
    setIgnored(parsed.ignored);
    setEditing(false);
    setUndo(undefined);
  }
  function blank() {
    const row = emptyImportRow();
    setRows([row]);
    setIgnored(0);
    setUndo(undefined);
    setEditing(false);
    focus(row);
  }

  return (
    <dialog
      className="plan-import"
      ref={dialog}
      aria-labelledby="pi-heading"
      onCancel={(e) => {
        e.preventDefault();
        void cancel();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      <div className="pi-panel">
        <header>
          <h2 id="pi-heading">
            <span>
              <ListTree />
            </span>
            {book ? "转为任务" : "创建计划书"}
          </h2>
          <span className="spacer" />
          {!editing && (
            <button
              className="pi-source-button"
              onClick={() => setEditing(true)}
            >
              <FileText />
              查看原文
            </button>
          )}
          <button aria-label="关闭任务预览" onClick={cancel}>
            <X />
          </button>
        </header>
        <div className="pi-destination">
          <label>
            目标计划书
            <select
              value={book}
              aria-label="目标计划书"
              onChange={(e) => {
                setBook(e.target.value);
                setParent(e.target.value);
              }}
            >
              <option value="">＋ 新建计划书</option>
              {d.items
                .filter((x) => !x.parent)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </label>
          <ArrowRight />
          {!book ? (
            <label>
              计划书名称
              <input
                aria-label="计划书名称"
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
          ) : (
            <label>
              上级任务
              <select
                value={parent}
                aria-label="上级任务"
                onChange={(e) => setParent(e.target.value)}
              >
                {locations.map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {editing ? (
          <div className="pi-source">
            <div className="pi-info">
              <b>从回答中提取任务</b>
              <span className="spacer" />
              <button
                disabled={source === text}
                onClick={() => setSource(text)}
              >
                恢复原文
              </button>
            </div>
            <p>
              每行一项，子任务前加两个空格。例如　- 章节练习 | 45分钟 |
              2027-03-01
            </p>
            <textarea
              aria-label="任务原文"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              spellCheck={false}
            />
            <label>
              <input
                type="checkbox"
                checked={plain}
                onChange={(e) => setPlain(e.target.checked)}
              />
              也读取未标记的普通文字行
            </label>
          </div>
        ) : (
          <>
            <div className="pi-info">
              <b>任务预览</b>
              <small>
                {rows.length} 项 · {roots} 项位于首层
              </small>
              <span className="spacer" />
              {undo && (
                <button
                  onClick={() => {
                    setRows(undo);
                    setUndo(undefined);
                  }}
                >
                  撤销移除
                </button>
              )}
              <button disabled={full} onClick={() => add()}>
                <Plus />
                添加一行
              </button>
            </div>
            <div className="pi-list">
              <div className="pi-grid pi-labels">
                <span>任务名称</span>
                <span>
                  <Clock3 />
                  目标（分钟）
                </span>
                <span>
                  <CalendarDays />
                  截止日期
                </span>
                <span>层级与编辑</span>
              </div>
              {!rows.length && (
                <button className="pi-empty" onClick={blank}>
                  <Plus />
                  添加第一项任务
                </button>
              )}
              {rows.map((row, i) => {
                const number = i + 1;
                const indent = i > 0 && rows[i - 1].level >= row.level;
                const invalid = rowError(row);
                return (
                  <div
                    className={
                      "pi-grid pi-row" + (invalid ? " pi-invalid" : "")
                    }
                    key={row.id}
                    data-row={row.id}
                  >
                    <div
                      className="pi-title"
                      style={{ paddingLeft: Math.min(6, row.level) * 15 }}
                    >
                      {row.level > 0 ? (
                        <span
                          className="pi-elbow"
                          aria-label={"第 " + (row.level + 1) + " 层"}
                        >
                          {row.level > 6 ? row.level + 1 : ""}
                        </span>
                      ) : (
                        <i />
                      )}
                      <input
                        className="pi-name"
                        aria-label={"任务名称 " + number}
                        value={row.name}
                        title={row.name}
                        placeholder="输入任务名称"
                        onChange={(e) => update(i, { name: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing) return;
                          if (e.key === "Enter") {
                            e.preventDefault();
                            add(i);
                          }
                          if (
                            e.altKey &&
                            (e.key === "ArrowLeft" || e.key === "ArrowRight")
                          ) {
                            e.preventDefault();
                            adjust(i, e.key === "ArrowLeft" ? -1 : 1);
                          }
                        }}
                      />
                    </div>
                    <input
                      className="pi-minutes"
                      inputMode="numeric"
                      aria-label={"目标分钟 " + number}
                      value={row.minutes}
                      placeholder="选填"
                      onChange={(e) =>
                        update(i, { minutes: e.target.value.trim() })
                      }
                    />
                    <input
                      className="pi-date"
                      type={invalid.includes("日期") ? "text" : "date"}
                      aria-label={"截止日期 " + number}
                      value={row.due}
                      onChange={(e) => update(i, { due: e.target.value })}
                    />
                    <div className="pi-tools">
                      <button
                        title="提升一级（Alt + ←）"
                        aria-label={"提升一级 " + number}
                        disabled={!row.level}
                        onClick={() => adjust(i, -1)}
                      >
                        <IndentDecrease />
                      </button>
                      <button
                        title="缩进一级（Alt + →）"
                        aria-label={"缩进一级 " + number}
                        disabled={!indent}
                        onClick={() => adjust(i, 1)}
                      >
                        <IndentIncrease />
                      </button>
                      <button
                        title="在下方添加同级任务（Enter）"
                        aria-label={"添加同级任务 " + number}
                        disabled={full}
                        onClick={() => add(i)}
                      >
                        <Plus />
                      </button>
                      <button
                        title="移除此行，子项提升一级"
                        aria-label={"移除任务 " + number}
                        onClick={() => {
                          setUndo(rows);
                          setRows(removeRow(rows, i));
                        }}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
        <footer>
          {editing ? (
            <>
              <small
                role="status"
                className={parsed.rows.length ? "" : "pi-warning"}
              >
                {parsed.count > importLimit
                  ? "识别到 " +
                    parsed.count +
                    " 项，每次最多 " +
                    importLimit +
                    " 项。请分批编辑后预览。"
                  : parsed.count
                    ? "识别到 " +
                      parsed.count +
                      " 项。" +
                      (rows.length ? "重新识别会替换预览中的修改。" : "")
                    : "未识别到任务，请编辑原文或手动添加。"}
              </small>
              <span className="spacer" />
              {rows.length ? (
                <button onClick={() => setEditing(false)}>返回预览</button>
              ) : (
                <button onClick={blank}>手动添加</button>
              )}
              <button
                className="primary"
                disabled={!parsed.rows.length}
                onClick={preview}
              >
                更新预览
              </button>
            </>
          ) : (
            <>
              <small role="status" className={error ? "pi-warning" : ""}>
                {error ||
                  (full
                    ? "每次最多添加 " + importLimit + " 项。"
                    : ignored
                      ? "已跳过 " +
                        ignored +
                        " 行说明或非任务内容，可查看原文。"
                      : "按 Enter 添加同级任务，Alt + ← / → 调整层级。")}
              </small>
              <span className="spacer" />
              <button onClick={cancel}>取消</button>
              <button
                className="primary pi-confirm"
                disabled={!!error || !rows.length}
                onClick={confirm}
              >
                {book ? "添加 " : "创建并添加 "}
                {rows.length} 项任务
              </button>
            </>
          )}
        </footer>
      </div>
    </dialog>
  );
}
