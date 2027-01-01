import {localAnswer,contextFor} from "./sharedMemory";
import {customService,isCustom} from "./customServices";
import {uniqueBookRefs,type BookRef} from "./bookRef";
import { draftCommand, draftPrompt, draftArguments, draftReceipt } from "./chatNoteDraft";
import { prepareLibraryQuestion } from "./libraryEvidence";
import { imageQuestion, pageAnswer, snapshotThread, type PageViews } from "./pageAnswers";
import { shareCapture } from "./demoProgress";
import { useMemo, useRef, useState, type RefObject } from "react";
import {
  type Scope,
  type Passage,
  type Evidence,
} from "./knowledgeBase";
import { readKnowledge, type Knowledge } from "./answerKnowledge";
import type { ReadPosition } from "./chatReading";
import { rememberPicture, savedPictures } from "./studyPages";
import {
  customReady,
  modelChoice,
  type ChatSettings,
  type ModelChoice,
  serviceArgs,
  serviceName,
  textOnly,
  threadService,
  type ServiceConfig,
} from "./serviceConfig";
import { Channel } from "@tauri-apps/api/core";
import { call, native, type Data } from "./model";
import { chatReasoning } from "./chatReasoning";
import {
  activeChat,
  addChat,
  buildPrompt,
  contextTurns,
  forkChat,
  newThread,
  removeChat,
  studyIntent,
  updateChat,
  type ChatBook,
  type AnswerMode,
  type Thread,
  type Message,
} from "./conversations";

import { replyBuffer, type Stage, type ProgressEvent } from "./replyStream";
export type Pending = {
  label: string;
  started: number;
  requestId?: number;
  buffer: ReturnType<typeof replyBuffer>;
  controller?: AbortController;
  compatibility?: boolean;
  stage?: Stage;
  stopping?: boolean;
  stopFailed?: boolean;
};

type Profile = {
  enabled: boolean;
  paused: (threadId: string) => boolean;
  toggle: (threadId: string) => void;
  guide: (question: string) => string | undefined;
  capture: (
    threadId: string,
  ) =>
    | ((
        originId: string,
        question: string,
        memory: unknown,
        tags: string[],
      ) => void)
    | undefined;
};

type Draft = {
  bookRefs?:BookRef[];
  choice?: ModelChoice;
  skipProfile: boolean;
  dictated?: boolean;
  externalText: boolean;
  q: string;
  image: string;
  imageRequest?: symbol;
  shareUntil: string;
  error: string;
  includeHistory: boolean;
  fullPrograms: boolean;
  skipThinking: boolean;
  answerMode: AnswerMode;
  page?: { source: Message; info: string; label: string };
};
const empty: Draft = {
  bookRefs: undefined,
  skipProfile: false,
  dictated:false,
  externalText: false,
  q: "",
  image: "",
  imageRequest: undefined,
  shareUntil: "",
  error: "",
  includeHistory: true,
  fullPrograms: false,
  skipThinking: false,
  answerMode: "auto",
  page: undefined,
};

// 草稿、待发截图和本次分享选择只保留在内存里，按会话隔离。
export function useChats(
  d: Data,
  ref: RefObject<Data>,
  patch: (update: Partial<Data>) => void,
  token: string,
  profile?: Profile,
) {
  const book = d.chat,
    current = activeChat(book);
  const savedImages = useMemo(() => savedPictures(current, d.notes), [current, d.notes]);
  const reading = useRef(new Map<string, ReadPosition>());
  const pageViews = useRef(new WeakMap<Message, PageViews>()).current;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // 同步占用会话，拦下同一次渲染里的双击。React 只读取不可变的快照。
  const active = useRef(new Map<string, Pending>());
  const [pending, setPending] = useState<ReadonlyMap<string, Pending>>(
    () => new Map(),
  );
  const draft = drafts[current.id] ?? empty;
  const waiting = pending.has(current.id);
  const service = threadService(
    d,
    current.provider
      ? current
      : {
          ...draft.choice,
          apiModel: current.apiModel ?? draft.choice?.apiModel,
        },
  );
  function mark(id: string, request?: Pending) {
    if (!request) active.current.delete(id);
    else active.current.set(id, request);
    setPending(new Map(active.current));
  }
  function updateRequest(
    id: string,
    requestId: number,
    change: Partial<Pending>,
  ) {
    const request = active.current.get(id);
    if (request && request.requestId === requestId)
      mark(id, { ...request, ...change });
  }
  async function stop() {
    const id = current.id,
      request = active.current.get(id);
    if (!request || request.stopping) return;
    if (request.controller) return request.controller.abort();
    if (request.requestId === undefined) return;
    const requestId = request.requestId;
    updateRequest(id, requestId, { stopping: true, stopFailed: false });
    const accepted = await call<boolean>("stop_codex", { requestId }).catch(
      () => false,
    );
    if (!accepted)
      updateRequest(id, requestId, { stopping: false, stopFailed: true });
  }
  function edit(change: Partial<Draft>, id = current.id) {
    // 保存未发送草稿首次输入时的选择，不让其他会话改掉它的发送目标。
    const choice = modelChoice(
      id === current.id ? service : threadService(ref.current, {}),
    );
    setDrafts((all) => {
      const next = { ...(all[id] ?? empty), ...change };
      if(!next.q.trim())next.bookRefs=undefined;
      next.choice =
        next.q || next.image || next.imageRequest || next.shareUntil || next.page
          ? (next.choice ?? (choice.provider==="none" ? undefined : choice))
          : undefined;
      return { ...all, [id]: next };
    });
  }
  // 每次选图只对发起它的那份草稿生效。切换会话不会取消读取，
  // 重新选图、移除附件或删除对话后，旧的成功和失败回调都应忽略。
  function beginImage() {
    const id = current.id;
    const request = Symbol();
    edit({ imageRequest: request, error: "" }, id);
    return (result: { image: string } | { error: string }) => {
      setDrafts((all) => {
        const target = all[id];
        if (target?.imageRequest !== request) return all;
        return {
          ...all,
          [id]: { ...target, imageRequest: undefined, error: "", ...result },
        };
      });
    };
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
  function configureDefaults(change: Partial<ChatSettings>) {
    if (
      change.endpoint !== undefined &&
      change.endpoint !== ref.current.endpoint
    ) {
      // 自定义服务只有一个共享地址，换地址后不能再沿用旧接口的会话模型名。
      const latest = ref.current.chat;
      const last = ref.current.lastChatModel;
      setDrafts((all) =>
        Object.fromEntries(
          Object.entries(all).map(([id, draft]) => [
            id,
            draft.choice?.provider === "api"
              ? { ...draft, choice: { provider: "api" } }
              : draft,
          ]),
        ),
      );
      patch({
        lastChatModel: last?.provider === "api" ? { provider: "api" } : last,
        ...change,
        chat: {
          ...latest,
          threads: latest.threads.map((t) =>
            t.apiModel === undefined ? t : { ...t, apiModel: undefined },
          ),
        },
      });
    } else patch(change);
  }
  function configure(change: Partial<ServiceConfig>) {
    if (change.endpoint !== undefined) return configureDefaults(change);
    const next = { ...service, ...change };
    const choice = modelChoice(next);
    // 在配置页预填其他服务的模型名不会切换当前服务，也不计入最近使用。
    const fields =
      change.model === undefined
        ? choice
        : { provider: next.provider, apiModel: next.model };
    const remember =
      change.provider !== undefined ||
      (next.provider === "api" && !!next.model.trim());
    patch({
      chat: updateChat(ref.current.chat, current.id, fields),
      ...(remember ? { lastChatModel: choice } : {}),
    });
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
        !t.provider &&
        !t.deepseekEffort &&
        !t.kimiEffort &&
        t.glmThinking === undefined &&
        t.glmVisionThinking === undefined &&
        !t.openrouterEffort &&
        !t.chatCodex &&
        !drafts[t.id]?.skipThinking &&
        t.apiModel === undefined &&
        t.folder === folder &&
        !drafts[t.id]?.q &&
        !drafts[t.id]?.image &&
        !drafts[t.id]?.imageRequest &&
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
  function seed(q: string, shareUntil = "", refs:BookRef[] = []) {
    const id =
      current.messages.length ||
      current.archived ||
      draft.q ||
      draft.image ||
      draft.imageRequest ||
      draft.shareUntil
        ? start()
        : current.id;
    edit({ ...empty, q, shareUntil, externalText: true,bookRefs:uniqueBookRefs(refs) }, id);
  }
  function remove(id: string) {
    if (active.current.has(id)) return;
    reading.current.delete(id);
    changeBook((b) => removeChat(b, id));
    forget(id);
  }
  function fork(i: number) {
    changeBook((b) => addChat(b, forkChat(current, i)));
  }
  function editKnowledge(
    index: number,
    original: Message,
    knowledge: Knowledge,
  ) {
    const thread = ref.current.chat.threads.find((t) => t.id === current.id);
    if (thread?.messages[index] !== original || original.role !== "assistant")
      return;
    const messages = thread.messages.slice();
    messages[index] = { ...original, knowledge };
    shareCapture(original, messages[index]);
    const views = pageViews.get(original);
    if (views) pageViews.set(messages[index], views);
    if (draft.page?.source === original) edit({ page: { ...draft.page, source: messages[index] } });
    changeThread(thread.id, { messages });
  }
  const turns = useMemo(
    () => contextTurns(current.messages),
    [current.messages],
  );
  function askNotes(rows: Passage[], strict: boolean, scope:Scope={}):true|string {
    const live = ref.current;
    const now = threadService(
      live,
      current.provider
        ? current
        : {
            ...draft.choice,
            apiModel: current.apiModel ?? draft.choice?.apiModel,
          },
    );
    if (
      live.chat.selected !== current.id ||
      live.chat.threads.find(t=>t.id===current.id)?.archived ||
      now.provider !== service.provider ||
      now.model !== service.model ||
      now.endpoint !== service.endpoint ||
      active.current.has(current.id) ||
      current.archived
    )
      return "当前对话或模型已变化，请重新打开查找。";
    if (draft.image || draft.imageRequest || draft.shareUntil)
      return "查笔记前请移除截图或其他附带资料。";
    if (now.provider==="none" || (isCustom(now.provider)&&!customService(now.provider,"chat")) ||
        (now.provider==="api"&&!customReady(now,token)))
      return "未连接问答模型，仍可在本机查阅。请在问答顶部选择已配置的模型。";
    const checked=prepareLibraryQuestion(live.notes,draft.q,rows,strict,scope);
    if(typeof checked==="string")return checked;
    void send(checked.plan,{evidence:checked.evidence});
    return true;
  }
  async function send(
    plan: ReturnType<typeof buildPrompt>,
    options?: { evidence: Evidence } | { summary: string; service?: ServiceConfig },
  ) {
    const summary =
      options && "summary" in options ? options.summary : undefined;
    const evidence =
      options && "evidence" in options ? options.evidence : undefined;
    if (
      summary &&
      (plan.action !== "note" || !draft.includeHistory || !plan.count)
    )
      return;
    // 独立提炼请求不读取、发送或重置输入框内的草稿、图片和附带资料。
    const outgoing = summary ? { ...empty, q: summary }
      : draft.image && !draft.q.trim() ? { ...draft, q: imageQuestion } : draft;
    const requestService = options && "summary" in options && options.service ? options.service : service;
    if (requestService.provider==="none" || (isCustom(requestService.provider)&&!customService(requestService.provider,"chat"))) {
      edit({error:"先在对话顶部选择模型，或到「AI 服务中心」设置默认 AI 模型。内容还没有发送。"});
      return;
    }
    if(requestService.provider==="api" && !customReady(requestService,token)){
      edit({error:"请在「AI 服务中心 → 我的服务」补全自定义接口、模型名和本次密钥。内容还没有发送。"});
      return;
    }
    if (
      active.current.has(current.id) ||
      (outgoing.image && textOnly(requestService.provider)) ||
      draft.imageRequest ||
      !outgoing.q.trim() ||
      !plan.prompt ||
      current.archived
    )
      return;
    const id = current.id,
      before = current.messages,
      updated = current.updated;
    const createDraft = !summary && !evidence && draftCommand(outgoing.q);
    const originId = crypto.randomUUID();
    let capture: ReturnType<Profile["capture"]>;
    // 在发送时固定授权范围，预填、粘贴、拖入及整理指令都不作为本人提问。
    try {
      if (
        !createDraft &&
        !summary &&
        !evidence &&
        profile?.enabled &&
        !draft.externalText &&
        !draft.image &&
        !draft.shareUntil &&
        draft.includeHistory &&
        !draft.skipProfile &&
        !profile.paused(id) &&
        !studyIntent(draft.q)
      )
        capture = profile.capture(id);
    } catch {
      // 个人特征不可用不阻断问答。
    }
    const question: Message = {
      originId,
      role: "user",
      ...(outgoing.bookRefs?.length?{bookRefs:outgoing.bookRefs}:{}),
      ...(evidence ? { viaNotes: true } : {}),
      text: outgoing.q.trim() + (plan.pageNote ?? ""),
      at: Date.now(),
      ...(outgoing.image ? { imageAttached: true } : {}),
    };
    if (outgoing.image) rememberPicture(question, outgoing.image);
    const messages = [...before, question];
    const route = serviceArgs("chat", requestService, token);
    const reasoning = chatReasoning(requestService.provider, current, draft.skipThinking, !!summary || createDraft);
    const serviceLabel = serviceName(requestService.provider, requestService) + reasoning.suffix;
    let firstTextMs: number | undefined;
    const buffer = replyBuffer(plan.knowledgeMarker, () => {
      firstTextMs ??= Math.max(0, Date.now() - question.at!);
    });
    const progress = native ? new Channel<ProgressEvent>() : undefined;
    const controller = native ? undefined : new AbortController();
    const receive = (event: ProgressEvent) => {
      const live = active.current.get(id);
      if (!live || live.buffer !== buffer || live.stopping) return;
      if (typeof event === "string") {
        mark(id, {
          ...live,
          stage: event,
          compatibility: live.compatibility || event === "compatibility",
        });
      } else if (!createDraft) {
        if ("reset" in event) firstTextMs = undefined;
        buffer.receive(event);
      }
    };
    if (progress) progress.onmessage = receive;
    mark(id, {
      label: serviceLabel,
      started: question.at!,
      requestId: progress?.id,
      controller,
      buffer,
    });
    // 在发起请求时记录选择，异步回包只更新原会话。
    const choice = modelChoice(service);
    patch({
      chat: updateChat(ref.current.chat, id, {
        messages,
        updated: question.at,
        ...choice,
      }),
      ...(!summary ? {lastChatModel: choice} : {}),
    });
    edit(summary ? { error: "" } : empty);
    try {
      if (createDraft) await call<boolean>("chat_note_draft", {});
      let reply = await call<string>("ask", {
        ...route,
        ...reasoning.args,
        ...(progress ? { progress } : { signal: controller?.signal, receive }),
        prompt: createDraft ? draftPrompt(question.text) : plan.prompt,
        image: outgoing.image,
      });
      if (controller?.signal.aborted) throw Error("已停止");
      if (!reply.trim()) throw Error("返回内容为空");
      if (createDraft) {
        if (active.current.get(id)?.stopping ||
            ref.current.chat.threads.find(t=>t.id===id)?.messages.at(-1)!==question)
          throw Error("codex_cancelled");
        const draft = draftArguments(reply);
        const result = await call<{status:string; draftId:string}>("chat_note_draft", {draft});
        reply = draftReceipt(result);
      }
      const { text, knowledge, memory } = readKnowledge(
        question.text,
        reply,
        plan.knowledgeMarker,
        plan.usesMemory && !!capture,
      );
      if (!text.trim()) throw Error("返回内容为空");
      const at = Date.now();
      // 可能在等待时编辑过旧轮的标签。保留最新消息对象，别覆盖人工修改。
      const latest = ref.current.chat.threads.find((t) => t.id === id);
      if (latest?.messages.at(-1) !== question) return;
      changeThread(id, {
        messages: [
          ...latest.messages,
          {
            role: "assistant",
            ...(evidence ? { evidence } : {}),
            originId,
            knowledge,
            text: summary || evidence || createDraft || plan.action ? text
              : pageAnswer(outgoing.q, text, draft.answerMode, !!outgoing.image),
            at,
            serviceLabel,
            firstTextMs,
            action: createDraft ? undefined : plan.action,
            noteOmitted: plan.noteOmitted,
          },
        ],
        updated: at,
      });
      try {
        capture?.(
          originId,
          question.text,
          memory,
          knowledge?.source === "ai" ? knowledge.tags : [],
        );
      } catch {
        // 记录失败不能回滚已经完成的回答，也不另存原文。
      }
    } catch (e) {
      const latest = ref.current.chat.threads.find((t) => t.id === id);
      if (latest?.messages.at(-1) !== question) return;
      changeThread(id, { messages: latest.messages.slice(0, -1), updated });
      edit(
        {
          ...(summary ? {} : draft),
          error:
            controller?.signal.aborted || String(e) === "codex_cancelled"
              ? ""
              : serviceLabel + " · " + String(e),
        },
        id,
      );
    } finally {
      buffer.close();
      if (progress) progress.onmessage = () => {};
      mark(id);
    }
  }
  return {
    personal:(q:string,source:"问答"|"问答听写")=>localAnswer(q,source,ref.current),
    shared:(q:string)=>contextFor(q,ref.current,true),
    book,
    current,
    profile,
    editKnowledge,
    reading: reading.current,
    pageViews,
    snapshot: () => snapshotThread(current, pageViews),
    pending,
    waiting,
    stop,
    service,
    configure,
    configureDefaults,
    draft,
    drafts,
    beginImage,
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
    askNotes,
    savedImages,
    notes: d.notes,
  };
}
export type Chats = ReturnType<typeof useChats>;
