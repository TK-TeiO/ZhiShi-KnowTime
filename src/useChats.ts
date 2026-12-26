import { useMemo, useRef, useState, type RefObject } from "react";
import { rememberPicture } from "./studyPages";
import { serviceArgs } from "./serviceConfig";
import { call, type Data } from "./model";
import {
  activeChat,
  addChat,
  buildPrompt,
  contextTurns,
  forkChat,
  newThread,
  removeChat,
  updateChat,
  type ChatBook,
  type Thread,
  type Message,
} from "./conversations";

type Draft = {
  q: string;
  image: string;
  shareUntil: string;
  error: string;
  includeHistory: boolean;
};
const empty: Draft = {
  q: "",
  image: "",
  shareUntil: "",
  error: "",
  includeHistory: true,
};

// 草稿、待发截图和本次分享选择只保留在内存里，按会话隔离。
export function useChats(
  d: Data,
  ref: RefObject<Data>,
  patch: (update: Partial<Data>) => void,
  token: string,
) {
  const book = d.chat,
    current = activeChat(book);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [pendingId, setPending] = useState("");
  const sending = useRef(false);
  const draft = drafts[current.id] ?? empty;
  const busy = !!pendingId;
  const waiting = pendingId === current.id;
  function edit(change: Partial<Draft>, id = current.id) {
    setDrafts((all) => ({
      ...all,
      [id]: { ...(all[id] ?? empty), ...change },
    }));
  }
  function forget(id: string) {
    setDrafts((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
  }
  function changeBook(change: (book: ChatBook) => ChatBook) {
    patch({ chat: change(ref.current.chat) });
  }
  function changeThread(id: string, fields: Partial<Omit<Thread, "id">>) {
    changeBook((b) => updateChat(b, id, fields));
  }
  function open(id: string) {
    changeBook((b) =>
      b.threads.some((t) => t.id === id) ? { ...b, selected: id } : b,
    );
  }
  function start(folder?: string) {
    const unused = ref.current.chat.threads.find(
      (t) =>
        !t.archived &&
        !t.pinned &&
        !t.title &&
        !t.messages.length &&
        t.folder === folder &&
        !drafts[t.id]?.q &&
        !drafts[t.id]?.image &&
        !drafts[t.id]?.shareUntil,
    );
    if (unused) {
      forget(unused.id);
      open(unused.id);
      return unused.id;
    }
    const created = newThread(folder);
    changeBook((b) => addChat(b, created));
    return created.id;
  }
  function seed(q: string, shareUntil = "") {
    const id =
      current.messages.length ||
      current.archived ||
      draft.q ||
      draft.image ||
      draft.shareUntil
        ? start()
        : current.id;
    edit({ ...empty, q, shareUntil }, id);
  }
  function remove(id: string) {
    if (id === pendingId) return;
    changeBook((b) => removeChat(b, id));
    forget(id);
  }
  function fork(i: number) {
    changeBook((b) => addChat(b, forkChat(current, i)));
  }
  const turns = useMemo(
    () => contextTurns(current.messages),
    [current.messages],
  );
  async function send(plan: ReturnType<typeof buildPrompt>) {
    if (sending.current || !draft.q.trim() || !plan.prompt || current.archived)
      return;
    const id = current.id,
      before = current.messages,
      updated = current.updated;
    const question: Message = {
      role: "user",
      text: draft.q.trim(),
      at: Date.now(),
      ...(draft.image ? { imageAttached: true } : {}),
    };
    const messages = [...before, question];
    sending.current = true;
    setPending(id);
    changeThread(id, { messages, updated: question.at });
    edit(empty);
    try {
      const text = await call<string>("ask", {
        ...serviceArgs("chat", d, token),
        prompt: plan.prompt,
        image: draft.image,
      });
      if (!text.trim()) throw Error("返回内容为空");
      if (draft.image) rememberPicture(question, draft.image);
      const at = Date.now();
      changeThread(id, {
        messages: [
          ...messages,
          {
            role: "assistant",
            text,
            at,
            action: plan.action,
            noteOmitted: plan.noteOmitted,
          },
        ],
        updated: at,
      });
    } catch (e) {
      changeThread(id, { messages: before, updated });
      edit({ ...draft, error: String(e) }, id);
    } finally {
      sending.current = false;
      setPending("");
    }
  }
  return {
    book,
    current,
    busy,
    waiting,
    pendingId,
    draft,
    drafts,
    turns,
    edit,
    changeBook,
    changeThread,
    open,
    start,
    seed,
    remove,
    fork,
    send,
  };
}
export type Chats = ReturnType<typeof useChats>;
