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
import { listen } from "@tauri-apps/api/event";
import { call, native, type Entry } from "./model";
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

async function readFile(f: File, day: string) {
  if (f.size > maxNoteBytes) throw Error("单篇知时笔记文件最大为 32 MB。");
  return decodeNote(await f.text(), day);
}

function importError(e: unknown) {
  inform("无法导入知时笔记", e instanceof Error ? e.message :
    typeof e === "string" ? e : "请检查文件是否完整。");
}

// File drags use the DOM so pictures can still reach the board and the chat.
// Explorer launches stay in the native queue until the listener is ready.
export function useOpenNoteFiles(day: string, preview: (n: Entry) => Promise<boolean>) {
  const current = useRef({ day, preview });
  useLayoutEffect(() => { current.current = { day, preview }; });
  useEffect(() => {
    const dropped: File[] = [];
    let active = true, reading = false, signalled = false;
    const blocked = () => document.querySelector("dialog:modal, .shade");
    // Don't navigate out of an editor, quiz or confirmation underneath a dialog.
    const observer = new MutationObserver(() => {
      if (!blocked()) {
        observer.disconnect();
        void drain();
      }
    });
    async function drain() {
      if (!active || reading) return;
      reading = true;
      let presented = false;
      try {
        while (active && (dropped.length || signalled)) {
          if (blocked()) {
            observer.observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:["open"]});
            break;
          }
          const file = dropped.shift();
          let n: Entry;
          try {
            if (file) {
              n = await readFile(file, current.current.day);
            } else {
              signalled = false;
              const bytes = await call<ArrayBuffer>("next_note_file");
              if (!bytes.byteLength) continue;
              signalled = true;
              n = decodeNote(new TextDecoder().decode(bytes), current.current.day);
            }
          } catch (e) {
            if (active) importError(e);
            if (!file && typeof e === "string") signalled = true;
            // Let the error dialog mount before delivering another file.
            await new Promise(requestAnimationFrame);
            continue;
          }
          if (!active) return;
          if (presented && !(await ask({
            title: "继续预览下一篇？",
            subject: n.document?.title,
            message: "当前预览不会自动保存。取消可跳过下一篇，继续看当前笔记。",
            action: "查看下一篇",
          }))) continue;
          if (active) presented = await current.current.preview(n);
        }
      } finally {
        reading = false;
      }
    }
    function receive() {
      signalled = true;
      void drain();
    }
    function over(e: DragEvent) {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    }
    function drop(e: DragEvent) {
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) return;
      e.preventDefault();
      const notes = files.filter(f => /\.zsn$/i.test(f.name));
      if (!notes.length) return;
      e.stopPropagation();
      if (notes.length !== files.length)
        return inform("请单独拖入知时笔记", "请把 .zsn 笔记和图片等其他文件分开拖入。");
      if (dropped.length + notes.length > 16)
        return inform("文件太多", "一次最多打开 16 篇笔记，请分批拖入。");
      dropped.push(...notes);
      void drain();
    }
    window.addEventListener("dragover", over, true);
    window.addEventListener("drop", drop, true);
    const listener = native ? listen("note-file-available", receive) : undefined;
    void listener?.then(receive, receive);
    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("drop", drop, true);
      void listener?.then(remove => remove(), () => {});
    };
  }, []);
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
    try {
      const n = await readFile(f, day);
      if (file.current) preview(n);
    } catch (e) {
      importError(e);
    }
  }
  return (
    <>
      <button
        className="kn-import"
        title="导入知时笔记（.zsn），也可双击文件或拖入知时窗口"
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
