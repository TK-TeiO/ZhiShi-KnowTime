import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent,
} from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Folder,
  FolderInput,
  FolderPlus,
  MessageSquare,
  PenLine,
  Pin,
  PinOff,
  Plus,
  Search,
  SquarePen,
  Trash2,
  X,
  Eraser,
} from "lucide-react";
import {
  headline,
  matchingMessages,
  byTime,
  removeFolder,
  type Thread,
  type Folder as Group,
} from "./conversations";
import type { Chats } from "./useChats";
import { ask } from "./PromptHost";
import { date, shift, uid } from "./model";
import { TagButton } from "./TagExplorer";

function Popup({
  close,
  children,
  name,
  anchor,
}: {
  close: () => void;
  children: ReactNode;
  name: string;
  anchor?: DOMRect;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    if (anchor) {
      el.style.left =
        Math.max(
          8,
          Math.min(
            innerWidth - el.offsetWidth - 10,
            anchor.right - el.offsetWidth + 4,
          ),
        ) + "px";
      el.style.top =
        (anchor.bottom + el.offsetHeight + 10 < innerHeight
          ? anchor.bottom + 4
          : Math.max(6, anchor.top - el.offsetHeight - 5)) + "px";
    } else el.querySelector("input")?.select();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={name}
      className={anchor ? "thread-menu" : "thread-dialog"}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      <div>{children}</div>
    </dialog>
  );
}
function NameDialog({
  title,
  initial,
  save,
  close,
}: {
  title: string;
  initial: string;
  save: (v: string) => void;
  close: () => void;
}) {
  const [value, set] = useState(initial);
  return (
    <Popup name={title} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) {
            save(value.trim());
            close();
          }
        }}
      >
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" type="button" onClick={close}>
            <X />
          </button>
        </header>
        <input
          type="text"
          aria-label="名称"
          placeholder="输入名称"
          value={value}
          maxLength={80}
          onChange={(e) => set(e.target.value)}
        />
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button disabled={!value.trim()} className="primary">
            保存
          </button>
        </footer>
      </form>
    </Popup>
  );
}
function useActionMenu() {
  const [anchor, set] = useState<DOMRect | null>(null);
  return {
    anchor,
    close: () => set(null),
    show: (e: MouseEvent<HTMLButtonElement>) =>
      set(e.currentTarget.getBoundingClientRect()),
  };
}
export function ThreadActions({
  chats,
  thread,
  asTitle = false,
}: {
  chats: Chats;
  thread: Thread;
  asTitle?: boolean;
}) {
  const { id, archived, pinned } = thread,
    name = headline(thread);
  const { anchor, close, show } = useActionMenu();
  const [dialog, set] = useState("");
  const pending = chats.pending.has(id);
  const update = (fields: Partial<Thread>) => chats.changeThread(id, fields);
  function move(folder?: string) {
    update({ folder });
    set("");
  }
  function createFolder(name: string) {
    const folder = { id: uid(), name };
    chats.changeBook((b) => ({
      ...b,
      folders: [...b.folders, folder],
      threads: b.threads.map((t) =>
        t.id === id ? { ...t, folder: folder.id } : t,
      ),
    }));
  }
  async function destroy(clear: boolean) {
    if (
      await ask({
        title: clear ? "清空这段对话？" : "删除这段对话？",
        subject: name,
        message: "此对话的消息将永久移除，已保存的笔记和任务会保留。",
        action: clear ? "清空对话" : "删除对话",
        danger: true,
      })
    ) {
      if (clear) update({ messages: [], updated: Date.now() });
      else chats.remove(id);
    }
  }
  return (
    <>
      <button
        className={asTitle ? "thread-title" : "thread-more"}
        aria-haspopup="dialog"
        onClick={show}
        title={asTitle ? name : "更多操作"}
        aria-label={asTitle ? "当前对话选项" : "管理对话 " + name}
      >
        {asTitle ? (
          <>
            <b>{name}</b>
            <ChevronDown />
          </>
        ) : (
          <Ellipsis />
        )}
      </button>
      {anchor && (
        <Popup name="对话操作" anchor={anchor} close={close}>
          <div onClick={close}>
            {!archived && (
              <button onClick={() => update({ pinned: !pinned })}>
                {pinned ? <PinOff /> : <Pin />}
                {pinned ? "取消置顶" : "置顶"}
              </button>
            )}
            <button onClick={() => set("rename")}>
              <PenLine />
              重命名
            </button>
            <button onClick={() => set("move")}>
              <FolderInput />
              移动到文件夹
            </button>
            <button
              disabled={pending}
              onClick={() => update({ archived: !archived })}
            >
              {archived ? <ArchiveRestore /> : <Archive />}
              {archived ? "取消归档" : "归档"}
            </button>
            {asTitle && (
              <button
                disabled={pending || !thread.messages.length}
                onClick={() => destroy(true)}
              >
                <Eraser />
                清空对话
              </button>
            )}
            <button
              disabled={pending}
              className="danger-action"
              onClick={() => destroy(false)}
            >
              <Trash2 />
              删除对话
            </button>
          </div>
        </Popup>
      )}
      {dialog === "rename" && (
        <NameDialog
          title="重命名对话"
          initial={name}
          close={() => set("")}
          save={(title) => update({ title })}
        />
      )}
      {dialog === "move" && (
        <Popup name="移动到文件夹" close={() => set("")}>
          <header>
            <h2>移动到文件夹</h2>
            <button aria-label="关闭" onClick={() => set("")}>
              <X />
            </button>
          </header>
          <div className="thread-places">
            <button aria-pressed={!thread.folder} onClick={() => move()}>
              <MessageSquare />
              不放入文件夹
            </button>
            {chats.book.folders.map((f) => (
              <button
                key={f.id}
                aria-pressed={f.id === thread.folder}
                onClick={() => move(f.id)}
              >
                <Folder />
                {f.name}
              </button>
            ))}
            <button onClick={() => set("new")}>
              <FolderPlus />
              新建文件夹
            </button>
          </div>
        </Popup>
      )}
      {dialog === "new" && (
        <NameDialog
          title="新建文件夹并移入"
          initial=""
          close={() => set("")}
          save={createFolder}
        />
      )}
    </>
  );
}

function FolderGroup({
  chats,
  folder,
  children,
  start,
}: {
  chats: Chats;
  folder: Group;
  children: ReactNode;
  start: () => void;
}) {
  const { id, name } = folder;
  const [fold, setFold] = useState(false),
    [rename, setRename] = useState(false);
  const { anchor, show, close } = useActionMenu();
  useLayoutEffect(() => {
    if (chats.current.folder === id) setFold(false);
  }, [chats.current.id, chats.current.folder, id]);
  async function remove() {
    if (
      await ask({
        title: "移除文件夹？",
        subject: name,
        message: "文件夹内的对话会保留，移回历史列表。",
        action: "移除文件夹",
        danger: true,
      })
    )
      chats.changeBook((b) => removeFolder(b, id));
  }
  return (
    <div className="chat-folder">
      <div className="folder-top">
        <button
          className="folder-name"
          aria-expanded={!fold}
          onClick={() => setFold(!fold)}
        >
          {fold ? <ChevronRight /> : <ChevronDown />}
          <Folder />
          <span>{name}</span>
        </button>
        <button
          className="folder-new"
          title={"在「" + name + "」中新建对话"}
          onClick={() => {
            setFold(false);
            start();
          }}
        >
          <Plus />
        </button>
        <button className="thread-more" title="管理文件夹" onClick={show}>
          <Ellipsis />
        </button>
      </div>
      {!fold && <div className="folder-contents">{children}</div>}
      {anchor && (
        <Popup name="文件夹操作" close={close} anchor={anchor}>
          <div onClick={close}>
            <button onClick={() => setRename(true)}>
              <PenLine />
              重命名
            </button>
            <button onClick={remove} className="danger-action">
              <Trash2 />
              移除文件夹
            </button>
          </div>
        </Popup>
      )}
      {rename && (
        <NameDialog
          title="重命名文件夹"
          initial={name}
          save={(value) =>
            chats.changeBook((b) => ({
              ...b,
              folders: b.folders.map((f) =>
                f.id === id ? { ...f, name: value } : f,
              ),
            }))
          }
          close={() => setRename(false)}
        />
      )}
    </div>
  );
}

type LibraryProps = {
  showTags: () => void;
  chats: Chats;
  today: string;
  choose: (id: string, search?: string) => void;
  start: (folder?: string) => void;
};
function excerpt(text: string, term: string) {
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  return (
    (i > 9 ? "…" : "") +
    text.slice(Math.max(0, i - 9), i + 62).replace(/\s+/g, " ")
  );
}
export function ChatLibrary({ chats, today, choose, start, showTags }: LibraryProps) {
  const { book, current } = chats;
  const [query, search] = useState(""),
    [archives, archive] = useState(current.archived ?? false),
    [create, creating] = useState(false);
  const term = query.trim();
  const sorted = useMemo(
    () => book.threads.slice().sort(byTime),
    [book.threads],
  );
  const archived = sorted.filter((t) => t.archived);
  const live = sorted.filter((t) => !t.archived);
  const pins = live.filter((t) => t.pinned);
  const found = useMemo(
    () =>
      term
        ? sorted
            .map((t) => ({ t, hits: matchingMessages(t, term) }))
            .filter(
              ({ t, hits }) =>
                hits.length ||
                headline(t).toLowerCase().includes(term.toLowerCase()),
            )
        : [],
    [term, sorted],
  );
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    archive(!!current.archived);
  }, [current.id, current.archived]);
  useLayoutEffect(() => {
    list.current
      ?.querySelector(".thread-active")
      ?.scrollIntoView({ block: "nearest" });
  }, [current.id, archives]);
  function begin(folder?: string) {
    search("");
    archive(false);
    start(folder);
  }
  function row(t: Thread, hits?: number[]) {
    const active = current.id === t.id;
    const draft = chats.drafts[t.id];
    const text = headline(t);
    return (
      <div
        key={t.id}
        className={"thread-entry" + (active ? " thread-active" : "")}
      >
        <button
          className="thread-link"
          aria-current={active ? "page" : undefined}
          title={text}
          onClick={() => {
            choose(t.id, hits?.length ? term : undefined);
            if (term) {
              archive(!!t.archived);
              search("");
            }
          }}
        >
          <span>{text}</span>
          {hits?.length ? (
            <small>{excerpt(t.messages[hits[0]].text, term)}</small>
          ) : null}
        </button>
        {chats.pending.has(t.id) ? (
          <i
            className="thread-dot"
            role="status"
            aria-label="正在回答"
            title={chats.pending.get(t.id)?.label + " 正在回答"}
          />
        ) : draft?.error ? (
          <small className="thread-error">失败</small>
        ) : draft?.q || draft?.image || draft?.imageRequest ? (
          <small>草稿</small>
        ) : term && t.archived ? (
          <Archive />
        ) : null}
        <ThreadActions thread={t} chats={chats} />
      </div>
    );
  }
  function group(title: string, threads: Thread[], pin = false) {
    if (!threads.length) return null;
    return (
      <div className="thread-group" key={title}>
        <div className="library-label">
          {pin && <Pin />}
          {title}
        </div>
        {threads.map((t) => row(t))}
      </div>
    );
  }
  const days = new Map<string, Thread[]>();
  const yesterday = shift(today, -1),
    week = shift(today, -6);
  for (const t of live) {
    if (t.pinned || t.folder) continue;
    const stamp = t.updated ? date(new Date(t.updated)) : "";
    const label =
      stamp === today
        ? "今天"
        : stamp === yesterday
          ? "昨天"
          : stamp >= week
            ? "近七天"
            : stamp
              ? stamp.slice(0, 7).replace("-", " 年 ") + " 月"
              : "更早";
    if (!days.has(label)) days.set(label, []);
    days.get(label)!.push(t);
  }
  return (
    <aside className="chat-library" aria-label="历史对话">
      <div className="library-top">
        <button className="new-thread" onClick={() => begin()}>
          <SquarePen />
          新对话
        </button>
        <button title="新建文件夹" onClick={() => creating(true)}>
          <FolderPlus />
        </button>
      </div>
      <div className="library-search">
        <Search />
        <input
          type="search"
          aria-label="搜索全部对话"
          placeholder="搜索标题和内容"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") search("");
          }}
        />
      </div>
      <TagButton show={showTags}/>
      <div className="library-list" ref={list}>
        {term ? (
          <>
            <div className="library-label">全部结果 · {found.length}</div>
            {found.map(({ t, hits }) => row(t, hits))}
            {!found.length && <p>没有找到相关对话</p>}
          </>
        ) : archives ? (
          <>
            {group("已归档", archived)}
            {!archived.length && <p>还没有归档的对话</p>}
          </>
        ) : (
          <>
            {group("置顶", pins, true)}
            {book.folders.length > 0 && (
              <div className="library-label">文件夹</div>
            )}
            {book.folders.map((folder) => {
              const members = live.filter(
                (t) => t.folder === folder.id && !t.pinned,
              );
              return (
                <FolderGroup
                  chats={chats}
                  folder={folder}
                  key={folder.id}
                  start={() => begin(folder.id)}
                >
                  {members.length ? (
                    members.map((t) => row(t))
                  ) : (
                    <button
                      className="folder-empty"
                      onClick={() => begin(folder.id)}
                    >
                      添加对话
                    </button>
                  )}
                </FolderGroup>
              );
            })}
            {Array.from(days, ([title, threads]) => group(title, threads))}
          </>
        )}
      </div>
      <button
        className="library-footer"
        aria-pressed={archives}
        onClick={() => {
          search("");
          archive(!archives);
        }}
      >
        <Archive />
        {archives ? "返回历史对话" : "已归档"}
        <span className="spacer" />
        <small>{archived.length}</small>
      </button>
      {create && (
        <NameDialog
          title="新建文件夹"
          initial=""
          save={(name) => {
            archive(false);
            search("");
            chats.changeBook((b) => ({
              ...b,
              folders: [...b.folders, { id: uid(), name }],
            }));
          }}
          close={() => creating(false)}
        />
      )}
    </aside>
  );
}
