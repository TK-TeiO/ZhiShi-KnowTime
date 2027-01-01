import {BackgroundCoach,CoachPanel} from "./CoachPanel";
import {catalogEntry,type BankIndex} from "./questionBank";
import {useBankDirectory} from "./useBanks";
import {bankSnapshot,bindBankRevision,completeBanks} from "./bankStorage";
import {getServices, subscribeServices, setServices, type AccountProfile} from "./customServices";
import {imeKey} from "./noteKeys";
import { appendDigest } from "./digest";
import { collectExcerpts, localOnly } from "./excerpts.ts";
import { encodeNote } from "./noteFormat";
import { useOpenNoteFiles } from "./NoteFiles";
import { useBasket, BasketButton, BasketPanel } from "./Basket";
import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  getCurrentWindow,
  getAllWindows,
  PhysicalPosition,
  PhysicalSize,
  availableMonitors,
  primaryMonitor,
} from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { petTimerKey, petLayout, petPixels, positionKey, validPetSize, resizePet, maxPetSize, type Corner } from "./petControls";
import {
  AlarmClock,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  Clock3,
  MessageCircle,
  NotebookPen,
  Pause,
  Play,
  Plus,
  Settings,
  Square,
  Trash2,
  X,
  PenLine,
  Sparkles,
} from "lucide-react";
import { StudyReader, confirmDiscardNote } from "./StudyReader";
import { KnowledgeNotes } from "./KnowledgeNotes";
import { makeExcerpt } from "./bookExcerpt";
import {emptyRecords,hasAnswer,practiceMap,readyToReview,allQuestions,replaceRecord} from "./bookPractice";
import {sources as bookSources,sourceKey} from "./bookRef";
import { TagExplorer } from "./TagExplorer";
import type { TagHit } from "./tagIndex";
import {RecallDialog} from "./RecallDialog";
import {anchorLogs,changeLook,currentLesson,growthOf,lookOf,outfitOf,reconcile,replaceGrowth,studyingBook,type BookGrowth} from "./growth";
import {GrowthCenter,PartnerChoice,type GrowthEntry} from "./GrowthCenter";
import type {Outfit} from "./petOutfit";
import {RecallExamples} from "./CardExamplesView";
import {mergeMarks,type ScanMark} from "./cardScan";
import {emptyCards,isDue,type Card} from "./recall";
import {applyBatch,emptyShelf,updateShelf,type NoteChange} from "./noteOrganize";
import { useGitHubNotes, LibraryPanel } from "./GitHubNotes";
import { Examples } from "./SmartExamples";
import { collectPages } from "./studyPages";
import { compactNotes, snapshotQueue } from "./snapshotQueue";
import { Notebook } from "./Notebook";
import { PlanImport } from "./PlanImport";
import {
  StudySettings,
  CheckIn,
  TodayGoal,
  JournalDialog,
  studySummary,
} from "./StudyTools";
import {
  noteFromAnswer,
  noteOrigin,
  sharedNotes,
  shouldCheckIn,
  type StudyPrefs,
} from "./learning";
import type { Range } from "./review";
import {
  blank,
  call,
  date,
  shift,
  clock,
  parts,
  elapsed,
  childIds,
  split,
  sum,
  brief,
  reviewDuration,
  uid,
  native,
} from "./model";
import type { Data, Item, Entry } from "./model";
import { loadChats, byTime, headline, type Message } from "./conversations";
import { CoachSettings } from "./CoachSettings";
import { usePrivateTraits, TraitsSettings, traitWrites } from "./PrivateTraits";
import { useChats } from "./useChats";
import { ChatSpace } from "./ChatSpace";
import { NoteRoutes } from "./NoteServicePicker";
import { HistoryImportDialog } from "./HistoryImportDialog";
import { ServiceCenter } from "./ServiceCenter";
import { IntakeButton, manageInbox } from "./IntakeButton";
import { compileNote, DuplicateIntake, type Intake } from "./noteIntake";
import { AnswerModes } from "./AnswerModes";
import { lastWebsite, rememberWebsite, websites } from "./officialLayout";
import { Hills } from "./Art";
import {
  CompanionPicker,
  CompanionSettings,
  Portrait,
  companions,
  companionFor,
  timerPose,
  adjacent,
} from "./Companions";
import { Services } from "./Services";
import {
  defaultService,
  assignedPet,
  freshRouting,
  initChatPreferences,
  petChoice,
  type PetModel,
  type ServiceConfig,
} from "./serviceConfig";
import { loadPetMemory, petWrites } from "./petStore";
import { MemoryControl } from "./PetMemoryPanel";
import { petProvider } from "./liveProvider";
import { LearningSettings } from "./SpeechSettings";
import { SettingsNavigation } from "./SettingsNavigation";
import { StorageSettings } from "./SettingsPanels";
import { encodeBackup,previewBackup } from "./libraryBackup";
import "./style.css";
import { PanelLeft, Bell, CircleUserRound } from "lucide-react";
import { Week } from "./Week";
import { PlanBoard } from "./PlanBoard";
import { upgrade } from "./weekly";
import { axisDay } from "./weekAxis";
import { VersionInfo } from "./VersionInfo";
import { agendaForDay, logsForDay, scheduledMs, slotTime } from "./schedule";
import { deadline, displayTime, startTimer, finishTimer } from "./model";
import { Appearance, theme, TimerControls } from "./Controls";
import { resolveTheme } from "./brand";
import { BrandIcon } from "./BrandIcon";
import "./workspace.css";
import "./companions.css";
import "./appearance.css";
import "./speech.css";
import { ReviewStats } from "./ReviewStats";
import { flushActivity } from "./useActivityTime";
import { PracticeReview } from "./PracticeReview";
import {addReview,clockAt,reviewLinks,type PlanRequest} from "./practicePlan";
import {
  LiveCompanion,
  LivePetButton,
  usePetSpeech,
  PetSpeech,
} from "./LiveCompanion";
import { ask, inform, PromptHost } from "./PromptHost";

const isPet = location.hash === "#pet";
const root = createRoot(document.getElementById("root")!);
const notesPage = 5;
const booksPage = 6;
const TextbookShelf = React.lazy(() => import("./TextbookShelf"));
const pages = [
  "今日专注",
  "知识问答",
  "总结回顾",
  "设置",
  "时间安排",
  "知识笔记",
  "学习资料",
];
const icons = [
  AlarmClock,
  MessageCircle,
  ChartNoAxesCombined,
  Settings,
  CalendarDays,
  NotebookPen,
  BookOpen,
];
const fullDay = (d: string) =>
  new Date(d + "T12:00:00").toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
let revision = 0;
bindBankRevision(()=>revision);
let committedNotes:Entry[]|undefined;
let committedBanks:Data["questionBanks"];
let discarding = false;
let updateStatus = (v: string) => {};
const saves = snapshotQueue<Data>(
  async (body) => {
    const entries=native&&compactNotes(body.notes,committedNotes);
    const snapshot=native&&body.questionBanks
      ? {...body,questionBanks:bankSnapshot(body.questionBanks,committedBanks,revision)} : body;
    revision = entries
      ? await call<number>("save_compact",{revision,body:{...snapshot,notes:entries}})
      : await call<number>("save", { revision, body:snapshot,notesChanged:body.notes!==committedNotes });
    committedNotes=body.notes;
    committedBanks=body.questionBanks;
  },
  () => updateStatus("已保存在本机"),
  (error) => {
    updateStatus(String(error));
    inform("未能保存修改", "如果正在编辑知识笔记，可按 Ctrl+S 重试，或先点「导出草稿」保存副本。其他资料请在设置里导出备份。\n" + String(error));
  },
);
function persist(data: Data) {
  if (saves.blocked) return;
  updateStatus("保存中");
  saves.push(data);
}
const recallPending = () => !!document.querySelector(':is(.mr-dialog,.growth-dialog)[open][data-pending="true"]');
window.onbeforeunload = (e) => {
  flushActivity();
  if (
    (!native && recallPending() && !discarding) ||
    saves.pending ||
    traitWrites.pending ||
    petWrites.pending ||
    ((saves.blocked || traitWrites.blocked || petWrites.blocked) && !discarding)
  ) {
    e.preventDefault();
    e.returnValue = "";
  }
};
function WindowCard({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="shade"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <section className="dialog">
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
async function readyForMigration() {
  while (saves.pending || traitWrites.pending || petWrites.pending)
    await Promise.all([saves.pending, traitWrites.pending, petWrites.pending]);
  if (saves.blocked) throw Error("仍有记录未保存，请确认保存状态再更改位置。");
  return revision;
}
async function download(data: Data) {
  let backup: string;
  try { backup = encodeBackup(await completeBanks(data)); }
  catch (e) { inform("未能导出学习备份", String(e)); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([backup], { type: "application/json" }),
  );
  a.download = "知时-" + date() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const channel = new BroadcastChannel("zhishi-local");
function App({ initial }: { initial: Data }) {
  const profiles=React.useSyncExternalStore(subscribeServices,getServices);
  useEffect(()=>{
    if(!native)return;
    let cancelled=false;
    const initialList=getServices();
    void call<AccountProfile[]>("custom_service",{action:"list"}).then(items=>{
      if(!cancelled&&getServices()===initialList)setServices(items);
    }).catch(()=>{ /* Missing profiles never fall back to another destination. */ });
    return ()=>{cancelled=true;};
  },[]);
  useEffect(() => { void loadPetMemory(); }, []);
  const [d, set] = useState(()=>{
    const growth=reconcile(initial,date());
    const loaded=growth.length===(initial.growth?.length??0)&&growth.every((g,i)=>initial.growth?.[i]===g)
      ?initial:{...initial,growth};
    if(!initial.schedule?.some(s=>s.weekly===undefined))return loaded;
    const now=new Date();
    const day=axisDay(date(now),now.getHours()*60+now.getMinutes());
    const first=shift(day,-((new Date(day+"T12:00").getDay()+6)%7));
    return {...loaded,schedule:upgrade(initial.schedule,first)};
  }),
    ref = useRef(d);
  useEffect(()=>{if(d!==initial)persist(ref.current)},[]);
  function patch(update: Partial<Data>) {
    const next = { ...ref.current, ...update };
    if(update.items||update.logs||update.reviewCards||update.growth||update.notes&&next.growth?.some(g=>g.lessons.some(l=>l.passage))){
      if(update.items && !update.logs && update.items.length<ref.current.items.length)
        next.logs=anchorLogs(ref.current.items,ref.current.logs);
      next.growth=reconcile(next,date());
    }
    if(update.notes&&next.librarySync?.allContent&&!("librarySync" in update)){
      const before=ref.current.notes.filter(n=>n.kind==="知识笔记");
      const after=update.notes.filter(n=>n.kind==="知识笔记");
      if(before.length!==after.length||before.some((n,i)=>n!==after[i]))
        next.librarySync={...next.librarySync,notesPending:true};
    }
    ref.current = next;
    set(next);
    persist(next);
  }
  const [clipVisit, setClipVisit] = useState("");
  async function saveIntake(items: Intake[], targetId: string, quiet = false) {
    if (saves.blocked) saves.retry(ref.current);
    await readyForMigration();
    const before = ref.current.notes;
    const additions: Entry[] = [];
    let bytes = 0;
    for (const input of items) {
      let entry: Entry;
      try {
        entry = compileNote(input, [...additions,...before], ref.current.filingRules, uid(), date(), targetId);
      } catch (e) {
        if (items.length > 1 && e instanceof DuplicateIntake) continue;
        throw e;
      }
      bytes += new TextEncoder().encode(encodeNote(entry)).length;
      if (bytes > 32 * 1024 * 1024) throw Error("单次保存请控制在 32 MB 内。");
      additions.push(entry);
    }
    if (!additions.length) throw Error("所选记录均已保存，无需重复导入。");
    const notes = [...additions, ...before.filter(n => !targetId || n.id !== targetId)];
    patch({notes});
    try {
      await readyForMigration();
    } catch {
      if (ref.current.notes === notes) patch({notes: before});
      throw Error("写入失败，请检查本机存储状态后重试。");
    }
    const skipped = items.length - additions.length;
    if (!quiet) notify("已保存 " + additions.length + " 篇笔记" + (skipped ? "，跳过 " + skipped + " 篇重复笔记" : ""));
    return {id:additions[0].id,count:additions.length,entry:additions[0]};
  }
  async function undoIntake(entry: Entry) {
    await readyForMigration();
    const before = ref.current.notes;
    if (!localOnly(entry) || before.find(n=>n.id===entry.id) !== entry)
      throw Error("这篇笔记已修改或移除。请到知识笔记中查看。");
    const notes = before.filter(n=>n!==entry);
    patch({notes});
    try { await readyForMigration(); }
    catch {
      if (ref.current.notes === notes) patch({notes:before});
      throw Error("撤销失败，请检查本机存储状态。");
    }
  }
  const basket = useBasket(async (items, title, targetId, digest) => {
    if (saves.blocked) saves.retry(ref.current);
    await readyForMigration();
    const before = ref.current.notes;
    const target = targetId ? before.find(n => n.kind === "知识笔记" && n.id === targetId) : undefined;
    if (targetId && !target) throw Error("目标笔记已移除，请重新选择。");
    const n = collectExcerpts(items, target, uid(), date(), title);
    if (digest) {
      const prior = target?.document?.pages.filter(p => p.excerpt).length ?? 0;
      const changed = appendDigest(n.text, n.document.layout, prior, digest);
      n.text = changed.text;
      n.document.layout = changed.layout;
    }
    // Validate size, images, metadata and round-trip before touching the library.
    encodeNote(n);
    storeEntry(n);
    try {
      await readyForMigration();
    } catch {
      if (ref.current.notes.find(x => x.id === n.id) === n)
        patch({notes: ref.current.notes.flatMap(x => x === n ? target || [] : x)});
      throw Error("未写入本地库，摘录仍在篮中。请检查保存状态后重试。");
    }
    return { id: n.id, title: n.document.title };
  });
  const unfiled = useRef(false);
  unfiled.current = !!(basket.items.length || basket.idea.trim() || basket.busy);
  const [examples, showExamples] = useState(false);
  const [reviewJump,jumpReview]=useState<import("./schedule").Slot>();
  const [status, report] = useState("已保存在本机"),
    [page, setPage] = useState(0),
    [now, tick] = useState(Date.now()),
    [day, view] = useState(date()),
    [drawer, expand] = useState(false),
    [notice, notify] = useState(""),
    [alertId, remind] = useState(""),
    lastSlot = useRef(""),
    [importText, prepareImport] = useState<{
      inboxId?: string;
      text: string;
      newBook?: boolean;
    }>(),
    [origin, locate] = useState<NonNullable<Entry["source"]> & {term?:string}>(),
    [modal, show] = useState(""),
    [editing, edit] = useState<Item>(),
    [parent, under] = useState(""),
    [note, noteEdit] = useState<Entry>(),
    [noteQuery, setNoteQuery] = useState(""),
    noteLeave = useRef<null|(()=>Promise<boolean>)>(null),
    unsavedNote = useRef(false),
    [pet, setPet] = useState(false),
    [choosing, choosePet] = useState<boolean|"default">(false),
    [planLook,setPlanLook] = useState(""),
    [growthEntry,openGrowth] = useState<GrowthEntry>(),
    [historyFiles,importHistory] = useState<File[]>(),
    [settingsPage, selectSettings] = useState(0),
    [settingsCompact, compactSettings] = useState(false),
    [webMode, setWebMode] = useState(false),
    [website, setWebsite] = useState(lastWebsite),
    [webWide, setWebWide] = useState(false),
    [chatHidden, hideLibrary] = useState(false),
    [notesHidden, hideDirectory] = useState(false),
    [booksMounted, mountBooks] = useState(false),
    [bookHidden, hideBookPanel] = useState(false),
    [recall,openRecall]=useState<{noteId:string;create:boolean;sample?:boolean;review?:Card}>(),
    [key, secret] = useState(""),
    [liveActive, setLiveActive] = useState(false);
  const needsDirectory=booksMounted||page===2||!!d.bookPractice?.some(r=>r.noteId.startsWith("bank:"));
  const directory=useBankDirectory(needsDirectory,ref,set);
  const indexing=needsDirectory&&d.questionBanks?.filter(b=>"indexed" in b&&b.pending).length;
  const preview = useRef<Window | null>(null);
  const changingPet = useRef(false);
  const petSession = useRef(0);
  useEffect(() => {
    if (!native) return;
    const unlisten = listen("pet-closed", async () => {
      // A previous window can finish closing after the new one has opened.
      const session = petSession.current;
      const open = await getAllWindows()
        .then((windows) => windows.some((w) => w.label === "pet"))
        .catch(() => false);
      if (!open && petSession.current === session) setPet(false);
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);
  const traits = usePrivateTraits(d.chat, d.logs);
  const chats = useChats(d, ref, patch, key, traits);
  const github = useGitHubNotes(d, ref, patch, readyForMigration, () =>
    unsavedNote.current || !!modal || !!recall || !!growthEntry || !!chats.pending.size || !!document.querySelector(".zs-prompt[open],.recovery-dialog[open],.organize-dialog[open]"), traits,
  );
  const busy = chats.waiting;
  const fail = (error: string) => chats.edit({ error });
  const sideOpen =
    page === 3
      ? !settingsCompact
      : page === 1
        ? !chatHidden
        : page === notesPage
          ? !notesHidden
          : page === booksPage
            ? !bookHidden
          : drawer;
  React.useLayoutEffect(() => {
    document.querySelector("main")?.scrollTo(0, 0);
  }, [page, page === 3 ? settingsPage : null]);
  function go(next: number, after?: () => void, website = false) {
    const enter = () => {
      if(next!==4)jumpReview(undefined);
      if (next !== notesPage) setClipVisit("");
      if (next === booksPage) mountBooks(true);
      setWebWide(false);
      setWebMode(next === 1 && website);
      setPage(next);
      after?.();
    };
    if (page === notesPage && next !== page && unsavedNote.current) {
      if (!document.querySelector(".zs-prompt[open]")) {
        void (noteLeave.current?.() ?? confirmDiscardNote()).then((ok) => {
          if (ok) enter();
        });
      }
    } else enter();
  }
  const partnerBook=studyingBook(d);
  const look = companionFor(lookOf(d,partnerBook));
  const regalia=outfitOf(growthOf(d,partnerBook));
  const a = d.active,
    resting = a?.phase === "rest",
    find = (id: string) => d.items.find((i) => i.id === id)!,
    book = find(d.book);
  const today = date(new Date(now)),
    timerText = displayTime(d, now);
  const [openedNote, setOpenedNote] = useState<{entry:Entry;page?:number;term?:string;matchedPages?:number[];anchor?:string}>();
  const [bookJump,setBookJump]=useState<import("./bookRef").BookRef>();
  const [exerciseQueue,setExerciseQueue]=useState<string[]>();
  const todayReviews=React.useMemo(()=>reviewLinks(d,partnerBook,today),
    [d.notes,d.questionBanks,d.items,d.schedule,d.bookPractice,partnerBook,today]);
  async function arrangeReview(input:PlanRequest){
    while(saves.pending)await saves.pending;
    const prior=ref.current;
    if(saves.blocked||studyingBook(prior)!==input.bookId)throw Error("当前计划或保存状态已变化，请重新打开复盘。");
    const next=addReview(prior,input,date());
    patch(next);
    while(saves.pending)await saves.pending;
    if(saves.blocked){
      if(ref.current.schedule===next.schedule&&ref.current.bookPractice===next.bookPractice)
        patch({schedule:prior.schedule,bookPractice:prior.bookPractice});
      throw Error("未能保存复习安排，请检查本机存储状态。");
    }
  }
  const {exerciseDue,resumeQuestion}=React.useMemo(()=>{
    if(!d.bookPractice?.length)return {exerciseDue:[],resumeQuestion:undefined};
    const rows=practiceMap(d.bookPractice,partnerBook);
    const questions=new Map(allQuestions(d.notes,d.questionBanks).map(r=>[r.note.id,r.note]));
    const exerciseDue=[...questions.keys()].filter(id=>readyToReview(rows.get(id),today))
      .sort((a,b)=>rows.get(a)!.due!.localeCompare(rows.get(b)!.due!));
    const recent=[...rows.values()].find(row=>row.draft&&hasAnswer(row.draft)&&questions.has(row.noteId));
    const resumeQuestion=recent&&{id:recent.noteId,checked:recent.draft?.checked,
      title:recent.setup?.topic||recent.setup?.number||questions.get(recent.noteId)?.document?.title||"上次的题目"};
    return {exerciseDue,resumeQuestion};
  },[d.notes,d.questionBanks,d.bookPractice,partnerBook,today]);
  const [tagsOpen, setTagsOpen] = useState<{tag?:string}>();
  const openTags=React.useCallback((tag?:string)=>setTagsOpen({tag}),[]);
  async function visitTag(item:TagHit,notePage?:number,term?:string,matchedPages?:number[]){
    if(item.kind==="chat"){
      go(1,()=>{
        chats.open(item.threadId);
        locate({threadId:item.threadId,messageIndex:item.messageIndex,term});
        basket.show(false);
        setTagsOpen(undefined);
      });
      return;
    }
    if(unsavedNote.current && !(await (noteLeave.current?.() ?? confirmDiscardNote())))return;
    const entry=ref.current.notes.find(n=>n.id===item.noteId&&n.kind==="知识笔记");
    if(!entry)return inform("笔记已移除","请重新选择材料。");
    go(notesPage,()=>{
      setClipVisit("");
      setOpenedNote({entry,term,matchedPages,page:notePage!==undefined&&entry.document?.pages[notePage]?notePage:undefined});
      setTagsOpen(undefined);
    });
  }
  useOpenNoteFiles(today, async (n) => {
    if (unsavedNote.current && !(await (noteLeave.current?.() ?? confirmDiscardNote()))) return false;
    go(notesPage, () => {
      setClipVisit("");
      setOpenedNote({entry:n});
    });
    return true;
  });
  const reviewCards=d.reviewCards??emptyCards;
  const due=React.useMemo(()=>reviewCards.filter(c=>isDue(c,today)).length,[reviewCards,today]);
  const todays = agendaForDay(d.schedule ?? [], today);
  const ongoing = todays.find(
    ({ source: s }) =>
      slotTime(s.day, s.start) <= now && now < slotTime(s.day, s.end),
  )?.source;
  // 始终用原始开始时间标识提醒，不能把次日的延续片段当作新安排。
  const alertKey =
    ongoing && ongoing.id + ":" + ongoing.day + ":" + ongoing.start;
  const upcoming = alertKey === alertId ? ongoing : null;
  useEffect(() => {
    if (
      !ongoing ||
      !alertKey ||
      a ||
      ongoing.day !== today ||
      alertKey === lastSlot.current
    )
      return;
    lastSlot.current = alertKey;
    if (!scheduledMs(ongoing, d.items, d.logs)) remind(alertKey);
  }, [ongoing, alertKey, today, a, d.items, d.logs]);
  useEffect(() => {
    if (!a || ref.current.active !== a || now < deadline(a)) return;
    const result = finishTimer(ref.current, now, true);
    patch(result);
    notify(
      result.active
        ? "专注已保存，开始休息。"
        : a.mode === "pomodoro"
          ? "休息结束，可以开始下一轮。"
          : "倒计时结束，专注已保存。",
    );
  }, [now, a]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(""), 15000);
    return () => clearTimeout(timer);
  }, [notice]);
  const live = a ? split(a, now) : [],
    all = live.length ? [...d.logs, ...live] : d.logs;
  const forDay = (day: string) => logsForDay(all, day);
  const total = (id: string) => {
    const ids = new Set(childIds(d.items, id));
    return sum(all.filter((l) => ids.has(l.task)));
  };
  const recent = logsForDay(d.logs, today).sort((a, b) => b.start - a.start);
  const trail = (id: string): string =>
    find(id)?.parent
      ? trail(find(id).parent) + " / " + find(id).name
      : find(id)?.name || "历史任务";
  const days = Array.from({ length: 7 }, (_, i) =>
      shift(chats.draft.shareUntil || day, i - 6),
    ),
    dailyLogs = days.map(forDay),
    values = dailyLogs.map(sum);
  const [mode, pick] = useState(0);
  useEffect(() => {
    if (page !== 1) locate(undefined);
  }, [page]);
  function updateStudy(change: StudyPrefs) {
    patch({ study: { ...ref.current.study, ...change } });
  }
  function openSource(n: Entry) {
    const source = noteOrigin(ref.current.chat, n);
    if (!source) return inform("原回答已移除", "这篇笔记仍可查看和编辑。");
    go(1, () => {
      chats.open(source.threadId);
      locate(source);
      expand(false);
    });
  }
  function writeToday() {
    if (page === notesPage) {
      go(2, () => {
        view(today);
        journal();
      });
      return;
    }
    view(today);
    journal();
  }
  async function writeNote(n: Entry, retry: boolean) {
    const notes = ref.current.notes.slice();
    const pos = notes.findIndex(item => item.id === n.id);
    if (pos < 0) notes.unshift(n);
    else notes[pos] = n;
    patch({notes});
    if (retry && saves.blocked) saves.retry(ref.current);
    while (saves.pending) await saves.pending;
    return !saves.blocked;
  }
  function storeEntry(n: Entry) {
    patch({ notes: [n, ...ref.current.notes.filter((y) => y.id !== n.id)] });
  }
  async function saveGrowth(bookId:string,apply:(g:BookGrowth)=>BookGrowth) {
    while(saves.pending)await saves.pending;
    const current=ref.current;
    if(!current.items.some(i=>i.id===bookId&&!i.parent))return false;
    const before=growthOf(current,bookId);
    const after=apply(before);
    if(after===before||after.bookId!==bookId)return false;
    const existing=new Set(before.lessons);
    if(after.lessons.some(l=>!existing.has(l)&&!currentLesson(current,l)))return false;
    patch({growth:replaceGrowth(current,after)});
    if(saves.blocked)saves.retry(ref.current);
    while(saves.pending)await saves.pending;
    if(!saves.blocked)return true;
    if(growthOf(ref.current,bookId)===after)patch({growth:replaceGrowth(ref.current,before)});
    return false;
  }
  async function writeCards(before:Card[],after:Card[],marks?:ScanMark[]){
    while(saves.pending)await saves.pending;
    if((ref.current.reviewCards??emptyCards)!==before)return false;
    const prior=ref.current.reviewScans;
    const priorGrowth=ref.current.growth;
    const reviewScans=marks?mergeMarks(ref.current.notes,prior??[],marks):prior;
    patch({reviewCards:after,reviewScans});
    if(saves.blocked)saves.retry(ref.current);
    while(saves.pending)await saves.pending;
    if(!saves.blocked)return true;
    if(ref.current.reviewCards===after&&ref.current.reviewScans===reviewScans)patch({reviewCards:before,reviewScans:prior,growth:priorGrowth});
    return false;
  }
  async function restoreNote(n:Entry,expected?:Entry){
    await readyForMigration();
    const before=ref.current.notes;
    if(before.find(x=>x.id===n.id)!==expected)return false;
    const notes=expected?before.map(x=>x===expected?n:x):[n,...before];
    return saveNoteChanges(before,notes);
  }
  async function organizeNotes(changes:NoteChange[]){
    await readyForMigration();
    const before=ref.current.notes;
    const notes=applyBatch(before,changes);
    return notes?saveNoteChanges(before,notes):false;
  }
  async function saveNoteChanges(before:Entry[],notes:Entry[]){
    patch({notes});
    while(saves.pending)await saves.pending;
    if(!saves.blocked)return true;
    if(ref.current.notes===notes)patch({notes:before});
    return false;
  }
  function saveEntry(n: Entry, stayOpen = false) {
    storeEntry(n);
    if (stayOpen) return;
    view(n.day);
    pick(n.kind === "知识笔记" ? 2 : 0);
    show("");
    if (page === 1 && n.kind === "知识笔记") {
      go(notesPage);
      return;
    }
    go(2);
    requestAnimationFrame(() =>
      document
        .getElementById("dailyDetails")
        ?.scrollIntoView({ block: "start" }),
    );
  }
  async function removeEntry(n: Entry, dirty = false) {
    const isNote = n.kind === "知识笔记";
    if (
      await ask({
        title: isNote ? "移到笔记回收站？" : "删除这篇记录？",
        subject: isNote
          ? n.document?.title || n.question || n.text.slice(0, 60)
          : n.kind,
        detail: n.day,
        message: isNote
          ? (dirty ? "未保存的修改也将丢失。" : "") +
            "已保存的问答、题图和演示一起移入本机回收站。还原前，指向它的引用暂时失效。原对话、计时、独立记忆卡和本机练习记录保留。" +
            (d.librarySync ? "下次 GitHub 同步会把删除传到其他设备，历史版本保留在仓库中。" : "")
          : "删除后无法恢复这篇记录，专注计时和原对话会保留。",
        action: isNote?"移到回收站":"删除记录",
        danger: true,
      })
    ) {
      const live = ref.current;
      const target=live.notes.find(y=>y.id===n.id);
      if(!target)return false;
      if(isNote&&saves.blocked){
        saves.retry(live);
        while(saves.pending)await saves.pending;
        if(saves.blocked||ref.current.notes!==live.notes)return false;
      }
      const notes=live.notes.filter(y=>y.id!==n.id);
      patch({notes});
      if(isNote){
        while(saves.pending)await saves.pending;
        if(saves.blocked){
          if(!ref.current.notes.some(y=>y.id===n.id))
            patch({notes:ref.current.notes===notes?live.notes:[target,...ref.current.notes]});
          return false;
        }
      }
      show("");
      return true;
    }
    return false;
  }
  updateStatus = report;
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 500);
    const keydown = (e: KeyboardEvent) => {
      if (!imeKey(e) && e.key === "Escape" && !document.querySelector("dialog[open]")) {
        show("");
        expand(false);
      }
    };
    window.addEventListener("keydown", keydown);
    let closing = false;
    if (native)
      getCurrentWindow().onCloseRequested(async (e) => {
        flushActivity();
        if (
          closing ||
          saves.blocked ||
          saves.pending ||
          traitWrites.pending ||
          traitWrites.blocked ||
          petWrites.pending ||
          petWrites.blocked ||
          unfiled.current ||
          unsavedNote.current ||
          recallPending()
        ) {
          e.preventDefault();
          if (
            closing ||
            ((unsavedNote.current || recallPending()) && document.querySelector(".zs-prompt[open]"))
          )
            return;
          closing = true;
          try {
            while (saves.pending || traitWrites.pending || petWrites.pending)
              await Promise.all([saves.pending, traitWrites.pending, petWrites.pending]);
            if (
              unsavedNote.current && !saves.blocked &&
              !(await (noteLeave.current?.() ?? ask({
                title: "放弃笔记修改并退出知时？",
                message:
                  "本次编辑尚未保存。取消退出即可回到笔记，继续编辑或保存。",
                danger: true,
                action: "放弃并退出",
                icon: Bell,
              })))
            )
              return;
            if (recallPending() && !(await ask({
              title: "退出并放弃未保存的讲题、卡片或整理结果？",
              message: "未保存的内容将丢失。已发出的材料无法撤回，已保存的卡片和自评仍在本机。",
              danger: true, action: "放弃并退出", icon: Bell,
            }))) return;
            if (unfiled.current && !(await ask({
              title: "摘录篮里还有未保存的内容",
              message: "退出将丢弃尚未保存的摘录和理解。取消退出可返回知识问答继续整理。",
              danger: true, action: "放弃并退出", icon: Bell,
            }))) return;
            // A timer or a background reply may have changed the snapshot during confirmation.
            while (saves.pending || traitWrites.pending || petWrites.pending)
              await Promise.all([saves.pending, traitWrites.pending, petWrites.pending]);
            if (
              (!saves.blocked && !traitWrites.blocked && !petWrites.blocked) ||
              (await ask({
                title: "放弃未保存的修改？",
                message: petWrites.blocked
                  ? "桌宠记忆修改或清除未保存。请重新打开核对。其他未保存的修改也可能丢失。"
                  : traitWrites.blocked
                  ? "个人特征修改或清除未保存。普通学习备份不包含特征，请重新打开核对。其他未保存的修改也可能丢失。"
                  : "退出后，未保存的修改将丢失。你可以先取消，再去设置中导出备份。",
                danger: true,
                action: "放弃并退出",
                icon: Bell,
              }))
            ) {
              discarding = saves.blocked || traitWrites.blocked || petWrites.blocked;
              await getCurrentWindow().destroy();
            }
          } finally {
            discarding = false;
            closing = false;
          }
        }
      });
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", keydown);
    };
  }, []);
  useEffect(() => {
    const sync = () =>
      channel.postMessage({
        petId: look.id,
        regalia,
        timerKey: petTimerKey(d, petSession.current),
        canFinish: !!a && (resting || elapsed(a, now) >= 1000),
        size: petPixels(d.petSize),
        session: petSession.current,
        motion: d.petMotion !== false,
        pose: timerPose(a),
        resting,
        name: resting ? "番茄钟 · 休息中" : a?.title || find(d.task).name,
        time: timerText,
        state: a ? (a.since ? "暂停" : "继续") : "开始",
      });
    channel.onmessage = (e) => {
      if (e.data === "ready" && pet) sync();
      if (e.data?.type==="pet-size" && pet && e.data.session===petSession.current &&
        typeof e.data.size==="number" && validPetSize(e.data.size)) {
        if (petPixels(ref.current.petSize)!==e.data.size) patch({petSize:e.data.size});
        return;
      }
      if (
        (e.data === "previous" || e.data === "next") &&
        companions.length > 1
      ) {
        const current=ref.current;
        patch(changeLook(current,adjacent(lookOf(current,studyingBook(current)),e.data==="previous"?-1:1).id));
        return;
      }
      if (e.data === "close") togglePet(false);
      if (
        e.data?.type === "timer" &&
        pet &&
        e.data.key === petTimerKey(ref.current, petSession.current) &&
        ref.current.active === a
      ) {
        if (e.data.action === "toggle") toggle();
        if (
          e.data.action === "finish" &&
          a &&
          (resting || elapsed(a, Date.now()) >= 1000)
        )
          stop();
        return;
      }
      if (e.data === "open" || e.data === "choose") {
        if (e.data === "choose") {
          if (
            companions.length > 1 &&
            !document.querySelector("dialog[open],.shade")
          )
            choosePet(true);
        } else go(1);
        if (native) {
          getCurrentWindow()
            .unminimize()
            .then(() => getCurrentWindow().setFocus())
            .catch(() => window.focus());
        } else window.focus();
        expand(false);
      }
    };
    if (pet) {
      sync();
      if (!native && preview.current?.closed) setPet(false);
    }
    return () => {
      channel.onmessage = null;
    };
  }, [now, pet, d, page]);
  async function togglePet(on: boolean) {
    if (changingPet.current) return;
    changingPet.current = true;
    try {
      if (native) await call("companion", { on });
      else if (on) {
        preview.current = window.open(
          location.pathname + location.search + "#pet",
          "zhishi-pet",
          "popup,width=330,height=402",
        );
        if (!preview.current) throw Error("请允许弹出窗口");
      } else preview.current?.close();
      petSession.current++;
      setPet(on);
    } catch (e) {
      inform("桌面伙伴操作失败", String(e));
    } finally {
      changingPet.current = false;
    }
  }
  function begin(task: string) {
    if (ref.current.active) {
      inform("已有任务正在计时", "请先结束当前计时，再开始其他任务。");
      return;
    }
    const t = Date.now();
    const selected = find(task);
    let root = selected;
    while (root.parent) root = find(root.parent);
    tick(t);
    notify("");
    remind("");
    expand(false);
    if (d.autoPet !== false && !pet) void togglePet(true);
    patch({ book: root.id, task, active: startTimer(d, selected, t) });
    go(0);
  }
  function toggle() {
    const t = Date.now();
    if (!a) return begin(d.task);
    if (t >= deadline(a)) {
      tick(t);
      return;
    }
    tick(t);
    patch({ active: { ...a, parts: parts(a, t), since: a.since ? 0 : t } });
  }
  function stop() {
    const t = Date.now();
    if (!a) return;
    if (!resting && elapsed(a, t) < 1000)
      return inform("计时还不足一秒", "请继续计时，满一秒后再结束。");
    patch(finishTimer(ref.current, t, false));
    notify("");
  }
  function plan(p: string, x?: Item) {
    setPlanLook(x ? growthOf(d,x.id).lookId??"" : companionFor(d.petId).id);
    edit(x);
    under(p);
    show("plan");
  }
  function journal(x?: Entry, query = "") {
    setNoteQuery(query);
    noteEdit(x);
    show("journal");
  }
  async function remove(i: Item) {
    const ids = childIds(d.items, i.id);
    if (a && ids.includes(a.task))
      return inform("暂时无法删除", "请先结束相关任务的计时。");
    const type = i.parent ? "任务" : "计划书";
    if (
      await ask({
        title: "删除这" + (i.parent ? "项任务" : "份计划书") + "？",
        subject: i.name,
        message:
          (i.parent?"":"本书的伙伴、纪念和讲题小结会一并删除，复习卡片保留。")+
          "下属子任务和关联的周历安排也会删除。已完成的计时会保留在历史记录中。",
        action: "删除" + type,
        danger: true,
      })
    ) {
      if (ref.current.active && ids.includes(ref.current.active.task))
        return inform("暂时无法删除", "请先结束相关任务的计时。");
      patch({
        items: d.items.filter((x) => !ids.includes(x.id)),
        schedule: d.schedule?.filter(s=>!ids.includes(s.task)).map(s=>s.parentId&&d.schedule?.some(p=>p.id===s.parentId&&ids.includes(p.task))?{...s,parentId:undefined,origin:undefined}:s),
        weekTemplates:d.weekTemplates?.map(t=>({...t,entries:t.entries.filter(e=>!ids.includes(e.task))})).filter(t=>t.entries.length),
        book: ids.includes(d.book) ? "base" : d.book,
        task: ids.includes(d.task)
          ? ids.includes(d.book)
            ? "base"
            : d.book
          : d.task,
      });
      show("");
    }
  }
  async function screen() {
    const finish = chats.beginImage();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      finish({ error: "请用 Win + Shift + S 截图，然后将图片粘贴到输入框。" });
      return;
    }
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        // Prefer the whole screen in the system picker. A window remains selectable.
        video: { displaySurface: "monitor" },
        audio: false,
      });
      const v = document.createElement("video");
      v.muted = true;
      v.srcObject = stream;
      await v.play();
      const c = document.createElement("canvas"),
        k = Math.min(1, 1440 / v.videoWidth);
      c.width = Math.round(k * v.videoWidth);
      c.height = Math.round(k * v.videoHeight);
      c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
      const url = c.toDataURL("image/png");
      if (url.length > 7800000) throw Error("图片太大");
      finish({ image: url });
    } catch {
      finish({
        error: "没有取得截图。也可以用 Win + Shift + S 截图后粘贴到输入框。",
      });
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
    }
  }
  function screenshot(f?: File) {
    if (!f) return;
    if (f.type !== "image/png" || f.size > 5800000)
      return inform("无法添加图片", "请选择小于 5.8 MB 的 PNG 截图。");
    const finish = chats.beginImage();
    const failed = () => finish({ error: "无法读取图片，请重新选择。" });
    const r = new FileReader();
    r.onload = () => finish({ image: String(r.result) });
    r.onerror = r.onabort = failed;
    try {
      r.readAsDataURL(f);
    } catch {
      failed();
    }
  }
  const selectDay = React.useCallback(
    (next: string, scroll = false) => {
      if (!next || next > today || next.length !== 10) return;
      view(next);
      pick(0);
      if (scroll)
        requestAnimationFrame(() =>
          document
            .getElementById("dailyDetails")
            ?.scrollIntoView({ block: "start" }),
        );
    },
    [today],
  );
  function review() {
    chats.seed(
      "请复盘截至 " +
        day +
        " 的最近七天，对照周历安排与时段内实际计时，结合计划和总结，找出一个进展和一个阻碍，再给出明天最小的行动。不要将未记录当作没努力。",
      day,
    );
    go(1);
  }
  function suggest() {
    chats.seed(
      "在「" +
        book.name +
        "」内为我制定一个可执行的分层学习计划。只输出 Markdown 任务列表，每行以 - 开头，子任务每层缩进两个空格。每行格式为 - 任务名 | 45分钟 | YYYY-MM-DD。时长和截止日期未知时用 - 占位，不要编造日期，不加表格、代码块或说明。我的目标是：",
    );
    go(1);
  }
  function addTasks(items: Item[], bookId: string, created?: Item, lookId?:string) {
    const current = ref.current;
    if (!items.length) return;
    // 同一次预览使用固定任务 ID，连续确认不可追加第二次。
    const incoming = new Set(items.map((item) => item.id));
    if (current.items.some((item) => incoming.has(item.id))) return;
    const target =
      created ?? current.items.find((i) => i.id === bookId && !i.parent);
    if (
      !target ||
      (created
        ? current.items.some(
            (i) => i.id === bookId || (!i.parent && i.name === created.name),
          )
        : !current.items.some((i) => i.id === items[0].parent))
    ) {
      inform("计划书已变更", "请重新选择导入位置。");
      return;
    }
    patch({
      items: [...current.items, ...(created ? [created] : []), ...items],
      ...(created&&{growth:replaceGrowth(current,{...growthOf(current,bookId),lookId})}),
      ...(!current.active ? { book: bookId, task: items[0].id } : {}),
    });
    const inboxId = importText?.inboxId;
    if (inboxId) void readyForMigration().then(()=>manageInbox(undefined,inboxId))
      .catch(()=>notify("未能移除计划草稿，请核对本地保存状态。"));
    prepareImport(undefined);
    expand(false);
    go(0);
    notify("已将 " + items.length + " 项任务添加到「" + target.name + "」");
  }
  function rangeReview(range: Range) {
    chats.seed(studySummary(d, all, range, now, true));
    expand(false);
    go(1);
  }
  const reference = chats.draft.shareUntil
    ? JSON.stringify({
        计划: d.items,
        周历: days.flatMap((date, i) =>
          agendaForDay(d.schedule ?? [], date).map(({ slice: s, source }) => ({
            任务: trail(s.task),
            日期: s.day,
            开始: clock(slotTime(s.day, s.start)),
            ...(source.day !== date && { 延续自昨日: true }),
            安排分钟: s.end - s.start,
            实际秒: Math.round(scheduledMs(s, d.items, dailyLogs[i]) / 1000),
          })),
        ),
        统计: days.map((date, i) => ({
          date,
          秒: Math.round(values[i] / 1000),
          内容: dailyLogs[i].map((x) => x.title),
        })),
        总结: sharedNotes(d.notes, days),
      })
    : "";
  const [petModels, setPetModels] = useState<PetModel[]>([]);
  useEffect(() => {
    if (native)
      void call<PetModel[]>("pet_models")
        .then((list) => {
          if (Array.isArray(list))
            setPetModels(list.filter((m) => typeof m?.id === "string" && Array.isArray(m.efforts)));
        })
        .catch(() => {});
  }, []);
  const petConfig = React.useMemo(() => ({
    ...(d.petService ?? defaultService()),
    petCodex: petChoice(petModels, d.petService?.petCodex),
  }), [d.petService, petModels]);
  const liveService = React.useMemo(() => {
    const selected=assignedPet(d,petConfig);
    return petProvider(selected,key,()=>ref.current);
  }, [petConfig,profiles,key,d.aiRoutes,d.endpoint,d.model]);
  function configurePet() {
    go(3, () => selectSettings(1));
    expand(false);
    requestAnimationFrame(() => {
      document
        .getElementById("pet-service")
        ?.scrollIntoView({ block: "center" });
    });
  }
  const services = {
    d,
    busy: false,
    patch: chats.configureDefaults,
    token: key,
    setToken: secret,
    clearError: () => fail(""),
  };
  const center = {
    chat:services,current:chats.service,petModels,
    pet:{
      d:petConfig,busy:liveActive,
      patch:(fields:Partial<ServiceConfig>)=>patch({petService:{...(ref.current.petService??defaultService()),...fields}}),
    },
  };
  const activeTheme = resolveTheme(d.theme);
  return (
    <NoteRoutes.Provider value={{current:chats.service,settings:{provider:d.provider,model:d.model,endpoint:d.endpoint,aiRoutes:d.aiRoutes},withKey:!!key.trim()}}>
    <div
      className={"shell" + (webMode ? " qa-web" : "") + (webWide ? " qa-wide" : "")}
      data-scheme={
        activeTheme === "day" || activeTheme === "night" ? activeTheme : undefined
      }
      style={theme(activeTheme)}
    >
      <PromptHost />
      {!!indexing&&<aside className="bank-index-progress" role="status">{directory.error?
        <>题库索引未完成 · {directory.error}<button onClick={directory.retry}>重试</button></>:
        <>正在整理旧题库目录 · 剩余 {indexing} 份</>}</aside>}
      <BackgroundCoach data={ref} channel={channel}/>
      <TagExplorer open={tagsOpen} close={()=>setTagsOpen(undefined)} chat={d.chat} notes={d.notes}
        pins={d.noteShelf?.pinnedTags??[]} visit={visitTag}
        pin={id=>{
          const shelf=ref.current.noteShelf??emptyShelf;
          const old=shelf.pinnedTags??[];
          patch({noteShelf:{...shelf,pinnedTags:old.includes(id)?old.filter(k=>k!==id):[id,...old]}});
        }}/>
      {examples && (
        <Examples
          close={() => showExamples(false)}
          save={journal}
          today={today}
        />
      )}
      <div className="topbar">
        <button
          className="sideToggle"
          onClick={() =>
            page === 3
              ? compactSettings(!settingsCompact)
              : page === 1
                ? hideLibrary(!chatHidden)
                : page === notesPage
                  ? hideDirectory(!notesHidden)
                  : page === booksPage
                    ? hideBookPanel(!bookHidden)
                  : expand(!drawer)
          }
          aria-label={sideOpen ? "收起侧栏" : "展开侧栏"}
          aria-expanded={sideOpen}
        >
          <PanelLeft />
        </button>
        <div className="brand">
          <BrandIcon theme={activeTheme} />
          知时
        </div>
        <nav aria-label="主导航">
          {[0, 4, 1, notesPage, booksPage, 2, 3].map((i) => {
            const Icon = icons[i];
            return (
              <button
                key={i}
                className={page === i ? "on" : ""}
                aria-current={page === i ? "page" : undefined}
                onClick={() => {
                  go(i, undefined, i === 1 && page === 1 && webMode);
                  expand(false);
                }}
              >
                <Icon />
                {pages[i]}
              </button>
            );
          })}
        </nav>
        <div className="spacer" />
        <button className="profile-open" aria-label="个人中心" title="个人中心 · 徽章、成就与导入数据"
          onClick={()=>openGrowth({bookId:d.book,profile:true})}>
          <CircleUserRound/><span>个人中心</span>
        </button>
        <LibraryPanel controls={github} />
        <LiveCompanion
          saveNote={saveIntake}
          petOpen={pet}
          choices={d.liveChoices}
          remember={choice => patch({ liveChoices: { ...ref.current.liveChoices, ...choice } })}
          service={liveService}
          configure={configurePet}
          onActive={setLiveActive}
          wake={() => {
            if (!pet) void togglePet(true);
          }}
        />
        <div className="todayStamp">
          <span>{fullDay(today)}</span>
          <small className="save" role="status">
            <i />
            {status}
          </small>
        </div>
      </div>
      <div className="workspace">
        {page === 3 && (
          <SettingsNavigation
            active={settingsPage}
            compact={settingsCompact}
            select={selectSettings}
          />
        )}
        {drawer && page !== 3 && page !== 1 && page !== notesPage && page !== booksPage && (
          <aside className="shortcuts">
            <h2>
              <CalendarDays />
              今日安排
            </h2>
            {todays.map(({ source, slice: s }) => (
              <button
                key={s.id}
                onClick={() => {
                  go(4);
                  expand(false);
                }}
              >
                <small>
                  {source.day !== today
                    ? "昨日续至 " + clock(slotTime(today, s.end))
                    : clock(slotTime(today, s.start))}
                </small>
                {find(s.task)?.name}
              </button>
            ))}
            {!todays.length && (
              <button onClick={() => go(4)}>前往周历安排任务</button>
            )}
            <h2>
              <MessageCircle />
              最近对话
            </h2>
            {d.chat.threads
              .filter((t) => !t.archived && t.messages.length)
              .sort(byTime)
              .map((t) => (
                <button
                  key={t.id}
                  title={headline(t)}
                  onClick={() => {
                    chats.open(t.id);
                    go(1);
                    expand(false);
                  }}
                >
                  {headline(t)}
                </button>
              ))}
            <button
              onClick={() => {
                chats.start();
                go(1);
                expand(false);
              }}
            >
              <Plus /> 新对话
            </button>
          </aside>
        )}
        <main
          className={
            page === 1
              ? "chat-main" + (basket.open ? " ex-open" : "")
              : page === notesPage
                ? "kn-main"
                : page === booksPage
                  ? "tb-main"
                : undefined
          }
        >
          <React.Fragment key={page}>
          {notice && (
            <div className="notice" role="status">
              <Bell />
              {notice}
              <button aria-label="关闭提示" onClick={() => notify("")}>
                <X />
              </button>
            </div>
          )}
          {upcoming && !a && (
            <div className="notice" role="status">
              <Bell />
              已到安排时间 · {find(upcoming.task)?.name}
              <button onClick={() => begin(upcoming.task)}>开始计时</button>
              <button onClick={() => remind("")}>忽略</button>
            </div>
          )}
          {!notice && !upcoming && !modal && shouldCheckIn(d, today, now) && (
            <CheckIn
              total={sum(forDay(today))}
              write={writeToday}
              pause={() => updateStudy({ later: Date.now() + 15 * 60000 })}
              skip={() => updateStudy({ skipped: today, later: undefined })}
            />
          )}
          {page === 4 && (
            <Week d={d} patch={patch} now={now} all={all} startTask={begin} jump={reviewJump}
              practice={ids=>go(booksPage,()=>setExerciseQueue(ids))}/>
          )}
          {page === 0 && (
            <div className="columns">
              <div className="left">
                <section className="hero">
                  <Hills night={activeTheme === "night"} />
                  <div className="layer">
                    <TimerControls d={d} patch={patch} />
                    <div className="scene">
                      <button
                        className="petLink"
                        title={
                          look.name +
                          (companions.length > 1 ? " · 右键更换伙伴" : "")
                        }
                        onContextMenu={(e) => {
                          if (companions.length > 1) {
                            e.preventDefault();
                            choosePet(true);
                          }
                        }}
                        onClick={() => togglePet(!pet)}
                      >
                        <Portrait look={look} pose={timerPose(a)} outfit={regalia}/>
                        <b>{pet ? "收起桌宠" : "唤醒桌宠"}</b>
                      </button>
                      <div className="eyebrow">
                        <i />
                        {a
                          ? a.since
                            ? resting
                              ? "休息中"
                              : "正在专注"
                            : "计时已暂停"
                          : d.mode === "pomodoro"
                            ? "准备专注"
                            : d.mode === "down"
                              ? "剩余时间"
                              : "自由计时"}
                      </div>
                      <div className="time">{timerText}</div>
                      <div className="current" title={trail(d.task)}>
                        <BookOpen />
                        {find(d.task).name}
                      </div>
                    </div>
                    <div className="row">
                      <button className="primary big" onClick={toggle}>
                        {a?.since ? <Pause /> : <Play />}
                        {a ? (a.since ? "暂停" : "继续") : "开始专注"}
                      </button>
                      {a && (
                        <button className="big stop" onClick={stop}>
                          <Square />
                          {resting ? "跳过休息" : "结束"}
                        </button>
                      )}
                    </div>
                  </div>
                </section>
                <section>
                  <header>
                    <h2>
                      <Clock3 />
                      今天的足迹
                    </h2>
                    <button onClick={writeToday}>
                      <PenLine />
                      写总结
                    </button>
                  </header>
                  <div className="metrics">
                    <div>
                      <small>专注时长</small>
                      <b>{brief(sum(forDay(today)))}</b>
                    </div>
                    <div>
                      <small>已存时段</small>
                      <b>{recent.length}</b>
                    </div>
                    <div>
                      <small>今日手记</small>
                      <b>{d.notes.filter((n) => n.day === today).length}</b>
                    </div>
                  </div>
                  {todayReviews.map(({slot,ids,task})=><button key={slot.id} className="mr-today" title={task}
                    onClick={()=>go(booksPage,()=>setExerciseQueue(ids))}>
                    <CalendarDays/>{clockAt(slot.start)} 复习 <b>{task.slice(0,12)} · {ids.length} 题</b>
                  </button>)}
                  {resumeQuestion&&<button className="mr-today" onClick={()=>go(booksPage,()=>setExerciseQueue([resumeQuestion.id]))}>
                    <PenLine/>{resumeQuestion.checked?"继续自评":"继续做题"} <b title={resumeQuestion.title}>{resumeQuestion.title.slice(0,16)}</b>
                  </button>}
                  {!!exerciseDue.length&&<button className="mr-today" onClick={()=>go(booksPage,()=>setExerciseQueue(exerciseDue))}>
                    <BookOpen/>题集重练 <b>到期 {exerciseDue.length} 题</b>
                  </button>}
                  {!!reviewCards.length&&<button className="mr-today" onClick={()=>openRecall({noteId:"",create:false})}>
                    <BookOpen/>记忆卡复习 <b>{due?"今日到期 "+due+" 张":"今日已完成"}</b>
                  </button>}
                  <button className="ac-today" aria-label="看制卡示例" onClick={()=>openRecall({noteId:"",create:true,sample:true})}>
                    <BookOpen/>看制卡示例 <span>2 篇笔记 · 3 张卡</span>
                  </button>
                  {!!d.study?.minutes && (
                    <TodayGoal
                      minutes={d.study.minutes}
                      ms={sum(forDay(today))}
                    />
                  )}
                  {!recent.length ? (
                    <p className="empty">
                      {a
                        ? "结束计时后，这次专注会出现在这里。"
                        : "今天的第一段专注，从点击开始。"}
                    </p>
                  ) : (
                    recent.map((l) => (
                      <div className="log" key={l.id}>
                        <small>
                          {clock(l.start)} –{" "}
                          {l.end === slotTime(today, 1440)
                            ? "24:00"
                            : clock(l.end)}
                        </small>
                        <strong>{l.title}</strong>
                        <b>{brief(l.end - l.start)}</b>
                        <button
                          aria-label="删除时段"
                          onClick={async () => {
                            const record = d.logs.find(
                              (log) => log.id === l.id,
                            );
                            if (!record) return;
                            const stamp = (t: number) =>
                              date(new Date(t)) + " " + clock(t);
                            const multi =
                              date(new Date(record.start)) !==
                              date(new Date(record.end - 1));
                            const end = multi
                              ? stamp(record.end)
                              : record.end === slotTime(today, 1440)
                                ? "24:00"
                                : clock(record.end);
                            if (
                              await ask({
                                title: "删除这段计时？",
                                subject: l.title || "专注记录",
                                detail: stamp(record.start) + " – " + end,
                                message: multi
                                  ? "这条记录跨越午夜，删除会移除所有日期的整段计时。"
                                  : "删除后，专注统计将同步更新。计划和周历安排会保留。",
                                action: "删除计时",
                                danger: true,
                              })
                            ) {
                              patch({
                                logs: ref.current.logs.filter(
                                  (t) => t.id !== l.id,
                                ),
                              });
                            }
                          }}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    ))
                  )}
                </section>
              </div>
              <PlanBoard
                grow={()=>openGrowth({bookId:d.book})}
                d={d}
                patch={patch}
                plan={plan}
                total={total}
                suggest={suggest}
                busy={busy}
                today={today}
              />
            </div>
          )}

          {page === 1 && (
            <AnswerModes
              key={website}
              website={website}
              selectWebsite={site => { setWebsite(site); rememberWebsite(site); }}
              basket={<>
                <IntakeButton token={key} web={webMode} website={website} undo={undoIntake} arrange={arrangeReview}
                  addPieces={pieces=>{if(basket.busy)throw Error("摘录篮正在处理，请稍后重试。");basket.add(pieces);}}
                  data={d} source={websites[website].source} save={saveIntake}
                  view={id=>go(notesPage,()=>{setClipVisit(id);basket.show(false);})}
                  plan={(text,inboxId)=>prepareImport({text,newBook:true,inboxId})}/>
                <BasketButton basket={basket} />
              </>}
              web={webMode}
              wide={webWide}
              expand={setWebWide}
              busy={busy}
              change={(web) => {
                if (!web) setWebWide(false);
                setWebMode(web);
              }}
            />
          )}
          {page === 1 && basket.open && (
            <BasketPanel basket={basket} web={webMode} pasteSource={webMode ? websites[website].source : "其他网页"}
              notes={d.notes} service={chats.service} token={key}
              messages={chats.current.messages}
              view={(id) => go(notesPage, () => { setClipVisit(id); basket.show(false); })} />
          )}
          {page === 1 && !webMode && (
            <ChatSpace
              openBook={ref=>go(booksPage,()=>{hideBookPanel(false);setBookJump({...ref})})}
              showTags={openTags}
              syncCommand={github.command}
              chats={chats}
              excerpt={(i) => basket.rounds(chats.current.messages, i)}
              hidden={chatHidden || basket.open}
              today={today}
              days={days}
              values={values}
              reference={reference}
              portrait={<Portrait look={look} />}
              services={
                <Services
                  {...services}
                  d={chats.service}
                  patch={chats.configure}
                  center={<ServiceCenter {...center} fromChat/>}
                />
              }
              screenshot={screenshot}
              screen={screen}
              review={review}
              suggest={suggest}
              origin={origin}
              saveNote={(i) => {
                const message = chats.current.messages[i];
                const summary = message?.action === "note";
                const n =
                  collectPages(chats.snapshot(), today, i, !summary, chats.savedImages) ??
                  noteFromAnswer(d.chat, i, today);
                if (n) journal(n);
              }}
              importPlan={(text, newBook) => prepareImport({ text, newBook })}
              collect={() => {
                const n = collectPages(chats.snapshot(), today, undefined, false, chats.savedImages);
                if (n) journal(n);
              }}
              example={() => showExamples(true)}
            />
          )}
          {page === notesPage && (
            <KnowledgeNotes
              openBook={ref=>go(booksPage,()=>{hideBookPanel(false);setBookJump({...ref})})}
              showTags={openTags}
              due={due} recall={(noteId,create)=>openRecall({noteId,create})}
              teach={noteId=>openGrowth({bookId:partnerBook,noteId})}
              shelf={d.noteShelf??emptyShelf}
              changeShelf={(action,id)=>{
                const old=ref.current.noteShelf??emptyShelf;
                const noteShelf=updateShelf(old,action,id);
                if(noteShelf!==old)patch({noteShelf});
              }}
              organizeNotes={organizeNotes}
              restoreNote={restoreNote}
              leave={noteLeave}
              writeNote={writeNote}
              filingService={{service:chats.service,token:key}}
              initialId={clipVisit}
              openedNote={openedNote}
              onReceived={() => setOpenedNote(undefined)}
              github={github}
              chat={d.chat}
              maps={d.sectionMaps}
              onMap={(key,map)=>patch({sectionMaps:{...ref.current.sectionMaps,[key]:map}})}
              rules={d.filingRules}
              onRules={(filingRules) => patch({ filingRules })}
              notes={d.notes}
              today={today}
              hideDirectory={notesHidden}
              unsaved={unsavedNote}
              save={storeEntry}
              remove={removeEntry}
              onSource={openSource}
              canOpen={(n) => !!noteOrigin(d.chat, n)}
            />
          )}
          {page === 2 && (
            <div className="review rv-page">
              <ReviewStats
                activity={d.activityTime}
                bookId={partnerBook}
                schedule={d.schedule ?? []}
                now={now}
                busy={busy}
                onRangeReview={rangeReview}
                today={today}
                day={day}
                all={all}
                notes={d.notes}
                items={d.items}
                onDay={selectDay}
              >
              <PracticeReview token={key} key={partnerBook+today} data={d} today={today} arrange={arrangeReview}
                book={source=>go(booksPage,()=>{hideBookPanel(false);setBookJump({...source})})}
                calendar={()=>go(4,()=>jumpReview(reviewLinks(d,partnerBook,shift(today,1))[0]?.slot))}
                bookId={partnerBook} bookName={find(partnerBook)?.name||"当前计划书"}
                begin={ids=>go(booksPage,()=>setExerciseQueue(ids))}/>
              <section className="rv-details" id="dailyDetails">
                <header>
                  <h2>当日明细 · {reviewDuration(sum(forDay(day)))}</h2>
                  <div className="rv-daybar">
                    <button
                      aria-label="前一天"
                      onClick={() => selectDay(shift(day, -1))}
                    >
                      <ChevronLeft />
                    </button>
                    <input
                      aria-label="选择日期"
                      type="date"
                      max={today}
                      value={day}
                      onChange={(e) => selectDay(e.target.value)}
                    />
                    <button
                      aria-label="后一天"
                      disabled={day >= today}
                      onClick={() => selectDay(shift(day, 1))}
                    >
                      <ChevronRight />
                    </button>
                    <button onClick={() => selectDay(today)}>今天</button>
                  </div>
                  <button onClick={review} disabled={busy}>
                    <Sparkles />
                    AI 复盘
                  </button>
                  <button className="primary" onClick={() => journal()}>
                    <Plus />
                    写总结
                  </button>
                </header>
                {!forDay(day).length && (
                  <p className="rv-nodata">当天还没有专注时段。</p>
                )}
                {forDay(day)
                  .sort((x, y) => x.start - y.start)
                  .map((l) => (
                    <div key={l.id} className="log">
                      <small>
                        {clock(l.start)} –{" "}
                        {date(new Date(l.end)) !== day ? "24:00" : clock(l.end)}
                      </small>
                      <strong>{l.title}</strong>
                      {reviewDuration(l.end - l.start)}
                    </div>
                  ))}
                <Notebook
                  notes={d.notes}
                  day={day}
                  key={day + ":" + (d.notes[0]?.id ?? "")}
                  mode={mode}
                  pick={pick}
                  journal={journal}
                  onSource={openSource}
                  canOpen={(n) => !!noteOrigin(d.chat, n)}
                />
              </section>
              </ReviewStats>
            </div>
          )}
          {page === 3 && (
            <div className="review settings-page">
              <div className="review" hidden={settingsPage !== 0}>
                <Appearance d={d} patch={patch} />
                <StudySettings prefs={d.study} update={updateStudy} />
                <VersionInfo />
              </div>
              <div className="review" hidden={settingsPage !== 2}>
                <CompanionSettings
                  d={d}
                  patch={patch}
                  awake={pet}
                  resetPosition={
                    native
                      ? () => channel.postMessage("reset-position")
                      : undefined
                  }
                  wake={() => togglePet(!pet)}
                  choose={() => choosePet("default")}
                />
                {settingsPage === 2 && <MemoryControl />}
              </div>
              {settingsPage===1 && <ServiceCenter {...center}/>}
              {settingsPage===5 && <LearningSettings/>}
              {settingsPage === 3 && (
                <>
                  <CoachPanel/>
                  <TraitsSettings traits={traits} />
                  <CoachSettings />
                </>
              )}
              {settingsPage === 4 && (
                <StorageSettings
                  ready={readyForMigration}
                  download={() => download(d)}
                />
              )}
            </div>
          )}
          </React.Fragment>
          {booksMounted && <React.Suspense fallback={page===booksPage?<p>正在打开学习资料…</p>:null}>
            <TextbookShelf d={d} arrange={arrangeReview} patch={patch} active={page===booksPage} folded={bookHidden} showPanel={()=>hideBookPanel(false)}
              openStudyNote={entry=>go(notesPage,()=>{setClipVisit("");setOpenedNote({entry})})}
              jumpTo={bookJump} consumed={()=>setBookJump(undefined)}
              reviewQueue={exerciseQueue} reviewed={()=>setExerciseQueue(undefined)}
              bookId={partnerBook} bookName={find(partnerBook)?.name||"当前计划书"} today={today}
              records={d.bookPractice??emptyRecords}
              banks={d.questionBanks} bankDraft={d.bankDraft} parkedBanks={d.parkedBanks} updateBank={patch} token={key}
              papers={d.bankPapers} reports={d.bankReports}
              saveRecord={value=>patch({bookPractice:replaceRecord(ref.current.bookPractice??emptyRecords,value)})}
              forgetRecord={id=>patch({bookPractice:ref.current.bookPractice?.filter(r=>r.bookId!==partnerBook||r.noteId!==id)})}
              link={async(id,source)=>{
                const note=ref.current.notes.find(n=>n.id===id&&n.kind==="知识笔记");
                if(!note?.document)throw Error("笔记已移除。");
                if(!await ask({title:"给这道题添加教材出处？",subject:note.document.title,
                  message:"关联到 "+source.label+"，可在解题笔记中解除。不会复制教材正文。",action:"确认关联"}))return false;
                if(!ref.current.notes.includes(note))throw Error("笔记已变化，请重新选择。");
                const refs=bookSources(note.document);
                if(refs.some(r=>sourceKey(r)===sourceKey(source)))return true;
                if(!await writeNote({...note,document:{...note.document,bookRef:undefined,bookRefs:[...refs,source]}},false))
                  throw Error("尚未保存到磁盘，请在主窗口重试。");
                return true;
              }}
              ask={(q,refs)=>go(1,()=>{basket.show(false);chats.seed(q,"",refs)})}
              notes={d.notes}
              prepareBackup={async()=>{
                await readyForMigration();
                const current=ref.current;
                const data=await completeBanks(current);
                if(current!==ref.current)throw Error("学习记录已变更，请重试。");
                return previewBackup(encodeBackup(data)).body;
              }}
              practice={id=>openRecall({noteId:id,create:true})}
              relink={async(id,old,next)=>{
                if(!await ask({title:"重新定位这条引用？",subject:old.label||"第 "+old.page+" 页",
                  message:"改到 "+next.label+(next.area?" 的框选区域":"")+"。保留原笔记内容。",action:"更新定位"}))return false;
                const entry=ref.current.notes.find(n=>n.id===id&&n.kind==="知识笔记");
                const refs=bookSources(entry?.document);
                const index=refs.findIndex(r=>sourceKey(r)===sourceKey(old));
                if(!entry?.document||index<0)throw Error("原引用已变化，请重新选择。");
                if(refs.some(r=>sourceKey(r)===sourceKey(next)))throw Error("本篇笔记已引用此处。");
                refs[index]={...next,anchor:refs[index].anchor};
                if(!await writeNote({...entry,document:{...entry.document,bookRef:undefined,bookRefs:refs}},false))
                  throw Error("新定位尚未写入磁盘，请在主窗口重试保存。");
                return true;
              }}
              visit={(id,anchor)=>{
                const entry=ref.current.notes.find(n=>n.kind==="知识笔记"&&n.id===id);
                if(!entry)return inform("找不到笔记","这条引用的笔记已移除。");
                go(notesPage,()=>{setClipVisit("");setOpenedNote({entry,page:anchor?-1:undefined,anchor})});
              }}
              note={async(clip,target)=>{
                const parent=target?ref.current.notes.find(n=>n.id===target&&n.kind==="知识笔记"):undefined;
                if(target&&!parent)throw Error("目标笔记已移除，请重新选择。");
                const entry=makeExcerpt(today,clip,parent);
                if(parent&&!(await writeNote(entry,false))){
                  inform("尚未写入磁盘","追加内容已保留在当前笔记中，请在主窗口重试保存。");
                }
                go(notesPage,()=>{setClipVisit("");setOpenedNote({entry})});
              }}/>
          </React.Suspense>}
        </main>
      </div>
      {choosing && (
        <CompanionPicker
          current={choosing==="default"?companionFor(d.petId):look}
          close={() => choosePet(false)}
          apply={(id) => {
            patch(choosing==="default"?{petId:id}:changeLook(ref.current,id));
            choosePet(false);
          }}
        />
      )}
      {modal === "plan" && (
        <WindowCard
          title={(editing ? "编辑" : "新建") + (parent ? "任务" : "计划书")}
          close={() => show("")}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget),
                name = String(f.get("name")).trim();
              if (!name) return;
              if (!editing && a && !parent) {
                inform(
                  "暂时无法新建计划书",
                  "请先结束正在进行的计时，再新建计划书。",
                );
                return;
              }
              const x = {
                name,
                id: editing?.id || uid(),
                parent,
                target: Number(f.get("target")),
                due: String(f.get("due")),
                done: editing?.done || false,
              };
              patch({
                items: editing
                  ? d.items.map((i) => (i.id === x.id ? x : i))
                  : [...d.items, x],
                ...(!parent&&{growth:replaceGrowth(d,{...growthOf(d,x.id),lookId:planLook})}),
                ...(!editing && !a
                  ? { task: x.id, book: parent ? d.book : x.id }
                  : {}),
              });

              show("");
            }}
          >
            {parent && <small>添加到 {trail(parent)}</small>}
            <label>
              名称
              <input
                autoFocus
                name="name"
                required
                maxLength={120}
                placeholder={parent ? "如 408 · 数据结构" : "如 考研复习"}
                defaultValue={editing?.name}
              />
            </label>
            {!parent&&<PartnerChoice d={d} value={planLook} change={setPlanLook}/>}
            <label>
              目标时长（分钟，选填）
              <input
                type="number"
                name="target"
                min="0"
                max="9999999"
                defaultValue={editing?.target || ""}
              />
            </label>
            <label>
              截止日期（选填）
              <input type="date" name="due" defaultValue={editing?.due} />
            </label>
            <footer>
              {editing && (
                <button
                  type="button"
                  className="danger"
                  onClick={() => remove(editing)}
                >
                  <Trash2 />
                  删除
                </button>
              )}
              <div className="spacer" />
              <button type="button" onClick={() => show("")}>
                取消
              </button>
              <button className="primary">保存</button>
            </footer>
          </form>
        </WindowCard>
      )}
      {recall&&<RecallDialog {...recall} cards={reviewCards} marks={d.reviewScans} day={today} notes={d.notes} token={key}
        teach={(card,seen,review)=>openGrowth({bookId:partnerBook,card,seen,review})}
        write={writeCards} saveNote={restoreNote} close={()=>openRecall(undefined)}/>}
      {growthEntry&&<GrowthCenter d={d} today={today} token={key} entry={growthEntry}
        importFiles={importHistory}
        save={saveGrowth} close={()=>openGrowth(undefined)} cards={()=>{openGrowth(undefined);openRecall({noteId:"",create:true})}}
        review={card=>{openGrowth(undefined);if(growthEntry.review)growthEntry.review();else openRecall({noteId:"",create:false,review:card})}}/>}
      {historyFiles&&<HistoryImportDialog files={historyFiles} token={key} save={saveIntake}
        close={()=>importHistory(undefined)} view={id=>{
          importHistory(undefined);openGrowth(undefined);
          if(!unsavedNote.current)go(notesPage,()=>{setClipVisit(id);basket.show(false)});
        }}/>}
      {modal === "journal" && note?.document?.version === 1 && (
        <StudyReader
          syncEnabled={github.sync?.enabled}
          rules={d.filingRules}
          onRules={(filingRules) => patch({ filingRules })}
          key={note.id}
          notes={d.notes}
          unsaved={unsavedNote}
          note={note}
          query={noteQuery}
          close={() => show("")}
          save={saveEntry}
          remove={removeEntry}
        />
      )}
      {modal === "journal" && !note?.document && (
        <JournalDialog
          note={note}
          day={day}
          today={today}
          close={() => show("")}
          save={saveEntry}
          remove={removeEntry}
          summary={(range) => studySummary(d, all, range, now, false)}
        />
      )}
      {importText !== undefined && (
        <PlanImport
          d={d}
          text={importText.text}
          newBook={importText.newBook}
          close={() => prepareImport(undefined)}
          apply={addTasks}
        />
      )}
    </div>
    </NoteRoutes.Provider>
  );
}
function Pet() {
  const speech = usePetSpeech();
  const [info, set] = useState({
      name: "知时",
      petId: "",
      regalia: undefined as Outfit | undefined,
      timerKey: "",
      canFinish: false,
      size: 190,
      session: 0,
      motion: true,
      pose: timerPose(null),
      resting: false,
      time: "00:00:00",
      state: "开始",
    }),
    [reminder,remind]=useState(""),
    [reply, say] = useState("");
  useEffect(()=>{if(reminder){const timer=setTimeout(()=>remind(""),18000);return ()=>clearTimeout(timer)}},[reminder]);
  const look = companionFor(info.petId);
  const previous = useRef(info);
  useEffect(() => {
    const before = previous.current;
    previous.current = info;
    if (!before.petId) return;
    if (info.petId !== before.petId) say("你好，我是" + look.name + "。");
    else if (info.resting && !before.resting)
      say("这一轮完成了，起来活动一下吧。");
    else if (info.state === "开始" && before.state !== "开始")
      say(
        before.resting
          ? "休息结束，准备好再开始吧。"
          : "这一段完成了，伸个懒腰吧。",
      );
    else if (info.state !== before.state) say("");
  }, [info, look]);
  // Keep the grab point stable even when the cursor moves beyond this borderless window.
  type Grab = {
    x: number;
    y: number;
    scale: number;
    topLeft: Promise<PhysicalPosition | null>;
  };
  const origin = useRef<Grab | null>(null);
  const moveFrame = useRef<number | undefined>(undefined);
  const movement = useRef(0);
  const bubble = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  const wantedHeight = useRef(400);
  const windowSize = useRef({ width: 0, height: 0, extra: 0, extraX:0 });
  const [limit, setLimit] = useState(maxPetSize);
  const [preview, setPreview] = useState<number>();
  const side = Math.min(preview ?? info.size, limit);
  const pixels = useRef(190);
  const monitorCache = useRef<Awaited<ReturnType<typeof availableMonitors>>>([]);
  const grip = useRef<{
    corner:Corner; pointer:number; x:number; y:number; start:number; scale:number;
    base:{x:number;y:number}|null;
  } | null>(null);
  const sizeFrame = useRef<number | undefined>(undefined);
  const resizing = useRef(Promise.resolve());
  async function settle(
    point: { x: number; y: number } | null,
    version: number,
    live=false,
  ) {
    anchor.current = point;
    if (!native) {
      if (window.opener) window.resizeTo(Math.max(330,pixels.current+32), Math.max(438,pixels.current+230));
      return;
    }
    try {
      if (!live || !monitorCache.current.length) {
        const [monitors,primary]=await Promise.all([availableMonitors(),primaryMonitor()]);
        if (version!==movement.current) return;
        monitorCache.current=primary?[primary,...monitors]:monitors;
      }
      const layout = petLayout(
        point,
        monitorCache.current,
        wantedHeight.current,
        pixels.current,
      );
      if (!layout || version !== movement.current) return;
      setLimit(layout.limit);
      // Serialize native changes. A newer answer may arrive during setSize.
      resizing.current = resizing.current.catch(() => {}).then(async () => {
        if (version !== movement.current) return;
        const win = getCurrentWindow();
        const { width, height, extra, extraX, x, y, base } = layout;
        if (height !== windowSize.current.height || width !== windowSize.current.width) {
          await win.setSize(new PhysicalSize(width, height));
          windowSize.current = { width, height, extra, extraX };
        }
        if (version !== movement.current) return;
        await win.setPosition(new PhysicalPosition(x, y));
        if (version !== movement.current) return;
        anchor.current = base;
        if (!live) localStorage.setItem(positionKey, JSON.stringify(base));
      });
      await resizing.current;
    } catch {
      say("暂时无法调整位置，请重新唤醒。");
    }
  }
  function movePet(e: React.PointerEvent<HTMLButtonElement>, final = false) {
    const from = origin.current;
    if (!from) return;
    const dx = e.screenX - from.x,
      dy = e.screenY - from.y;
    if (!dragged.current && Math.hypot(dx, dy) < 5) return;
    dragged.current = true;
    if (!native) return;
    // Coalesce move events, and keep the final position on a fast mouse release.
    if (moveFrame.current !== undefined)
      cancelAnimationFrame(moveFrame.current);
    const version = ++movement.current;
    moveFrame.current = requestAnimationFrame(async () => {
      moveFrame.current = undefined;
      const pos = await from.topLeft;
      if (!pos || version !== movement.current) return;
      const dest = new PhysicalPosition(
        Math.round(pos.x + dx * from.scale),
        Math.round(pos.y + dy * from.scale),
      );
      try {
        if (final) await settle({ x: dest.x + windowSize.current.extraX, y: dest.y + windowSize.current.extra }, version);
        else await getCurrentWindow().setPosition(dest);
      } catch {
        say("暂时无法移动窗口，请收起后重新唤醒。");
      }
    });
  }
  const dragged = useRef(false);
  function applySize(size:number,point:typeof anchor.current,final:boolean) {
    if (sizeFrame.current!==undefined) cancelAnimationFrame(sizeFrame.current);
    const apply=()=>{
      sizeFrame.current=undefined;
      pixels.current=size;
      setPreview(size);
      void settle(point,++movement.current,!final);
    };
    if (final) apply();
    else sizeFrame.current=requestAnimationFrame(apply);
  }
  function resize(e:React.PointerEvent<HTMLButtonElement>,final=false) {
    const g=grip.current;
    if(!g || g.pointer!==e.pointerId)return;
    const {size,point}=resizePet(g.corner,g.start,e.screenX-g.x,e.screenY-g.y,limit,g.base,g.scale);
    applySize(size,point,final);
    if(final) {
      grip.current=null;
      setPreview(undefined);
      if(size!==g.start) {
        set(old=>({...old,size}));
        channel.postMessage({type:"pet-size",session:info.session,size});
      }
    }
  }
  function cancelSize() {
    if(!grip.current)return;
    applySize(grip.current.start,grip.current.base,true);
    grip.current=null;
    setPreview(undefined);
  }
  React.useLayoutEffect(() => {
    const box = bubble.current;
    if (!box) return;
    const changed = pixels.current!==side;
    pixels.current=side;
    const scroll = box.querySelector<HTMLElement>(".speech-scroll");
    const content = scroll?.firstElementChild;
    const measure = () => {
      let height = 400;
      if (scroll && content) {
        const body = Math.min(content.getBoundingClientRect().height,
          parseFloat(getComputedStyle(scroll).maxHeight));
        const chrome = box.getBoundingClientRect().height - scroll.getBoundingClientRect().height;
        // Include the wrapper padding and gap without shrinking the character.
        height = Math.max(400, Math.ceil(chrome + body + side + 26));
      }
      if (height === wantedHeight.current || !Number.isFinite(height)) return false;
      wantedHeight.current = height;
      if (!grip.current && (!origin.current || !dragged.current))
        void settle(anchor.current, ++movement.current);
      return true;
    };
    if (!measure() && changed && !grip.current) void settle(anchor.current, ++movement.current);
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [info.petId, side, speech,reminder]);
  useEffect(() => {
    if (!reply) return;
    const id = window.setTimeout(() => say(""), 3600);
    return () => window.clearTimeout(id);
  }, [reply]);
  useEffect(() => {
    channel.onmessage = (e) => {
      if(typeof e.data?.coach==="string")remind(e.data.coach);
      if (e.data?.petId) set(e.data);
      if (e.data === "reset-position") void settle(null, ++movement.current);
    };
    channel.postMessage("ready");
    if (native) {
      let saved = null;
      try {
        saved = JSON.parse(localStorage.getItem(positionKey) ?? "null");
      } catch {
        /* invalid saved position */
      }
      void settle(saved, ++movement.current);
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if(grip.current) cancelSize();
        else channel.postMessage("close");
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      movement.current++;
      if (moveFrame.current !== undefined)
        cancelAnimationFrame(moveFrame.current);
      if (sizeFrame.current !== undefined) cancelAnimationFrame(sizeFrame.current);
      channel.onmessage = null;
    };
  }, []);
  if (!info.petId) return null;
  return (
    <div
      className={"petwrap" + (info.motion ? "" : " pet-still")}
      style={{"--pet-height":side+"px"} as React.CSSProperties}
    >
      <div className="bubble" ref={bubble}>
        <header>
          <b title={look.name + " · " + look.variant}>{look.name}</b>
          {companions.length > 1 && (
            <>
              <button
                title="上一款"
                onClick={() => channel.postMessage("previous")}
              >
                <ChevronLeft />
              </button>
              <button
                title="更换伙伴"
                onClick={() => channel.postMessage("choose")}
              >
                <Grid2X2 />
              </button>
              <button
                title="下一款"
                onClick={() => channel.postMessage("next")}
              >
                <ChevronRight />
              </button>
            </>
          )}
          <LivePetButton />
          <button title="收起" onClick={() => channel.postMessage("close")}>
            <X />
          </button>
        </header>
        {reminder&&(!speech||speech.stage==="ready")?<p role="status" onClick={()=>remind("")}>{reminder}</p>:speech ? (
          <PetSpeech voice={speech} />
        ) : (
          <p>
            {reply ||
              (info.resting
                ? "休息一下，让眼睛看看远处吧。"
                : info.state === "继续"
                  ? "「" + info.name + "」已暂停，准备好再继续吧。"
                  : info.state === "暂停"
                    ? "你在专注「" + info.name + "」，我在旁边陪你。"
                    : "准备开始「" + info.name + "」吗？")}
          </p>
        )}
        <div className="row">
          <b className="pet-clock" title={info.name}>
            {info.time}
          </b>
          <button
            className="pet-toggle"
            onClick={() =>
              channel.postMessage({
                type: "timer",
                key: info.timerKey,
                action: "toggle",
              })
            }
          >
            {info.state}
          </button>
          {info.state !== "开始" && (
            <button
              className="pet-finish"
              disabled={!info.canFinish}
              aria-label={info.resting ? "结束休息" : "结束并保存专注"}
              title={
                !info.canFinish
                  ? "专注满 1 秒后可保存"
                  : info.resting
                    ? "结束休息"
                    : "结束并保存专注"
              }
              onClick={() =>
                channel.postMessage({
                  type: "timer",
                  key: info.timerKey,
                  action: "finish",
                })
              }
            >
              结束
            </button>
          )}
          <LivePetButton text="看屏幕" />
          <button
            title="打开知识问答，使用知识问答服务"
            onClick={() => channel.postMessage("open")}
          >
            问答
          </button>
        </div>
      </div>
      <div className={"pet-frame"+(preview!==undefined?" sizing":"")}>
      <button
        className="petAvatar"
        title={
          companions.length > 1
            ? "点我互动，拖动身体移位，拖四角缩放，右键换伙伴"
            : "点我互动，拖动身体移位，拖四角缩放"
        }
        onContextMenu={(e) => {
          if (companions.length > 1) {
            e.preventDefault();
            channel.postMessage("choose");
          }
        }}
        onPointerDown={(e) => {
          if (e.button === 0 && !grip.current) {
            dragged.current = false;
            origin.current = {
              x: e.screenX,
              y: e.screenY,
              scale: window.devicePixelRatio,
              topLeft: native
                ? getCurrentWindow()
                    .outerPosition()
                    .catch(() => {
                      say("暂时无法读取窗口位置。");
                      return null;
                    })
                : Promise.resolve(null),
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) movePet(e);
        }}
        onPointerUp={(e) => {
          movePet(e, true);
          origin.current = null;
        }}
        onLostPointerCapture={() => {
          origin.current = null;
        }}
        onPointerCancel={() => {
          origin.current = null;
        }}
        onClick={(e) => {
          if (!dragged.current || e.detail === 0)
            say(
              reply
                ? ""
                : info.resting
                  ? "起来活动一下吧。"
                  : info.state === "暂停"
                    ? "加油！我陪你把这一小段做完。"
                    : "今天也一起努力吧！",
            );
        }}
      >
        <Portrait
          look={look}
          happy={speech ? speech.stage === "answer" : !!reply}
          outfit={info.regalia}
          pose={
            speech?.stage === "thinking" || speech?.stage === "decoding"
              ? "think"
              : info.pose
          }
        />
      </button>
      {(["nw","ne","sw","se"] as const).map((corner,index)=>
        <button key={corner} className="pet-handle" data-corner={corner}
          aria-label={["左上","右上","左下","右下"][index]+"角缩放桌宠"}
          title="拖动缩放，方向键微调，Esc 取消"
          onPointerDown={e=>{
            if(e.button!==0||origin.current||grip.current)return;
            e.currentTarget.setPointerCapture(e.pointerId);
            grip.current={corner,pointer:e.pointerId,x:e.screenX,y:e.screenY,start:side,
              scale:window.devicePixelRatio,base:anchor.current};
            setPreview(side);
          }}
          onPointerMove={e=>resize(e)} onPointerUp={e=>resize(e,true)}
          onPointerCancel={cancelSize} onLostPointerCapture={cancelSize}
          onKeyDown={e=>{
            if(grip.current||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","+","-"].includes(e.key))return;
            e.preventDefault();
            const change=["ArrowLeft","ArrowDown","-"].includes(e.key)?-8:8;
            const {size,point}=resizePet(corner,side,corner.endsWith("e")?change:-change,
              corner.startsWith("s")?change:-change,limit,anchor.current,window.devicePixelRatio);
            if(size===side)return;
            pixels.current=size;
            set(old=>({...old,size}));
            void settle(point,++movement.current);
            channel.postMessage({type:"pet-size",session:info.session,size});
          }}
        />)}
      {preview!==undefined&&<output>{side} × {side}</output>}
      </div>
    </div>
  );
}
if (location.hash==="#card-examples") {
  root.render(<main className="shell ac-standalone"><section className="mr-dialog"><RecallExamples/></section></main>);
} else if (isPet) {
  document.body.className = "petbody";
  root.render(<Pet />);
} else
  call<{
    revision: number;
    directory?:Record<string,BankIndex>;
    body: (Partial<Data> & { messages?: Message[];storedBankIds?:string[] }) | null;
  }>("load")
    .then(async (r) => {
      performance.mark("boot-library");
      revision = r.revision;
      const { messages, chat, storedBankIds, ...saved } = r.body ?? {};
      if(storedBankIds!==undefined){
        if(!native||saved.questionBanks||!Array.isArray(storedBankIds)||!storedBankIds.length||
          new Set(storedBankIds).size!==storedBankIds.length)throw Error("题库目录异常");
        saved.questionBanks=storedBankIds.map(id=>{
          if(typeof id!=="string"||!id)throw Error("题库编号异常");
          return catalogEntry(id,r.directory?.[id]);
        });
        committedBanks=saved.questionBanks;
      }
      performance.mark("boot-banks");
      const config = { ...blank(), ...(!r.body?freshRouting():{}), ...saved };
      committedNotes=config.notes;
      const prefs = initChatPreferences(config, loadChats(chat, messages));
      root.render(<App initial={{ ...config, ...prefs }} />);
    })
    .catch((e) => root.render(<p>读取失败，未覆盖原记录。{String(e)}</p>));
