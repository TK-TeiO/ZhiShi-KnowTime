import { useLayoutEffect, useRef, useState, useEffect } from "react";
import {
  BookOpen,
  Download,
  Ellipsis,
  FileUp,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { ask, inform } from "./PromptHost";
import type { Entry } from "./model";
import { decodeNote, encodeNote, maxNoteBytes } from "./noteFormat";
import { readableNote } from "./noteTree";

export async function exportNotebookFile(n: Entry) {
  const { document: d } = readableNote(n);
  const count = d.pages.filter((p) => p.picture).length;
  if (
    !(await ask({
      title: "导出知时笔记？",
      subject: d.title,
      detail:
        d.pages.length +
        " 组问答 · " +
        count +
        " 张题图 · " +
        Object.keys(d.assets ?? {}).length +
        " 张正文图片" + (d.board ? " · 含画布批注、连线和图片" : ""),
      message:
        "文件包含正文、图片、演示、问答与题图，以及已保存的摘录、批注和来源地址。分享前请检查个人信息。原对话入口和其他笔记的引用仅保留在本机。",
      icon: Download,
      action: "导出 .zsn",
    }))
  )
    return;
  try {
    const raw = encodeNote(n);
    const url = URL.createObjectURL(
      new Blob([raw], { type: "application/octet-stream" }),
    );
    const a = document.createElement("a");
    a.href = url;
    const name =
      d.title
        .replace(/[\x00-\x1f<>:"/\\|?*]/g, " ")
        .trim()
        .slice(0, 80)
        .replace(/[. ]+$/, "") || "未命名";
    a.download = "知时-" + name + ".zsn";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) {
    inform("无法导出笔记", e instanceof Error ? e.message : "请检查笔记内容。");
  }
}

export function ImportNote({
  day,
  preview,
}: {
  day: string;
  preview: (n: Entry) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  async function load(f?: File) {
    if (!f) return;
    if (f.size > maxNoteBytes)
      return inform("文件太大", "单篇知时笔记文件最大为 32 MB。");
    try {
      const n = decodeNote(await f.text(), day);
      if (file.current) preview(n);
    } catch (e) {
      inform(
        "无法导入知时笔记",
        e instanceof Error ? e.message : "请检查文件是否完整。",
      );
    }
  }
  return (
    <>
      <button
        className="kn-import"
        title="导入知时笔记（.zsn）"
        onClick={() => file.current?.click()}
      >
        <FileUp />
        导入
      </button>
      <input
        hidden
        type="file"
        aria-label="选择知时笔记文件"
        ref={file}
        accept=".zsn"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void load(f);
        }}
      />
    </>
  );
}

export function NoteItem({
  n,
  active,
  dirty,
  open,
  remove,
  children,
}: {
  n: Entry;
  active: boolean;
  dirty: () => boolean;
  open: () => void;
  remove: () => void;
  children: React.ReactNode;
}) {
  const more = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDialogElement>(null);
  const [point, set] = useState<{ x: number; y: number }>();
  function show() {
    const rect = more.current!.getBoundingClientRect();
    set({ x: rect.right - 184, y: rect.bottom + 3 });
  }
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !point) return;
    el.showModal();
    const { x, y } = point;
    const panel = el;
    function position() {
      panel.style.left =
        Math.max(6, Math.min(x, window.innerWidth - panel.offsetWidth - 6)) +
        "px";
      panel.style.top =
        Math.max(6, Math.min(y, window.innerHeight - panel.offsetHeight - 6)) +
        "px";
    }
    position();
    window.addEventListener("resize", position);
    return () => {
      el.close();
      window.removeEventListener("resize", position);
    };
  }, [point]);
  function close() {
    set(undefined);
    more.current?.focus({ preventScroll: true });
  }
  return (
    <div
      className="kn-entry"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.clientX || e.clientY) set({ x: e.clientX, y: e.clientY });
        else show();
      }}
      onKeyDown={(e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          show();
        }
      }}
    >
      {children}
      <button
        className="kn-more"
        aria-haspopup="menu"
        aria-expanded={!!point}
        ref={more}
        title="笔记操作"
        aria-label={"笔记操作 · " + readableNote(n).document.title}
        onClick={show}
      >
        <Ellipsis />
      </button>
      {point && (
        <dialog
          ref={box}
          className="kn-menu"
          aria-label="笔记操作"
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key))
              return;
            e.preventDefault();
            const items = Array.from(
              e.currentTarget.querySelectorAll("button"),
            );
            const i = items.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            items[
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? items.length - 1
                  : (i + (e.key === "ArrowUp" ? -1 : 1) + items.length) %
                    items.length
            ].focus();
          }}
        >
          <div role="menu" aria-label="笔记操作">
            <button
              role="menuitem"
              onClick={() => {
                close();
                open();
              }}
            >
              <BookOpen />
              打开笔记
            </button>
            <button
              role="menuitem"
              onClick={() => {
                close();
                if (active && dirty())
                  inform(
                    "请先保存修改",
                    "保存后再导出，文件才会包含这次编辑。",
                  );
                else void exportNotebookFile(n);
              }}
            >
              <Download />
              导出知时笔记
            </button>
            <button
              role="menuitem"
              className="kn-delete"
              onClick={() => {
                close();
                remove();
              }}
            >
              <Trash2 />
              删除笔记
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}

export function UndoNote({
  restore,
  clear,
}: {
  restore: () => void;
  clear: (n: undefined) => void;
}) {
  useEffect(() => {
    const timer = setTimeout(() => clear(undefined), 12000);
    return () => clearTimeout(timer);
  }, [clear]);
  return (
    <div role="status" className="kn-undo">
      已移到本机回收站
      <button onClick={restore}>
        <Undo2 />
        撤销
      </button>
      <button aria-label="关闭删除提示" onClick={() => clear(undefined)}>
        <X />
      </button>
    </div>
  );
}
