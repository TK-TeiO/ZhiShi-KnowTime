import { syncIntent } from "./libraryTransfer";
import { getOptions } from "./customServices";
import { Dictation } from "./Dictation";
import { Comparison, PracticeSwitch } from "./English";
import { readCoaching } from "./englishPractice";
import { usePractice, readAloud, stopReading } from "./reading";
import {
  useState,
  useMemo,
  useSyncExternalStore,
  useRef,
  useLayoutEffect,
  useEffect,
  type ReactNode,
} from "react";
import {
  Play,
  Bookmark,
  ArrowDown,
  ArrowUp,
  ArchiveRestore,
  Check,
  Copy,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Image as Picture,
  BookOpen,
  Monitor,
  NotebookPen,
  Paperclip,
  Search,
  Sparkles,
  SquarePen,
  Square,
  X,
  ListPlus,
  TextQuote,
  MessagesSquare,
  CalendarDays,
  ShieldOff,
  Shield,
} from "lucide-react";
import { StudyContent as MessageBody } from "./StudyContent";
import { PageSession } from "./PageLab";
import { DemoLesson } from "./DemoSession";
import { imageQuestion } from "./pageAnswers";
import { GroundedAnswer } from "./KnowledgeBaseView";
import { AskLibrary } from "./AskLibrary";
import { noteRequest } from "./knowledgeBase";
import { AnswerTags } from "./AnswerTags";
import { pictureFor } from "./studyPages";
import { SaveChatNote } from "./SaveChatNote";
import { ChatLibrary, ThreadActions } from "./ChatLibrary";
import { TagButton } from "./TagExplorer";
import { buildPrompt, type AnswerMode } from "./conversations";
import { ChatThinking } from "./ChatThinking";
import { textOnly } from "./serviceConfig";
import { revealMatch, useChatFind } from "./chatFind";
import type { Chats, Pending } from "./useChats";
import { brief, clock, date } from "./model";
import { inform } from "./PromptHost";
import { QuestionMap } from "./QuestionMap";
import { useChatReading } from "./useChatReading";
import "./chat.css";

const stageLabels = {
  compatibility: "正在等待完整回答",
  starting: "正在连接",
  waiting: "正在等待回答",
  thinking: "正在思考",
  reconnecting: "正在重新连接",
  finishing: "正在接收完整回答",
};
function ReplyTiming({first, total}: {first?: number; total: number}) {
  if (!Number.isFinite(total) || total < 0 || total > 900000) return null;
  const seconds = (ms: number) => ms < 100 ? "<0.1" : (ms / 1000).toFixed(1);
  return <small className="chat-timing" data-search-ignore
    title="从发出问题到收到完整回答。首字为本机首次显示正文预览的时间，包含在总用时内。">
    {first !== undefined && first >= 0 && first <= total && <>首字 {seconds(first)} 秒 · </>}
    用时 {seconds(total)} 秒
  </small>;
}
function QuestionImage({src, saved}: {src?: string; saved: boolean}) {
  const [large, zoom] = useState(false);
  if (!src) return <small className="attachment-marker" data-search-ignore>
    <Picture />这轮附过图片，当前找不到原图
  </small>;
  return <button type="button" className="chat-picture" data-search-ignore
    aria-expanded={large} aria-label={large ? "收起题图" : "放大题图"} onClick={() => zoom(!large)}>
    <img src={src} alt="本轮题图" loading="lazy" />
    <small>{saved ? "题图已存入笔记" : "退出前存为笔记可保留题图"} · {large ? "收起" : "放大"}</small>
  </button>;
}
function ReplyStatus({ request, index }: { request: Pending; index: number }) {
  const { text, diagram } = useSyncExternalStore(
    request.buffer.subscribe,
    request.buffer.read,
  );
  const elapsed = Math.max(
    0,
    Math.floor((Date.now() - request.started) / 1000),
  );
  const label = request.stopping
    ? "正在停止"
    : request.stage === "reconnecting" && !text
      ? stageLabels.reconnecting
      : request.compatibility
        ? stageLabels.compatibility
        : diagram
          ? "正在生成交互演示"
          : text
            ? "正在回答"
            : request.stage
              ? stageLabels[request.stage]
              : "正在准备";
  return (
    <div>
      <div
        id={"msg-" + index}
        className="chat-turn chat-stream"
        aria-busy="true"
      >
        <div className="assistant-name">
          <Sparkles />
          学习伙伴
          <small className="chat-model" title={request.label}>
            {request.label}
          </small>
        </div>
        {text && (
          <div className="answer">
            <MessageBody text={text} />
          </div>
        )}
        <div className="chat-wait">
          <span role="status">
            <i aria-hidden="true" />
            {label}
          </span>
          {diagram && <span className="chat-received">已接收 {request.buffer.receivedChars().toLocaleString()} 字符</span>}
          <time title="已用时间">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </time>
        </div>
      </div>
    </div>
  );
}

function CopyMessage({ text }: { text: string }) {
  const [done, set] = useState(false);
  useEffect(() => {
    if (done) {
      const timer = window.setTimeout(() => set(false), 1700);
      return () => window.clearTimeout(timer);
    }
  }, [done]);
  return (
    <button
      title={done ? "已复制" : "复制消息"}
      aria-label={done ? "已复制" : "复制消息"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set(true);
        } catch {
          inform("无法复制", "请选中文字后按 Ctrl + C 复制。");
        }
      }}
    >
      {done ? <Check /> : <Copy />}
    </button>
  );
}
type Props = {
  chats: Chats;
  openBook:(ref:import("./bookRef").BookRef)=>void;
  showTags: (tag?:string) => void;
  syncCommand: (action: "run"|"status")=>Promise<string>;
  hidden: boolean;
  today: string;
  days: string[];
  values: number[];
  reference: string;
  portrait: ReactNode;
  services: ReactNode;
  screenshot: (f?: File) => void;
  screen: () => void;
  excerpt: (messageIndex: number) => void;
  saveNote: (messageIndex: number) => void;
  origin?: { threadId: string; messageIndex: number; term?:string };
  importPlan: (text: string, newBook?: boolean) => void;
  collect: () => void;
  example: () => void;
  suggest: () => void;
  review: () => void;
};
export function ChatSpace({
  chats, syncCommand, openBook,
  showTags,
  hidden,
  today,
  days,
  values,
  reference,
  portrait,
  services,
  screenshot,
  screen,
  saveNote,
  excerpt,
  origin,
  importPlan,
  collect,
  example,
  suggest,
  review,
}: Props) {
  const { current, draft, edit, waiting, profile } = chats;
  const practice = usePractice();
  const paused = profile?.enabled && profile.paused(current.id);
  const answering = chats.pending.get(current.id);
  const { q, shareUntil, image, error, includeHistory } = draft;
  const addingImage = !!draft.imageRequest;
  const textModelWithImage = !!image && textOnly(chats.service.provider);
  const share = !!shareUntil;
  const { messages } = current;
  const page = draft.page;
  const question = image && !q.trim() ? imageQuestion : q;
  const folder = chats.book.folders.find((f) => f.id === current.folder);
  const input = useRef<HTMLTextAreaElement>(null),
    history = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const {
    finding,
    term,
    startFind,
    searchFor,
    move,
    count,
    cursor,
    focus,
    matches,
  } = useChatFind(history, current);
  const { away, unseen, bottom, jumpTo, save } = useChatReading(
    history,
    chats.reading,
    current,
    focus !== undefined,
  );
  const personal =
    profile?.enabled &&
    !paused &&
    !draft.externalText &&
    !draft.skipProfile &&
    !image &&
    !share &&
    includeHistory
      ? profile.guide(q)
      : undefined;
  const historyTurns=getOptions(chats.service.provider).historyTurns;
  const plan = useMemo(
    () => buildPrompt(chats.turns, question, reference, includeHistory, personal, undefined, {
      mode: draft.answerMode, fullPrograms: draft.fullPrograms, image: !!image, practice: practice.enabled, historyTurns,
      page: page && !noteRequest(q) ? { index: messages.indexOf(page.source), info: page.info } : undefined,
    }),
    [chats.turns, question, q, image, page, messages, reference, includeHistory, personal, draft.answerMode, draft.fullPrograms, practice.enabled, historyTurns],
  );
  const canChooseSource = includeHistory && !plan.action && chats.turns.slice(0,historyTurns).some(t => t.compact);
  const omitted = messages.length - plan.count;
  const noNoteContext =
    !!plan.noteOmitted && plan.count === 0 && !image && !share;
  const [saving, chooseNote] = useState<number>();
  const multiple = messages.filter((m) => m.role === "assistant").length > 1;
  const [library, showLibrary] = useState<string>();
  const scopeKey = JSON.stringify([
    current.id,
    chats.service.provider,
    chats.service.model,
    chats.service.endpoint,
  ]);
  useLayoutEffect(() => {
    showLibrary(undefined);
    chooseNote(undefined);
  }, [scopeKey]);
  function consult() {
    if (!editable) return;
    if (image || share || addingImage) {
      void inform(
        "请先移除其他附件",
        "查笔记时只会发送你选中的文字。请先移除截图、取消附带计划和七日记录，或单独发送其他资料。",
      );
      return;
    }
    toggleScope(false);
    showLibrary(scopeKey);
  }
  const [showScope, toggleScope] = useState(false);
  const editable = !current.archived && !waiting;
  function focusInput() {
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }
  function choose(id: string, searchText = "") {
    chats.open(id);
    searchFor(searchText || undefined, id);
    toggleScope(false);
    if (!searchText) focusInput();
  }
  function start(folder?: string) {
    chats.start(folder);
    searchFor();
    toggleScope(false);
    focusInput();
  }
  function toggleBookmark(index: number) {
    const marks = current.bookmarks ?? [];
    chats.changeThread(current.id, {
      bookmarks: marks.includes(index)
        ? marks.filter((i) => i !== index)
        : [...marks, index],
    });
  }
  function follow(index: number) {
    searchFor();
    jumpTo(index, true);
  }

  useLayoutEffect(() => {
    const root = history.current;
    if (!root || !matches?.reveal) return;
    const hit = matches.hits[matches.cursor];
    if (!hit) return;
    const reveal = () => {
      revealMatch(root, hit.range);
      save();
    };
    // Position the turn before revealing a keyword deep inside a long answer.
    if (matches.query.answer !== undefined) {
      const frame = requestAnimationFrame(reveal);
      return () => cancelAnimationFrame(frame);
    }
    reveal();
  }, [matches]);

  useLayoutEffect(() => {
    if (!origin || origin.threadId !== current.id) return;
    searchFor(origin.term||undefined,current.id,origin.messageIndex);
    const el = document.getElementById("msg-" + origin.messageIndex);
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      const scroller = history.current;
      if (!scroller) return;
      el.scrollIntoView({
        block: el.offsetHeight > scroller.clientHeight ? "start" : "center",
      });
      save();
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        el.animate(
          [
            { backgroundColor: "var(--mint)" },
            { backgroundColor: "transparent" },
          ],
          { duration: 1900 },
        );
    });
    return () => cancelAnimationFrame(frame);
  }, [origin]);
  const actionRequest = useRef<{ thread: string; index: number } | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    const request = actionRequest.current;
    if (!request) return;
    if (request.thread !== current.id || error) {
      actionRequest.current = undefined;
      return;
    }
    const answer = messages[request.index];
    if (waiting) return;
    if (!answer) {
      actionRequest.current = undefined;
      return;
    }
    actionRequest.current = undefined;
    // 用户等候时可能已翻到别处，保留回答下方的手动入口。
    if (answer.role !== "assistant" || away || finding) return;
    if (answer.action === "plan") importPlan(answer.text, true);
    if (answer.action === "note") saveNote(request.index);
  }, [
    current.id,
    messages,
    waiting,
    error,
    importPlan,
    saveNote,
    away,
    finding,
  ]);
  const priorPending = useRef("");
  const spokenRequest = useRef<{thread:string; size:number} | null>(null);
  useLayoutEffect(() => {
    const expected = spokenRequest.current;
    if (!expected) return;
    if (expected.thread !== current.id) { spokenRequest.current=null; return; }
    if (waiting) return;
    spokenRequest.current=null;
    const answer = messages.at(-1);
    if (messages.length !== expected.size + 2 || answer?.role !== "assistant" ||
        !answer.originId || answer.originId !== messages.at(-2)?.originId ||
        document.querySelector("dialog[open],.shade") || finding || away) return;
    const pair = readCoaching(answer.text);
    if (pair) void readAloud(answer.originId,pair.natural,1,true);
  }, [current.id, waiting, messages, finding, away]);
  useLayoutEffect(() => {
    if (
      priorPending.current === current.id &&
      !waiting &&
      document.activeElement === document.body
    )
      focusInput();
    priorPending.current = waiting ? current.id : "";
  }, [current.id, waiting]);

  useLayoutEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    }
  }, [q, current.id, editable]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || document.querySelector("dialog[open],.shade"))
        return;
      if (e.ctrlKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        startFind();
        requestAnimationFrame(() => {
          searchBox.current?.focus();
          searchBox.current?.select();
        });
      }
      if (e.key === "F3" && searchBox.current) {
        e.preventDefault();
        move(e.shiftKey ? -1 : 1);
      }
      if (e.key === "Escape") {
        searchFor();
        toggleScope(false);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [current.id]);
  const [syncReply, showSync] = useState("");
  const [receipt,notifyCoach]=useState("");
  useEffect(()=>notifyCoach(""),[current.id]);
  const direct=includeHistory&&!paused&&!draft.skipProfile&&!image&&!share&&!addingImage&&!page&&
    !draft.bookRefs?.length&&!plan.practice&&!plan.action&&(!draft.externalText||draft.dictated);
  const syncAction=syncIntent(q);
  function send() {
    if (textModelWithImage) return;
    if(syncAction&&editable){
      if(draft.externalText||image||share||addingImage){
        showSync("为避免误触，请在空白输入框直接键入「同步一下」，不要附带粘贴内容或附件。");return;
      }
      edit({q:"",error:""});
      showSync("正在核对知时资料…");
      void syncCommand(syncAction).then(showSync);
      return;
    }
    if(direct&&editable){
      const reply=chats.personal(q,draft.dictated?"问答听写":"问答");
      if(reply){
        notifyCoach(reply);
        edit({q:"",dictated:false,externalText:false,error:""});
        return;
      }
    }
    notifyCoach("");
    if (noteRequest(q)) return consult();
    if (addingImage || !question.trim() || plan.tooLarge || noNoteContext || !editable)
      return;
    searchFor();
    toggleScope(false);
    if (plan.action)
      actionRequest.current = {
        thread: current.id,
        index: messages.length + 1,
      };
    stopReading();
    spokenRequest.current = plan.practice ? {thread:current.id,size:messages.length} : null;
    const context=direct?chats.shared(q):"";
    void chats.send(context?{...plan,prompt:context+"\n\n"+plan.prompt}:plan);
  }

  // 计时器每半秒刷新，输入和刷新都不需要重绘整段历史。
  const openSource=useRef(openBook);
  openSource.current=openBook;
  const actions = useRef({ saveNote, excerpt, importPlan, fork: chats.fork });
  useLayoutEffect(() => {
    actions.current = { saveNote, excerpt, importPlan, fork: chats.fork };
  });
  const transcript = useMemo(
    () =>
      messages.map((m, i) => {
        const mine = m.role === "user",
          at = m.at ? new Date(m.at) : null;
        const comparison = !mine && !m.evidence && !m.action ? readCoaching(m.text) : undefined;
        const body = comparison?.body ?? m.text;
        const stamp = at ? date(at) : "";
        const divider =
          at &&
          (!messages[i - 1]?.at ||
            date(new Date(messages[i - 1].at!)) !== stamp);
        return (
          <div key={current.id + ":" + i}>
            {divider && (
              <div className="chat-date">
                {stamp === today ? "今天" : stamp}
              </div>
            )}
            <div
              id={"msg-" + i}
              className={
                "chat-turn" +
                (mine ? " mine" : "") +
                (i === focus ? " hit" : "")
              }
            >
              {!mine && (
                <div className="assistant-name">
                  <Sparkles />
                  学习伙伴
                  {m.serviceLabel && (
                    <small className="chat-model" title={m.serviceLabel}>
                      {m.serviceLabel}
                    </small>
                  )}
                  {m.at != null && m.originId && messages[i-1]?.originId === m.originId && (
                    <ReplyTiming first={m.firstTextMs} total={m.at - messages[i-1].at!} />
                  )}
                </div>
              )}
              <div className={mine ? "me" : "answer"}>
                {m.imageAttached && (
                  <QuestionImage src={pictureFor(m) ?? chats.savedImages.get(m)}
                    saved={chats.savedImages.has(m)} />
                )}
                {m.noteOmitted ? (
                  <div className="ks-scope" data-search-ignore>
                    本次 AI 整理未带入最早的 {m.noteOmitted}{" "}
                    条历史消息。保存笔记时仍可查看原问答。
                  </div>
                ) : null}
                {comparison && <Comparison parts={comparison} owner={m.originId || current.id+":"+i}
                  original={messages[i-1]?.role==="user" ? messages[i-1].text : undefined}/>}
                <DemoLesson.Provider value={mine ? null : m}>
                {!mine && m.evidence ? (
                  <GroundedAnswer
                    text={m.text}
                    evidence={m.evidence}
                    notes={chats.notes}
                  />
                ) : !mine && m.text.includes('"page-replacement"') ? (
                  <PageSession.Provider value={{
                    read: key => chats.pageViews.get(m)?.get(key),
                    change: (key, view) => {
                      const views = chats.pageViews.get(m) ?? new Map();
                      views.set(key, view);
                      chats.pageViews.set(m, views);
                    },
                    ask: (info, label) => {
                      edit({ page: { source: m, info, label } });
                      requestAnimationFrame(() => input.current?.focus());
                    },
                  }}>
                    <MessageBody text={body} />
                  </PageSession.Provider>
                ) : (
                  body && <MessageBody text={body} />
                )}
                </DemoLesson.Provider>
              </div>
              {mine&&!!m.bookRefs?.length&&<div className="chat-sources" data-search-ignore>
                {m.bookRefs.map((r,j)=><button key={j} onClick={()=>openSource.current(r)}>回到原页 · {r.label||"第 "+r.page+" 页"}{r.area&&" · 框选 "+(j+1)}</button>)}
              </div>}
              {!mine && m.knowledge && (
                <AnswerTags
                  showTags={showTags}
                  knowledge={m.knowledge}
                  onSave={(value) => chats.editKnowledge(i, m, value)}
                />
              )}
              <div className="message-actions">
                {mine && (
                  <button
                    title={
                      current.bookmarks?.includes(i) ? "取消书签" : "添加书签"
                    }
                    aria-pressed={current.bookmarks?.includes(i) ?? false}
                    onClick={() => toggleBookmark(i)}
                  >
                    <Bookmark
                      fill={
                        current.bookmarks?.includes(i) ? "currentColor" : "none"
                      }
                    />
                  </button>
                )}
                {m.at && <small>{clock(m.at)}</small>}
                <CopyMessage text={m.text} />
                {!mine && (
                  <>
                    <button
                      title="存为笔记"
                      aria-haspopup={
                        multiple && m.action !== "note" ? "dialog" : undefined
                      }
                      onClick={() =>
                        multiple && m.action !== "note"
                          ? chooseNote(i)
                          : actions.current.saveNote(i)
                      }
                    >
                      <NotebookPen />
                      <span>
                        {m.action === "note" ? "预览笔记" : "存为笔记"}
                      </span>
                      {multiple && m.action !== "note" && <ChevronDown />}
                    </button>
                    <button title="把本轮问答加入摘录篮" onClick={() => actions.current.excerpt(i)}>
                      <TextQuote /><span>摘录</span>
                    </button>
                    <button
                      title="转为任务"
                      onClick={() =>
                        actions.current.importPlan(m.text, m.action === "plan")
                      }
                    >
                      <ListPlus />
                      <span>
                        {m.action === "plan" ? "创建计划书" : "转为任务"}
                      </span>
                    </button>
                    <button
                      title="从这条回答创建新对话，保留之前的上下文"
                      onClick={() => {
                        actions.current.fork(i);
                        searchFor();
                        focusInput();
                      }}
                    >
                      <GitBranch />
                      <span>从此处分支</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      }),
    [
      messages,
      focus,
      today,
      current.id,
      current.bookmarks,
      chats.notes,
      showTags,
      chats.savedImages,
      multiple,
    ],
  );
  return (
    <div className="chat-space">
      {saving !== undefined && messages[saving]?.role === "assistant" && (
        <SaveChatNote
          chats={chats}
          index={saving}
          close={() => chooseNote(undefined)}
          single={() => saveNote(saving)}
          collect={collect}
          summarize={({ question, plan }, service) => {
            searchFor();
            toggleScope(false);
            actionRequest.current = {
              thread: current.id,
              index: messages.length + 1,
            };
            void chats.send(plan, { summary: question, service });
          }}
        />
      )}
      {library === scopeKey && editable && (
        <AskLibrary chats={chats} close={() => showLibrary(undefined)} />
      )}
      {!hidden && (
        <ChatLibrary
          showTags={showTags}
          chats={chats}
          today={today}
          choose={choose}
          start={start}
        />
      )}
      <div className="chat" aria-label="知识问答">
        <header className="chat-head">
          {hidden && <TagButton show={showTags}/>}
          {hidden && (
            <button title="新对话" onClick={() => start()}>
              <SquarePen />
            </button>
          )}
          {folder && <span className="chat-crumb">{folder.name} /</span>}
          <ThreadActions asTitle thread={current} chats={chats} />
          <div className="spacer" />
          {profile?.enabled && (
            <button
              className="chat-private"
              aria-pressed={!paused}
              aria-label="本对话的 AI 记忆"
              title={
                paused
                  ? "本对话不使用和更新记忆，点击恢复"
                  : "本对话启用本机记忆，用于个性化回答。点击暂停"
              }
              onClick={() => profile.toggle(current.id)}
            >
              {paused ? <ShieldOff /> : <Shield />}
              <span>{paused ? "记忆已暂停" : "AI 记忆"}</span>
              <i aria-hidden="true" />
            </button>
          )}
          {messages.some((m) => m.role === "assistant") && (
            <button
              className="ks-collect"
              aria-label="整理整段对话"
              title="在本机收录原文。要提炼多轮要点，点回答下的「存为笔记」"
              disabled={waiting}
              onClick={collect}
            >
              <NotebookPen />
              <span>整段笔记</span>
            </button>
          )}
          {services}
          {finding ? (
            <div className="chat-search">
              <Search />
              <input
                type="search"
                ref={searchBox}
                aria-label="在当前对话中搜索"
                placeholder="在当前对话中搜索"
                value={term}
                onChange={(e) => searchFor(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing)
                    move(e.shiftKey ? -1 : 1);
                }}
              />
              <small role="status" aria-live="polite" aria-atomic="true">
                {count
                  ? `${cursor + 1} / ${count}`
                  : term.trim()
                    ? "无结果"
                    : "0 / 0"}
              </small>
              <button
                title="上一条匹配"
                aria-keyshortcuts="Shift+Enter Shift+F3"
                disabled={!count}
                onClick={() => move(-1)}
              >
                <ChevronUp />
              </button>
              <button
                title="下一条匹配"
                aria-keyshortcuts="Enter F3"
                disabled={!count}
                onClick={() => move(1)}
              >
                <ChevronDown />
              </button>
              <button
                aria-label="关闭查找"
                title="关闭查找 (Esc)"
                onClick={() => searchFor()}
              >
                <X />
              </button>
            </div>
          ) : (
            <button
              className="chat-find"
              aria-label="查找当前对话"
              title="查找当前对话 (Ctrl + F)"
              aria-keyshortcuts="Control+f"
              onClick={() => {
                startFind();
                requestAnimationFrame(() => searchBox.current?.focus());
              }}
            >
              <Search />
            </button>
          )}
        </header>
        <div className="chat-reading">
          <div className="history" ref={history} onScroll={() => save()}>
            {!messages.length ? (
              <div className="zero">
                {portrait}
                <h2>今天想弄懂什么？</h2>
                <p>从一道题开始，或把截图粘贴到下方。</p>
                <div className="row">
                  <button
                    onClick={() => {
                      chats.seed(
                        "用生活中的例子解释进程和线程，再出一道自测题。",
                      );
                      focusInput();
                    }}
                  >
                    <Sparkles />
                    讲清一个概念
                  </button>
                  <button onClick={suggest}>
                    <ListPlus />
                    拆解学习计划
                  </button>
                  <button onClick={review}>
                    <CalendarDays />
                    复盘近七天
                  </button>
                  <button onClick={example} title="本机示例，不发起问答">
                    <Play />
                    智能 UI 示例
                  </button>
                </div>
              </div>
            ) : (
              <div className="chat-feed">
                {transcript}
                {answering && (
                  <ReplyStatus request={answering} index={messages.length} />
                )}
              </div>
            )}
          </div>
          <QuestionMap
            key={current.id}
            thread={current}
            history={history}
            jump={follow}
            toggle={toggleBookmark}
            waiting={waiting}
          />
          {unseen ? (
            <button
              className="to-bottom new-reply"
              onClick={() => follow(messages.length - 1)}
            >
              <ArrowDown />
              查看新回答
            </button>
          ) : (
            away && (
              <button
                className="to-bottom"
                aria-label="回到最新消息"
                title={waiting ? "跳到末尾并跟随回答" : "回到最新消息"}
                onClick={() => bottom(true)}
              >
                <ArrowDown />
              </button>
            )
          )}
        </div>
        <div className="chat-bottom">
          {current.archived ? (
            <div className="archive-note">
              已归档，恢复后可继续对话。
              <button
                onClick={() =>
                  chats.changeThread(current.id, { archived: false })
                }
              >
                <ArchiveRestore />
                取消归档
              </button>
            </div>
          ) : (
            <>
              {receipt&&<div className="sync-answer" role="status" data-coach-receipt><span>知时 · 本机记忆　{receipt}</span><button aria-label="关闭记忆回复" onClick={()=>notifyCoach("")}><X/></button></div>}
              {syncReply&&<div className="sync-answer" role="status"><span>知时 · {syncReply}</span><button aria-label="关闭同步结果" onClick={()=>showSync("")}><X/></button></div>}
              {error && (
                <div role="alert" className="error">
                  {error}
                  <button title="关闭错误" onClick={() => edit({ error: "" })}>
                    <X />
                  </button>
                </div>
              )}
              {!!draft.bookRefs?.length&&<div className="chat-sources">
                <small>本机出处 · {draft.bookRefs.length} 处，存为笔记时保留</small>
                <button disabled={waiting} onClick={()=>edit({bookRefs:undefined})}>移除出处</button>
              </div>}
              {share && (
                <div className="miniChart" aria-label="已选七日专注统计">
                  {values.map((ms, i) => (
                    <div key={i} title={days[i] + " " + brief(ms)}>
                      <div
                        style={{
                          height: Math.max(
                            3,
                            (ms * 32) / Math.max(1, ...values),
                          ),
                        }}
                      />
                      <small>
                        {days[i].slice(5)} · {brief(ms)}
                      </small>
                    </div>
                  ))}
                </div>
              )}
              {!waiting && page && <div className="pr-attachment">
                <details>
                  <summary>{plan.pageNote ? "追问已选步骤 · " + page.label : "本次不附试算，请检查历史范围与附件"}</summary>
                  {page.info}
                </details>
                <button aria-label="移除试算" onClick={() => edit({ page: undefined })}><X /></button>
              </div>}
              {!waiting && <div className="chat-options" role="group" aria-label="本轮回答选项">
                <ChatThinking chats={chats} input={input} />
                {!plan.action && !noteRequest(q) && !syncAction &&
                  <select aria-label="本次回答形式" title="只影响这一问，实际效果取决于模型"
                    value={draft.answerMode} onChange={e=>edit({answerMode:e.target.value as AnswerMode})}>
                    <option value="auto">自动选择演示</option>
                    <option value="text">只讲解</option>
                    <option value="demo">生成交互演示</option>
                  </select>}
                {canChooseSource && <label title="需要修改上轮演示时勾选。原始回答和笔记始终保留完整演示。">
                  <input type="checkbox" checked={draft.fullPrograms}
                    onChange={e=>edit({fullPrograms:e.target.checked})} />附上演示源码
                </label>}
                {canChooseSource && plan.savedBytes>0 &&
                  <small>少发 {(plan.savedBytes/1024).toFixed(1)} KB</small>}
              </div>}
              {textModelWithImage && !waiting && <div role="status" className="chat-image-hint">
                <span>当前模型只接收文字。请切换到看图模型或移除截图，草稿会保留。</span>
                {chats.service.provider === "glm" &&
                  <button type="button" disabled={!editable} onClick={() => {
                    edit({ error: "" });
                    chats.configure({ provider: "glm-vision" });
                    input.current?.focus();
                  }}>切换到 GLM-4.6V-Flash</button>}
              </div>}
              <div className="composer">
                {(image || addingImage) && (
                  <button
                    className="remove-shot"
                    onClick={() => edit({ image: "", imageRequest: undefined })}
                  >
                    {image && <img width="58" src={image} alt="待发截图" />}
                    {addingImage && <span role="status">正在添加图片…</span>}
                    <X />
                    {image ? "移除截图" : "取消添加"}
                  </button>
                )}
                <textarea
                  ref={input}
                  value={q}
                  rows={1}
                  disabled={waiting}
                  aria-label="输入问题"
                  placeholder={
                    waiting
                      ? "回答生成中…"
                      : image ? "输入问题，或直接发送让 AI 读图讲题"
                      : messages.length
                        ? "继续追问…"
                        : "输入问题，Enter 发送，Shift + Enter 换行"
                  }
                  onChange={(e) => {
                    const value = e.target.value;
                    const type = (e.nativeEvent as InputEvent).inputType;
                    edit({
                      q: value,
                      error: "",
                      ...(!value
                        ? { externalText: false, dictated:false }
                        : /insertFromPaste|insertFromDrop|historyUndo|historyRedo/.test(
                              type,
                            )
                          ? { externalText: true, dictated:false }
                          : {}),
                    });
                  }}
                  onPaste={(e) => {
                    if (e.clipboardData.getData("text/plain"))
                      edit({ externalText: true, dictated:false });
                    screenshot(e.clipboardData.files[0]);
                  }}
                  onDrop={(e) => {
                    if (e.dataTransfer.getData("text/plain"))
                      edit({ externalText: true, dictated:false });
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <div className="row">
                  <Dictation key={current.id} target={input} disabled={waiting}
                    change={value=>edit({q:value,error:"",externalText:true,dictated:!draft.externalText||draft.dictated})}/>
                  <PracticeSwitch/>
                  <button
                    type="button"
                    className="file"
                    onClick={screen}
                    disabled={waiting}
                    title="选取屏幕"
                  >
                    <Monitor />
                    <span>选取屏幕</span>
                  </button>
                  <label className="file" title="添加 PNG 图片">
                    <Paperclip />
                    <span>图片</span>
                    <input
                      type="file"
                      hidden
                      accept="image/png"
                      disabled={waiting}
                      onChange={(e) => {
                        screenshot(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="file zb-ask"
                    aria-label="查我的笔记"
                    title="查我的笔记 · 仅发送本次选中的片段"
                    disabled={waiting}
                    onClick={consult}
                  >
                    <BookOpen />
                    <span>查我的笔记</span>
                  </button>
                  <label
                    className="chat-share"
                    title={
                      "计划、周历与七日记录（" +
                      days[0] +
                      " 至 " +
                      days[6] +
                      "）"
                    }
                  >
                    <input
                      type="checkbox"
                      checked={share}
                      disabled={waiting}
                      onChange={(e) =>
                        edit({ shareUntil: e.target.checked ? days[6] : "" })
                      }
                    />
                    附上计划、周历与七日记录
                  </label>
                  <div className="spacer" />
                  {answering ? (
                    <button
                      type="button"
                      className="primary chat-stop"
                      title="停止本次回答，保留问题和附件"
                      aria-label="停止本次回答"
                      disabled={answering.stopping}
                      onClick={chats.stop}
                    >
                      <Square fill="currentColor" />
                    </button>
                  ) : (
                    <button
                      className="primary chat-send"
                      aria-keyshortcuts="Enter"
                      title="发送 (Enter)"
                      aria-label="发送"
                      disabled={
                        waiting ||
                        textModelWithImage ||
                        addingImage ||
                        !question.trim() ||
                        (!syncAction && (plan.tooLarge || noNoteContext))
                      }
                      onClick={send}
                    >
                      <ArrowUp />
                    </button>
                  )}
                </div>
              </div>
              <div className="context-line">
                {waiting ? (
                  <span role="status">
                    {answering?.stopFailed
                      ? "暂未停止，请再点一次停止按钮"
                      : answering && Date.now() - answering.started >= 30000
                        ? "可切到其他对话继续使用 · 最长等待 15 分钟"
                        : "切换模型仅对下一条提问生效"}
                  </span>
                ) : plan.tooLarge ? (
                  <span className="thread-error">
                    本次问题或资料过长，请精简文字或取消附加资料。
                  </span>
                ) : (
                  <>
                    <button
                      className={includeHistory && omitted ? "clipped" : ""}
                      aria-expanded={showScope}
                      onClick={() => toggleScope(!showScope)}
                      title="调整发送范围"
                    >
                      <MessagesSquare />
                      {!messages.length
                        ? "新对话"
                        : !includeHistory
                          ? "仅本次问题"
                          : !plan.count
                            ? historyTurns===0?"模型设置为不带历史":"未带入历史 · 共 " + omitted + " 条"
                            : omitted
                              ? "带上最近 " +
                                plan.count +
                                " 条，已省略 " +
                                omitted +
                                " 条"
                              : "带上当前会话 " + plan.count + " 条历史"}
                      {profile?.enabled && draft.skipProfile && !paused && (
                        <span> · 本次不用记忆</span>
                      )}
                      <ChevronDown />
                    </button>
                    {noNoteContext ? (
                      <button
                        className="ks-local"
                        onClick={collect}
                        title="整段问答保留在本机，不发起 AI 请求"
                      >
                        最近一轮过长，直接整理到本机
                      </button>
                    ) : (
                      <small>
                        {plan.action === "plan"
                          ? "回答后预览新计划书，确认后添加"
                          : plan.action === "note"
                            ? plan.noteOmitted
                              ? "AI 仅整理本次发送的内容，原问答仍可保存"
                              : "AI 整理后预览笔记，确认后保存"
                            : noteRequest(q)
                              ? "发送前将先预览笔记片段"
                              : messages.some((m) => m.viaNotes)
                                ? "笔记问答不会随历史自动重发"
                                : "截图仅本次发送，存入笔记后可保留"}
                      </small>
                    )}
                  </>
                )}
                {showScope && (
                  <div
                    className="context-choices"
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node))
                        toggleScope(false);
                    }}
                  >
                    <button
                      autoFocus
                      aria-pressed={includeHistory}
                      onClick={() => {
                        edit({ includeHistory: true });
                        toggleScope(false);
                      }}
                    >
                      带上当前会话<span>{historyTurns===0?"当前模型不带历史，可在服务管理中调整":historyTurns?"最多带上最近 "+historyTurns+" 轮完整问答":"过长时优先保留最近的完整问答"}</span>
                    </button>
                    <button
                      aria-pressed={!includeHistory}
                      onClick={() => {
                        edit({ includeHistory: false });
                        toggleScope(false);
                      }}
                    >
                      仅本次问题<span>不附带之前的问答</span>
                    </button>
                    {profile?.enabled && !paused && (
                      <button
                        aria-label="本次不用记忆"
                        aria-pressed={draft.skipProfile}
                        onClick={() => {
                          edit({ skipProfile: !draft.skipProfile });
                          toggleScope(false);
                          focusInput();
                        }}
                      >
                        本次不用记忆
                        <span>本轮不使用或更新记忆，发送范围不变</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
