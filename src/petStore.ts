import { useSyncExternalStore } from "react";
import { call, native } from "./model";
import { inform } from "./PromptHost";
import { snapshotQueue } from "./snapshotQueue";
import { emptyBook, readBook, remember, type PetBook, type Source, type Tone } from "./petMemory";
import { learn, planRecall, type Recall, type splitReply } from "./petLearning";

type State = { book: PetBook; status: "读取中" | "保存中" | "已保存" | "不可用"; epoch: number };
let state: State = { book: emptyBook(false), status: "读取中", epoch: 0 };
let revision = 0;
let lastComment: { token: string; tone: Tone; about?: string } | undefined;
const listeners = new Set<() => void>();
function emit(change: Partial<State>) {
  state = { ...state, ...change };
  for (const listen of listeners) listen();
}
function subscribe(listen: () => void) {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
}
export function readPetState() { return state; }
export function usePetMemory() {
  return useSyncExternalStore(subscribe, () => state);
}
function unavailable() {
  lastComment = undefined;
  emit({ status: "不可用", book: emptyBook(false), epoch: state.epoch + 1 });
}
export async function loadPetMemory() {
  try {
    // Browser previews are ephemeral. Never fall back to plaintext on desktop.
    const saved = native
      ? await call<{ revision: number; body: unknown }>("pet_memory_load")
      : { revision: 0, body: null };
    if (!Number.isSafeInteger(saved.revision) || saved.revision < 0) throw Error();
    revision = saved.revision;
    emit({ status: "已保存", book: readBook(saved.body) });
  } catch {
    unavailable();
  }
}
export const petWrites = snapshotQueue<PetBook>(
  async body => {
    if (!native) return;
    const next = await call<number>("pet_memory_save", { revision, body });
    if (next !== revision + 1) throw Error();
    revision = next;
  },
  () => emit({ status: "已保存" }),
  () => {
    unavailable();
    inform("桌宠记忆未保存", "已暂停使用。刚才的修改或删除可能没有生效，请重新打开知时核对。");
  },
);

export function changeBook(update: (book: PetBook) => PetBook, revoke = true) {
  if (state.status === "读取中" || state.status === "不可用" || petWrites.blocked) return;
  const book = update(state.book);
  if (book === state.book) return;
  if (revoke) lastComment = undefined;
  emit({ book, status: "保存中", epoch: state.epoch + Number(revoke) });
  petWrites.push(book);
}
export function beginPetSession() {
  lastComment = undefined;
}
export function memoryEpoch() {
  return state.epoch;
}
export function sceneBook() {
  return state.book.enabled ? { items: state.book.items, epoch: state.epoch } : undefined;
}
export function prepareRecall(query: string, initiative = false, target?: string) {
  const { book, epoch } = state;
  const last = book.items.find(m => m.id === lastComment?.about);
  // An independent match takes precedence over the previous conversation topic.
  const plan = planRecall(book, initiative ? last?.text ?? "" : query, epoch);
  if (plan && initiative) {
    plan.observe = book.items.some(m => m.kind === "经历");
    if (target) {
      const found = book.items.find(m => m.id === target && m.kind === "经历");
      if (!found) return;
      plan.items = [found];
      plan.revisit = true;
    } else plan.items = plan.items.filter(m => m.kind === "经历").slice(0, 2);
  }
  return plan;
}
export function acceptMemory(plan: Recall | undefined, source: Source, question: string,
    reply: ReturnType<typeof splitReply>) {
  if (!plan || plan.epoch !== state.epoch || !state.book.enabled) return;
  const last = state.book.items.find(m => m.id === lastComment?.about);
  const before = state.book;
  changeBook(book => learn(book, source, question, reply, plan, last), false);
  if (source === "主动搭话") {
    // Feedback also works when a model returns a joke but no durable fact.
    lastComment = {
      token: crypto.randomUUID(), tone: plan.tone,
      about: before !== state.book ? state.book.items[0].id : undefined,
    };
    return lastComment.token;
  }
}
export function rateComment(id: string, liked: boolean) {
  if (!state.book.enabled || !id || id !== lastComment?.token) return;
  const { about, tone: previous } = lastComment;
  const tone = liked ? previous : "温和";
  lastComment.token = "";
  changeBook(book => remember(book, {
    source: "气泡反馈", kind: "风格", text: liked ? "这次的语气很对味 · " + tone : "希望吐槽轻一点",
    tone, importance: 8, about,
  }), false);
}
