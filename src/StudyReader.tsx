import {imeKey} from "./noteKeys";
import {EditHistory,useNoteSession,type WriteNote,type LeaveNote} from "./useNoteSession";
import {Undo2,Redo2} from "lucide-react";
import { FreeBoard } from "./FreeBoard";
import { lastBoardView } from "./BoardNavigation";
import { hasWriting, type Camera } from "./noteBoard";
import { PanelsTopLeft } from "lucide-react";
import { RefileExcerpt, type FilingService } from "./CollectionFiling";
import { ExcerptDeck, ExcerptInfo } from "./ExcerptDeck";
import {
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  BookOpen,
  ArrowLeft,
  CirclePlay,
  Download,
  Link2,
  Images,
  ChevronLeft,
  ChevronRight,
  Check,
  Image,
  NotebookPen,
  PenLine,
  MessageCircle,
  Trash2,
  X,
} from "lucide-react";
import { native, uid, type Entry } from "./model";
import { DemoDeck, NoteEditor } from "./NoteBlocks";
import { emptyGrid, gridSource, pasteGrid, usedAssets, type Assets } from "./richBlocks";
import {sources} from "./bookRef";
import { demoIndex, recoverableDemos, checkedProgress, parseBody } from "./noteFormat";
import { DemoNotebook } from "./DemoSession";
import { demoSource, rememberDemo, type DemoPoint } from "./demoProgress";
import { roundPreview, roundOutline } from "./chatReading";
import { exportNotebookFile } from "./NoteFiles";
import { LiveText, QuestionText, NoteEditing, type DirectEdit } from "./LiveText";
import { NoteTextTools } from "./NoteTextTools";
import { matchesScope, retrieve, lookup, pageName, type Locator } from "./knowledgeBase";
import { SourcePage, useDialog } from "./KnowledgeBaseView";
import { cleanPaste } from "./replaceRun";
import { NoteFlow, QuestionPair } from "./NoteFlow";
import { packLayout, type Layout } from "./noteLayout";
import { pageCells } from "./noteFormat";
import { noteMatches, parseNoteQuery } from "./noteSearch";
import {useNoteLocation} from "./useNoteLocation";
import { buildNoteTree, sectionPath } from "./noteTree";
import {
  addPageLink,
  sameLink,
  studyLibrary,
  pageConnections,
  validLinks,
  type StudyLibrary,
} from "./noteLinks";
import { LinkPanel, PicturePanel } from "./NotePanels";
import { ask } from "./PromptHost";

import {
  relatedPages,
  rememberRule,
  sameSource,
  canContinueNote,
  isRoundCollection,
  suggestFiling,
  topicTags,
  type FilingRule,
} from "./noteFiling";
import {
  DuplicateNote,
  ContinueNote,
  FilingSettings,
  NoteMetadata,
  RelatedSuggestions,
} from "./NoteFilingPanel";

type ReaderProps = {
  syncEnabled?: boolean;
  noteStatus?:string;
  rules?: FilingRule[];
  onRules?: (rules: FilingRule[]) => void;
  note: Entry;
  notes: Entry[];
  unsaved: RefObject<boolean>;
  query?: string;
  matchedPages?:number[];
  initialPage?: number;
  initialAnchor?: string;
  close: () => void;
  save: (n: Entry, stayOpen?: boolean) => void;
  remove: (n: Entry, dirty?: boolean) => void;
  inline?: {
    openBook?:(ref:import("./bookRef").BookRef)=>void;
    showTags?:(tag:string)=>void;
    recoveryOf?:string;
    leave: LeaveNote;
    write: WriteNote;
    filingService?: FilingService;
    chat: import("./conversations").ChatBook;
    onVisit: (id: string) => void;
    canOpen: (n: Entry) => boolean;
    onSource: (n: Entry) => void;
  };
};

export function confirmDiscardNote() {
  return ask({
    title: "放弃本次编辑？",
    message: "未保存的内容将丢失。取消后可以继续编辑或保存。",
    action: "放弃修改",
    danger: true,
  });
}

// 清空、切页再填回原文会重新生成块编号。文字与栏位相同应沿用旧标识和原有引用。
function editedLayout(
  value: string,
  layout: Layout | undefined,
  original: string,
  prior?: Layout,
) {
  if (value !== original || prior === layout) return layout;
  if (!prior && layout?.widths.length === 1) return prior;
  if (
    !layout ||
    !prior ||
    layout.widths.length !== prior.widths.length ||
    layout.items.length !== prior.items.length
  )
    return layout;
  if (layout.widths.some((w, i) => Math.abs(w - prior.widths[i]) > 1e-6))
    return layout;
  return layout.items.every(
    (item, i) =>
      item.lane === prior.items[i].lane &&
      item.length === prior.items[i].length,
  )
    ? prior
    : layout;
}
function sameItems(a: string[] = [], b: string[] = []) {
  return a === b || (a.length === b.length && a.every((v, i) => v === b[i]));
}

type Visit = { id: string; page?: number; query?: string; top?: number; anchor?:string; matchedPages?:number[] };

export function StudyReader({ notes, ...props }: ReaderProps) {
  const library = useMemo(() => studyLibrary(notes), [notes]);
  const sections = useMemo(
    () => [...buildNoteTree(notes).byPath.keys()].filter(Boolean),
    [notes],
  );
  const [trail, setTrail] = useState<Visit[]>([
    { id: props.note.id, query: props.query, page:props.initialPage,matchedPages:props.matchedPages,anchor:props.initialAnchor },
  ]);
  const visit = trail[trail.length - 1];
  const [draft, choose] = useState<Entry>();
  const duplicates = useMemo(() => {
    if (props.note.id || !props.note.source || draft || props.inline?.recoveryOf) return [];
    return [...library.books.values()].filter((n) => sameSource(props.note, n));
  }, [props.note, draft, library]);
  const continuations = useMemo(() => {
    const note = props.note;
    if (draft || props.inline || duplicates.length || !note.source || note.id ||
        !note.document || !isRoundCollection(note)) return [];
    return [...library.books.values()].filter(n => canContinueNote(note, n))
      .sort((a,b) => b.document.pages.length - a.document.pages.length);
  }, [props.note, props.inline, draft, duplicates, library]);
  if (continuations.length)
    return <ContinueNote saved={continuations} draft={props.note}
      separate={() => choose(props.note)} save={props.save} sync={props.syncEnabled} cancel={props.close} />;
  if (duplicates.length)
    return (
      <DuplicateNote
        saved={duplicates}
        draft={props.note}
        choose={choose}
        cancel={props.close}
      />
    );

  const canReturn = (v: Visit) =>
    !v.id || library.books.has(v.id) || notes.some((n) => n.id === v.id);
  const active = library.books.get(visit.id) ?? draft ?? props.note;
  return (
    <ReaderView
      {...props}
      note={active}
      key={trail.length}
      library={library}
      sections={sections}
      visit={visit}
      canGoBack={trail.slice(0, -1).some(canReturn)}
      go={(from, to) =>
        setTrail((old) =>
          to
            ? [...old.slice(0, -1), from, to]
            : old.slice(0, -1).filter(canReturn),
        )
      }
    />
  );
}

function ReaderView({
  syncEnabled,
  noteStatus,
  note,
  unsaved,
  rules: originalRules,
  onRules,
  close,
  save,
  remove,
  library,
  sections,
  visit,
  inline,
  canGoBack,
  go,
}: Omit<ReaderProps, "notes"> & {
  library: StudyLibrary;
  sections: string[];
  visit: Visit;
  canGoBack: boolean;
  go: (from: Visit, to?: Visit) => void;
}) {
  const query = visit.query ?? "";
  // In the tag browser "#…" is literal body text. Keep its original result
  // pages instead of parsing it again using the notebook sidebar syntax.
  const searchText=useMemo(()=>visit.matchedPages?query:parseNoteQuery(query).text,[query,visit.matchedPages]);
  const [panel, setPanel] = useState<
    "links" | "pictures" | "demos" | "repair"
  >();
  const pageTop = useRef(visit.top ?? 0);
  const [originalLinks] = useState(() => validLinks(note.document!));
  const [links, setLinks] = useState(originalLinks);

  const dialog = useRef<HTMLDialogElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // 只给来自问答的新草稿预填分区。已保存的笔记和手工选择的路径保持原样。
  const [rules, setRules] = useState(() => originalRules ?? []);
  const [remember, selectRule] = useState<string[]>([]);
  const [manual, setManual] = useState(!!note.id || !note.source || !!inline?.recoveryOf);
  const [doc, setDoc] = useState(() => {
    const source = note.document!;
    return manual
      ? source
      : {
          ...source,
          section: suggestFiling(source, library.books.values(), rules).section,
        };
  });
  const [original] = useState(doc);
  const filing = useMemo(
    () => suggestFiling(doc, library.books.values(), rules, note.id),
    [doc.tags, library, rules, note.id],
  );
  function move(section: string) {
    setManual(true);
    setDoc({ ...doc, section });
    if (!sectionPath(section) || sectionPath(section) === "待整理")
      selectRule([]);
  }
  function changeMetadata(next: typeof doc) {
    const tagEdit = !sameItems(next.tags, doc.tags);
    if (tagEdit && remember.length) {
      const retained = remember.filter((t) => next.tags?.includes(t));
      selectRule(topicTags(retained).length ? retained : []);
    }
    if (tagEdit && !manual) {
      next = {
        ...next,
        section: suggestFiling(next, library.books.values(), rules).section,
      };
    }
    setDoc(next);
  }
  const [writingBody,writeBody]=useState(false);
  const [text, setText] = useState(note.text);
  const [question, setQuestion] = useState(note.question || "");
  // 搜索范围取打开时的快照，避免编辑命中词后定位突然改变。
  const [hits] = useState(() => visit.matchedPages??[...noteMatches(note, query)]);
  const [index, select] = useState(visit.page ?? hits[0] ?? -1);
  const position = hits.indexOf(index);
  const recovering=inline?.recoveryOf&&!visit.id;
  const [imported]=useState(()=>!!inline&&!visit.id&&!!(recovering||note.source||note.text||doc.localOnly||doc.board||doc.pages.length||note.id));
  const auto=!!inline&&!imported;
  const [permanentId]=useState(()=>note.id||uid());
  const [originalText]=useState(note.text);
  const [lastView]=useState(()=>auto&&!query?lastBoardView(note.id):undefined);
  const camera = useRef<Camera | undefined>(lastView?.view);
  const sourceTop = useRef(lastView?.scroll??doc.board?.scroll??0);
  const [canvas, setCanvasView] = useState(!!inline && visit.page === undefined &&
    (!searchText||!!doc.board?.cards.some(c=>c.text.replace(/\s+/g," ").toLowerCase().includes(searchText.toLowerCase()))) &&
    (!note.id && !imported || !!doc.board || !!doc.localOnly) && index < 0);
  const onBoard = canvas && !panel;
  const [quote, checkSelection] = useState("");
  const canCheck = !!visit.id && library.books.has(note.id) && matchesScope(note, {}) &&
    !doc.localOnly && !doc.pages.some(p => p.excerpt);
  const [editing, edit] = useState(!!inline && !note.id && !imported && !canvas);
  const { demos, marked, extra: pageDemos } = useMemo(
    () => demoIndex(text, doc.pages, doc.demoProgress),
    [text, doc.pages, doc.demoProgress],
  );
  // 摘录在阅读区单独渲染，追加前已有的问答演示仍保留在正文。
  const extra = pageDemos.filter((d) =>
    d.pages.some((i) => i >= 0 && !doc.pages[i]?.excerpt),
  );
  const recovered = useMemo(
    () =>
      note.id && note.source && inline?.chat
        ? recoverableDemos(note, inline.chat).map((c) => ({
            ...c,
            pages: [-1],
          }))
        : [],
    [note, inline?.chat],
  );
  function restoreDemos() {
    const next = packLayout(
      [
        ...recovered.map((c) => ({
          lane: 0,
          source: c.fence,
          id: crypto.randomUUID(),
        })),
        ...pageCells(text, doc.layout),
      ],
      doc.layout?.widths ?? [1],
    );
    setText(next.text);
    setDoc({ ...doc, layout: next.layout });
    jump(-1);
  }
  const [assets, attach] = useState<Assets>(doc.assets ?? {});
  const [loadingImage, setLoadingImage] = useState(false);
  const [hidden, hide] = useState<number[]>([]);
  const [large, zoom] = useState(false);
  const page = doc.pages[index];
  const followups = !page && !editing && !doc.localOnly && doc.pages.length > 1 && !doc.pages.some(p => p.excerpt);
  const outlineOnly = followups && !doc.layout && text === roundOutline(doc.pages);
  const multiColumn = (doc.layout?.widths.length ?? 1) > 1;
  const related = useMemo(
    () => relatedPages(doc, index, library, note.id, links),
    [doc.tags, doc.points, page?.tags, index, library, note.id, links],
  );
  const excerptIndex = doc.pages.flatMap((p, i) => p.excerpt ? [i] : []);
  const excerptCitation = (n: number) => {
    const destination = excerptIndex[n - 1];
    if (destination === undefined) return <span>【摘录{n}】</span>;
    return <button className="dx-ref" onClick={() => jump(destination)}
      title={doc.pages[destination].question}>摘录 {n}</button>;
  };
  const entryName = (i: number) => doc.pages[i].excerpt
    ? "摘录 " + (excerptIndex.indexOf(i) + 1) : "问答 " + (i + 1);
  const omitted = doc.summaryOmitted ?? 0;
  const included = doc.pages.filter((p, i) => p.picture && !hidden.includes(i));
  const pictureSources = doc.pages.flatMap((p, i) =>
    p.picture && !hidden.includes(i) ? [{ page: i, src: p.picture }] : [],
  );
  const imageProps = {
    assets,
    attach,
    pictures: pictureSources,
    busy: setLoadingImage,
  };
  const missing = doc.pages.filter((p) => p.missing).length;
  const incomplete = doc.pages.findIndex(
    (p) => !p.question.trim() || !p.answer.trim(),
  );
  const invalid =
    !sectionPath(doc.section) && !(inline && !doc.section.trim())
      ? "分区"
      : !auto && !doc.title.trim()
        ? "笔记标题"
        : !text.trim() && !doc.pages.some(p => p.excerpt) && !hasWriting(doc.board)
          ? "核心笔记正文"
          : incomplete < 0
            ? ""
            : doc.pages[incomplete].question.trim()
              ? "解答"
              : "原题";
  const invalidPage = invalid === "解答" || invalid === "原题";
  function locateMissing() {
    pageTop.current = 0;
    setPanel(undefined);
    if (invalid !== "笔记标题") setCanvasView(false);
    if (invalid !== "分区") select(invalidPage ? incomplete : -1);
    if (invalidPage || invalid === "核心笔记正文") edit(true);
    requestAnimationFrame(() => {
      const selector = '[aria-label="' + invalid + '"]';
      shell.current?.querySelector<HTMLElement>(selector)?.focus();
    });
  }
  const rulesChanged =
    !!remember.length || rules.length !== (originalRules?.length ?? 0);
  const [typing,pending]=useState(false);
  const legacyChanged =
    typing || rulesChanged ||
    (!!note.id && !visit.id) ||
    !sameItems(doc.tags, original.tags) ||
    !sameItems(doc.points, original.points) ||
    links.length !== originalLinks.length ||
    links.some((l, i) => !sameLink(l, originalLinks[i])) ||
    doc.board !== original.board ||
    doc.bookRefs !== original.bookRefs ||
    doc.layout !== original.layout ||
    doc.demoProgress !== original.demoProgress ||
    text !== note.text ||
    question !== (note.question || "") ||
    !!hidden.length ||
    doc.title !== original.title ||
    doc.section !== original.section ||
    (doc.pages !== original.pages &&
      doc.pages.some((p, i) => {
        const before = original.pages[i];
        return (
          p.question !== before.question ||
          p.layout !== before.layout ||
          p.answer !== before.answer ||
          p.demoProgress !== before.demoProgress ||
          !sameItems(p.tags, before.tags)
        );
      }));
  const draft=useMemo(()=>({doc,text,question,links,hidden,assets,rules,remember,manual}),
    [doc,text,question,links,hidden,assets,rules,remember,manual]);
  const session=useNoteSession({
    shell,draft,invalid,loading:loadingImage,typing,leave:inline?.leave,write:auto?inline?.write:undefined,
    discard:confirmDiscardNote,
    prepare:()=>{saveRules();return prepare()},checkpoint:prepare,
    restore:s=>{
      setDoc(s.doc);setText(s.text);setQuestion(s.question);setLinks(s.links);hide(s.hidden);
      attach(s.assets);setRules(s.rules);selectRule(s.remember);setManual(s.manual);
    },
  });
  const changed=auto?session.changed:legacyChanged;
  useLayoutEffect(() => {
    if (!changed) return;
    unsaved.current = true;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    if (!native) window.addEventListener("beforeunload", warn);
    return () => {
      unsaved.current = false;
      if (!native) window.removeEventListener("beforeunload", warn);
    };
  }, [changed, unsaved]);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) {
      if (!note.id)
        shell.current?.querySelector<HTMLInputElement>(".ks-title, .fb-title")?.focus();
      return;
    }
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    inline?.onVisit(note.id);
  }, [inline?.onVisit, note.id]);
  useLayoutEffect(() => {
    if (body.current && !panel) body.current.scrollTop = pageTop.current;
    if (panel)
      shell.current?.querySelector<HTMLButtonElement>(".ks-return")?.focus();
    shell.current
      ?.querySelector("nav [aria-current]")
      ?.scrollIntoView({ block: "nearest" });
    zoom(false);
  }, [index, panel]);
  const anchor=index===visit.page?visit.anchor:undefined;
  const location=useNoteLocation({body,page:index,anchor,term:position>=0?searchText:"",
    text:page?page.answer:text,layout:page?page.layout:doc.layout,
    question:page?page.question:doc.title+" "+question,
    hidden:!!panel||onBoard||editing,returning:visit.top!==undefined});
  function update(value: string, name: "question" | "answer", layout?: Layout) {
    setDoc({
      ...doc,
      pages: doc.pages.map((p, i) =>
        i === index
          ? {
              ...p,
              [name]: value,
              ...(name === "answer"
                ? {
                    layout: editedLayout(
                      value,
                      layout,
                      original.pages[i].answer,
                      original.pages[i].layout,
                    ),
                  }
                : {}),
            }
          : p,
      ),
    });
  }
  const connections = pageConnections(library, note.id, links, index);
  const linkedPages = useMemo(() => {
    const pages = new Set(library.inbound.get(note.id)?.keys());
    for (const link of links) {
      pages.add(link.from);
      if (link.noteId === note.id) pages.add(link.page);
    }
    return pages;
  }, [library, note.id, links]);
  const linkCount = connections.incoming.length + connections.outgoing.length;
  const pictureCount = doc.pages.filter((p) => p.picture || p.missing).length;
  function togglePicture(i: number) {
    hide((old) => (old.includes(i) ? old.filter((n) => n !== i) : [...old, i]));
  }
  function showPanel(value?: typeof panel) {
    if (!panel && body.current) pageTop.current = body.current.scrollTop;
    setPanel(panel === value ? undefined : value);
    zoom(false);
  }
  function jump(i: number) {
    setCanvasView(false);
    setPanel(undefined);
    pageTop.current = 0;
    if (index === i && body.current) body.current.scrollTop = 0;
    select(i);
  }
  async function navigate(to?: Visit) {
    const from = {
      id: note.id,
      page: index,
      query,
      matchedPages:visit.matchedPages,
      top: panel ? pageTop.current : body.current?.scrollTop,
      anchor,
    };
    if(auto){
      if(!await session.exit())return;
      if(note.id||changed)from.id=permanentId;
    }else if (!note.id || changed) {
      if (invalid) {
        setPanel(undefined);
        locateMissing();
        return;
      }
      if (
        !(await ask({
          title: "保存后切换页面？",
          message: "当前笔记和题图选择会保存在本机。取消后继续编辑。",
          action: "保存并跳转",
        }))
      )
        return;
      const saved = prepare();
      from.id = saved.id;
      commit(saved, true);
    }
    go(from, to);
  }
  async function cancel(closeReader = false) {
    if (panel && !closeReader) {
      showPanel();
      return;
    }
    if (large && !closeReader) {
      zoom(false);
      return;
    }
    if (changed && !(await confirmDiscardNote())) return;
    close();
  }
  function saveRules() {
    if (rulesChanged && onRules) {
      onRules(
        remember.length ? rememberRule(rules, remember, doc.section) : rules,
      );
    }
  }
  function commit(saved: Entry, stayOpen = false) {
    saveRules();
    save(saved, stayOpen);
  }
  function bookmark(page: number, point: DemoPoint) {
    setDoc(old => {
      const mirror = old.pages.length === 1 && !!note.question && [text, old.pages[0].answer].every(body => {
        const clip = parseBody(body).clips[point.slot];
        return clip && demoSource(clip.spec) === point.source;
      });
      return rememberDemo(old, page, point, mirror);
    });
  }
  function prepare(): Entry {
    const pages = doc.pages.map((p, i) => {
      const next = hidden.includes(i) ? { ...p, picture: undefined } : p;
      return p.demoProgress && p.answer !== original.pages[i]?.answer
        ? {...next, demoProgress: checkedProgress(p.answer, p.demoProgress)} : next;
    });
    return {
      ...note,
      id: permanentId,
      text: auto?text:text.trim(),
      question: question.trim() || undefined,
      document: {
        ...doc,
        ...(doc.demoProgress && text !== note.text ? {demoProgress: checkedProgress(text, doc.demoProgress)} : {}),
        ...(doc.board ? {board:{...doc.board,view:camera.current??doc.board.view,scroll:sourceTop.current}} : {}),
        assets: usedAssets(text, pages, assets),
        title: doc.title.trim() || "未命名笔记",
        section: sectionPath(doc.section),
        links: links.length ? (recovering?links.map(l=>l.noteId===inline?.recoveryOf?{...l,noteId:permanentId}:l):links) : undefined,
        pages,
      },
    };
  }
  const metadata = (
    <div className="kf-row" key={index}>
      <NoteMetadata
        showTags={note.id?inline?.showTags:undefined}
        doc={doc}
        index={index}
        text={text}
        question={question}
        change={changeMetadata}
      />
      {related.length > 0 && (
        <RelatedSuggestions
          items={related}
          index={index}
          add={(link) => setLinks((old) => addPageLink(old, note.id, link))}
        />
      )}
      {!page && (
        <FilingSettings
          doc={doc}
          filing={filing}
          move={move}
          rules={rules}
          omit={
            onRules &&
            ((excluded) => setRules(rules.filter((rule) => rule !== excluded)))
          }
          selected={remember}
          select={selectRule}
        />
      )}
    </div>
  );
  const sectionField = (
    <label>
      分区
      <input
        value={doc.section}
        title={doc.section}
        aria-label="分区"
        list="ks-section-options"
        maxLength={120}
        placeholder="未分类"
        onChange={(e) => move(e.target.value)}
      />
      <datalist id="ks-section-options">
        {sections.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <span className="ks-hint">
        {manual || sectionPath(doc.section) !== filing.section
          ? "用 / 分层，如 数学/高数"
          : filing.reason}
      </span>
    </label>
  );
  const direct:DirectEdit={
    pending,
    question:(page,value)=>setDoc(old=>({...old,pages:old.pages.map((p,i)=>i===page?{...p,question:value}:p)})),
    put:(page,s,layout)=>{
      if(page===-1){
        setText(s);
        setDoc(old=>({...old,layout:editedLayout(s,layout,originalText,original.layout)}));
      }else setDoc(old=>({...old,pages:old.pages.map((p,i)=>i===page?{...p,answer:s,
        layout:editedLayout(s,layout,original.pages[i].answer,original.pages[i].layout)}:p)}));
    }
  };
  const rescue=session.failed&&!invalid&&!loadingImage&&!typing;
  const content = (
    <EditHistory.Provider value={auto?session.actions:null}>
    <NoteEditing.Provider value={inline&&!panel&&!editing?direct:null}>
    <DemoNotebook.Provider value={{doc, remember: auto && !editing && !typing ? bookmark : undefined}}>
    <div className="ks-shell" ref={shell}>
      <div className="ks-top">
        {canGoBack && (
          <button
            onClick={() => void navigate()}
            title="返回上一页"
            aria-label="返回上一页"
          >
            <ArrowLeft />
            返回
          </button>
        )}
        {!inline && <NotebookPen />}
        {(!inline || !note.id || page || panel) && (
          <b className="ks-caption" title={doc.title}>
            {imported
              ? recovering?"草稿预览":"导入预览"
              : page || panel
                ? doc.title.trim() || "知时笔记"
                : inline
                  ? "新建笔记"
                  : "知时笔记"}
          </b>
        )}
        <span className="ks-day">{note.day}</span>
        {inline&&!editing&&!panel&&<small className="zs-direct-tip">点文字修改，选中排版</small>}
        {doc.localOnly && <small title="可加密同步，不参加七日复盘和知识库问答">摘录笔记</small>}
        {!auto && changed && <small>未保存</small>}
        <span className="spacer" />
        {inline&&!editing&&!panel&&<NoteTextTools key={String(onBoard)+index}
          checkSelection={canCheck ? checkSelection : undefined}
          shell={shell} text={text} layout={doc.layout} pages={doc.pages} put={direct.put}/>}
        {inline && <button className="fb-toggle" aria-label={onBoard?"切换到文档":"切换到画布"}
          title={onBoard?"阅读和编辑原文":"在画布上移动原文、书写便签和连线"}
          onClick={()=>{setPanel(undefined);edit(false);setCanvasView(!onBoard)}}>
          {onBoard?<><BookOpen/>文档</>:<><PanelsTopLeft/>画布</>}
        </button>}
        {inline?.filingService && doc.localOnly && !!note.id && !editing &&
          <RefileExcerpt disabled={changed} id={note.id} books={library.books} rules={rules} sections={sections} doc={doc} route={inline.filingService} apply={metadata=>{
            setManual(true); selectRule([]); setDoc({...doc,...metadata});
          }}/>}
        {inline &&
          note.source &&
          (inline.canOpen(note) ? (
            <button className="nb-source" onClick={() => inline.onSource(note)}>
              <MessageCircle />
              原对话
            </button>
          ) : (
            <small>原对话已失效</small>
          ))}
        {!!demos.length && (
          <button
            className="kn-demos"
            onClick={() => showPanel("demos")}
            aria-pressed={panel === "demos"}
            aria-label="交互演示"
            title="查看整篇笔记中的所有演示"
          >
            <CirclePlay />
            交互演示<small>{demos.length}</small>
          </button>
        )}
        {pictureCount > 0 && (
          <button
            onClick={() => showPanel("pictures")}
            aria-pressed={panel === "pictures"}
            aria-label="题图管理"
            title={
              "保留 " +
              included.length +
              " 张，待移除 " +
              hidden.length +
              " 张，缺失 " +
              missing +
              " 张"
            }
          >
            <Images />
            题图<small>{pictureCount}</small>
          </button>
        )}
        <button
          onClick={() => showPanel("links")}
          aria-pressed={panel === "links"}
          aria-label="页面引用"
          title="查看本页引用和引用本页的笔记"
        >
          <Link2 />
          引用{linkCount > 0 && <small>{linkCount}</small>}
        </button>
        <button
          onClick={() => {
            if (panel) showPanel();
            if(onBoard&&!text.trim()&&doc.pages.length)select(0);
            setCanvasView(false);
            edit(!editing);
          }}
          title="正文可直接点击修改。高级编辑可调整分栏、公式、图片和源码。"
          aria-pressed={editing}
        >
          {editing ? <BookOpen /> : <PenLine />}
          {editing ? "返回阅读" : inline?"高级编辑":"编辑"}
        </button>
        {note.id && (
          <button
            className="kn-delete"
            title="删除笔记"
            aria-label="删除笔记"
            onClick={() => remove(note, changed)}
          >
            <Trash2 />
            删除
          </button>
        )}
        {!inline && (
          <button
            onClick={() => void cancel(true)}
            title="关闭笔记"
            aria-label="关闭笔记"
          >
            <X />
          </button>
        )}
      </div>
      {onBoard ? <FreeBoard board={doc.board} camera={camera} sourceTop={sourceTop} find={searchText} title={doc.title}
        cacheId={auto&&(note.id||text.trim()||hasWriting(doc.board))?permanentId:undefined}
        rename={title=>setDoc(old=>({...old,title}))} text={text} pages={doc.pages}
        layout={doc.layout} assets={assets} hidden={hidden} busy={setLoadingImage}
        open={jump} change={board=>setDoc(old=>({...old,board}))}/> :
      <div className="ks-layout">
        {inline ? (
          <div className="kn-location">
            {sectionField}
            {doc.pages.length > 0 && (
              <select
                aria-label="笔记页"
                value={index}
                onChange={(e) => jump(Number(e.target.value))}
              >
                <option value={-1}>核心笔记</option>
                {doc.pages.map((p, i) => (
                  <option key={i} value={i}>
                    {entryName(i)}
                    {marked.has(i) ? " · ▶ 演示" : ""} ·{" "}
                    {p.question.slice(0, 60)}
                  </option>
                ))}
              </select>
            )}
          </div>
        ) : (
          <nav aria-label="笔记目录">
            {sectionField}
            <button
              aria-current={index === -1 ? "page" : undefined}
              onClick={() => jump(-1)}
            >
              <BookOpen />
              核心笔记
              {linkedPages.has(-1) && <Link2 aria-label="有关联页" />}
            </button>
            {doc.pages.length > 0 && (
              <small>{doc.localOnly ? "原文与摘录" : "原始问答"} · {doc.pages.length}</small>
            )}
            {doc.pages.map((p, i) => (
              <button
                key={i}
                aria-current={index === i ? "page" : undefined}
                title={p.question.slice(0, 160)}
                onClick={() => jump(i)}
              >
                <small>{String(i + 1).padStart(2, "0")}</small>
                <span>{p.question}</span>
                {linkedPages.has(i) && <Link2 aria-label="有关联页" />}
                {marked.has(i) && <CirclePlay aria-label="含交互演示" />}
                {p.picture && !hidden.includes(i) && <Image />}
              </button>
            ))}
          </nav>
        )}
        {panel === "links" && (
          <LinkPanel
            key={index}
            text={text}
            library={library}
            index={index}
            noteId={note.id}
            doc={doc}
            {...connections}
            add={(link) => setLinks((old) => addPageLink(old, note.id, link))}
            unlink={(link) =>
              setLinks((old) => old.filter((item) => item !== link))
            }
            open={(target, page, anchor) => void navigate({ id: target.id, page, anchor })}
            close={() => showPanel()}
          />
        )}
        {panel === "pictures" && (
          <PicturePanel
            doc={doc}
            hidden={hidden}
            toggle={togglePicture}
            jump={jump}
            close={() => showPanel()}
          />
        )}
        {panel === "repair" && (
          <div className="ks-paper ks-panel">
            <p className="ks-muted">
              仅补回下列 {recovered.length}{" "}
              个演示，不改动原有正文和问答。{auto?"恢复后自动保存，可按 Ctrl+Z 撤销。":"保存后写入笔记。"}
            </p>
            <DemoDeck
              demos={recovered}
              back={() => showPanel()}
              jump={jump}
              repair={restoreDemos}
            />
          </div>
        )}
        {panel === "demos" && (
          <div className="ks-paper ks-panel">
            <DemoDeck demos={demos} back={() => showPanel()} jump={jump} />
          </div>
        )}
        <div className="ks-paper" ref={body} hidden={!!panel}>
          {!!recovered.length && !changed && !editing && (
            <div className="ks-scope">
              <span>原对话中还有 {recovered.length} 个演示未收录。</span>
              <button onClick={() => showPanel("repair")}>预览并补回</button>
            </div>
          )}
          {imported && (
            <div className="ks-scope">
              <span>{recovering?"草稿预览":"导入预览"} · 保存后将新增一篇笔记，不会覆盖已有内容。</span>
            </div>
          )}
          {anchor&&!editing&&<div className="ks-scope no-location">
            {location.missing?"原段落已变化，已打开所在页。":"来自段落引用"}
            {!!location.total&&<button onClick={()=>location.focus(0)}>定位段落</button>}
          </div>}
          {hits.length > 0 && (
            <div className="ks-scope ks-find">
              <span role="status">
                {position >= 0
                  ? "匹配页 " + (position + 1) + " / " + hits.length
                  : "共 " + hits.length + " 个匹配页"}{" "}
                · 「{query}」
              </span>
              {!!location.total&&<div className="no-locate">
                <button aria-label="上一处命中" title="上一处命中"
                  onClick={()=>location.focus((location.at+location.total-1)%location.total)}><ChevronLeft/></button>
                <button title="定位到当前命中" onClick={()=>location.focus(location.at)}>
                  {location.at+1} / {location.total}{location.total===1000?"+":""} 处
                </button>
                <button aria-label="下一处命中" title="下一处命中"
                  onClick={()=>location.focus((location.at+1)%location.total)}><ChevronRight/></button>
              </div>}
              {position < 0 ? (
                <button type="button" onClick={() => jump(hits[0])}>
                  回到匹配页
                </button>
              ) : (
                hits.length > 1 && (
                  <>
                    <button
                      type="button"
                      title="上一个匹配页"
                      aria-label="上一个匹配页"
                      disabled={position === 0}
                      onClick={() => jump(hits[position - 1])}
                    >
                      <ChevronLeft />
                    </button>
                    <button
                      type="button"
                      title="下一个匹配页"
                      aria-label="下一个匹配页"
                      disabled={position === hits.length - 1}
                      onClick={() => jump(hits[position + 1])}
                    >
                      <ChevronRight />
                    </button>
                  </>
                )
              )}
            </div>
          )}
          {page ? (
            <>
              <small>
                {entryName(index)} / {page.excerpt ? excerptIndex.length : doc.pages.length}
                {page.excerpt && <button className="dx-return" onClick={() => jump(-1)}>返回核心笔记</button>}
                {index < omitted && (
                  <span className="ks-not-sent">
                    本次 AI 整理未带入这组问答
                  </span>
                )}
              </small>
              <QuestionPair index={index} question={<>
                {editing ? (
                  <textarea
                    className="ks-question"
                    aria-label="原题"
                    value={page.question}
                    onChange={(e) => update(e.target.value, "question")}
                  />
                ) : (
                  <h2><QuestionText index={index} value={page.question}/></h2>
                )}
                {metadata}
                {page.excerpt && <ExcerptInfo key={index} page={page}/>}
                {page.picture && (
                  <>
                    <label className="ks-picture">
                      <input
                        type="checkbox"
                        checked={!hidden.includes(index)}
                        onChange={() => togglePicture(index)}
                      />
                      保留这张原图
                    </label>
                    {!hidden.includes(index) && (
                      <button
                        className={large ? "ks-image large" : "ks-image"}
                        title={large ? "缩小" : "查看原图"}
                        onClick={() => zoom(!large)}
                      >
                        <img src={page.picture} alt="题目截图" />
                      </button>
                    )}
                  </>
                )}
                {page.missing && (
                  <p className="ks-muted">{page.excerpt ? "待补图" : "这次提问附过图片，原图已不可用。"}</p>
                )}
              </>}>
                {editing ? (
                  <NoteEditor
                    {...imageProps}
                    key={index}
                    label="解答"
                    value={page.answer}
                    layout={page.layout}
                    change={(value, layout) => update(value, "answer", layout)}
                  />
                ) : (
                  <div className="nb-markdown">
                    {panel !== "demos" && (
                      <NoteFlow part={index}
                        layout={page.layout}
                        key={index}
                        text={page.answer}
                        assets={assets}
                      />
                    )}
                  </div>
                )}
              </QuestionPair>
            </>
          ) : (
            <>
              {inline && !editing ? (
                <h2 className="kn-title"><LiveText value={doc.title} label="直接编辑标题" apply={title=>setDoc(old=>({...old,title:title.slice(0,120)}))}/></h2>
              ) : (
                <input
                  className="ks-title"
                  aria-label="笔记标题"
                  value={doc.title}
                  maxLength={120}
                  placeholder="填写标题"
                  onChange={(e) => setDoc({ ...doc, title: e.target.value })}
                />
              )}
              {metadata}
              {inline?.openBook&&sources(doc).map((ref,i)=><div key={i} style={{display:"flex",alignItems:"center",gap:6}}>
                <button type="button" className="ks-latest" style={{flex:1,minWidth:0}} onClick={()=>inline.openBook?.(ref)}>
                <b>回到资料原文</b><span>{ref.label||"第 "+ref.page+" 页"}{ref.area?" · 框选 "+(i+1):""}</span><ChevronRight/>
                </button>
                <button type="button" className="text" aria-label={"解除引用 "+(i+1)} onClick={async()=>{
                  if(await ask({title:"解除这条引用？",subject:ref.label||"第 "+ref.page+" 页",message:"保留笔记里的文字、题图和书架原件。",action:"解除引用"}))
                    setDoc(current=>({...current,bookRef:undefined,bookRefs:sources(current).filter((_,j)=>i!==j)}));
                }}>解除</button>
              </div>)}
              {followups && !outlineOnly && (
                <button type="button" className="ks-latest" onClick={() => jump(doc.pages.length - 1)}>
                  <MessageCircle/><b>最新追问</b><span>{doc.pages.at(-1)!.question}</span><ChevronRight/>
                </button>
              )}
              {inline && hasWriting(doc.board) && <div className="ks-scope"><span>画布中有 {doc.board!.cards.length} 张卡片、{doc.board!.lines.length} 处手绘或连线。</span><button onClick={()=>{edit(false);setCanvasView(true)}}>打开画布</button></div>}
              {(!doc.localOnly || editing) && (pictureSources.length > 0 || missing > 0) && (
                <div className="ks-originals">
                  {pictureSources.slice(0, 3).map(({ page, src }) => (
                    <button
                      key={page}
                      title={"查看问答 " + (page + 1) + " 的原图与解答"}
                      onClick={() => jump(page)}
                    >
                      <img src={src} alt={"问答 " + (page + 1) + " 原图"} />
                    </button>
                  ))}
                  <button onClick={() => showPanel("pictures")}>
                    {pictureSources.length > 0 && (
                      <>原题图 · {pictureSources.length} 张</>
                    )}
                    {missing > 0 && <>{missing} 张原图不可用</>}
                    <ChevronRight />
                  </button>
                </div>
              )}
              {omitted > 0 && (
                <div role="note" className="ks-scope">
                  <span>
                    对话较长，前 {omitted} 组原始问答未随本次 AI
                    整理请求发送，仍保留在左侧目录中。
                  </span>
                  <button type="button" onClick={() => jump(0)}>
                    查看原文
                  </button>
                </div>
              )}
              {editing ? (
                <>
                  <input
                    aria-label="自测问题"
                    placeholder="可选，填一个自测问题"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                  />
                  <NoteEditor
                    {...imageProps}
                    label="核心笔记正文"
                    value={text}
                    layout={doc.layout}
                    change={(s, layout) => {
                      setText(s);
                      setDoc((old) => ({
                        ...old,
                        layout: editedLayout(
                          s,
                          layout,
                          originalText,
                          original.layout,
                        ),
                      }));
                    }}
                    extras={extra}
                  />
                </>
              ) : (
                <div className="nb-markdown">
                  <ExcerptDeck doc={doc} jump={jump} question={question} active={!!doc.localOnly && !panel}>
                  {(query || inline) && question && (question === doc.pages[0]?.question && !query
                    ? <details className="ks-original-question">
                        <summary>原始提问　{question.slice(0,36)}{question.length > 36 ? "…" : ""}</summary>
                        <p>{question}</p>
                      </details>
                    : <p className="ks-self-test">自测问题 · {question}</p>)}
                  {outlineOnly && <div className="ks-rounds" aria-label="问答速览">
                    {doc.pages.map(({question,answer}, i) => {
                      const preview = roundPreview(question,answer);
                      return <button key={i} type="button" onClick={() => jump(i)}>
                        <b>{String(i+1).padStart(2,"0")}</b>
                        <span><strong>{preview.question}</strong><small>{preview.answer}</small></span>
                        <ChevronRight/>
                      </button>;
                    })}
                  </div>}
                  {!multiColumn && extra.length > 0 && panel !== "demos" && (
                    <DemoDeck demos={extra} jump={jump} />
                  )}
                  {auto&&!doc.pages.length&&(writingBody||!text.trim()) ? (
                    <textarea className="kn-blank" aria-label="直接编辑正文" placeholder="点这里开始写笔记…"
                      value={text} onFocus={()=>writeBody(true)} onBlur={()=>writeBody(false)}
                      onPaste={e=>{
                        const plain=e.clipboardData.getData("text/plain");
                        if(!text.trim()&&plain.includes("\t")){
                          const grid=pasteGrid(emptyGrid(1,1),0,0,plain);
                          if(grid){
                            e.preventDefault();
                            e.currentTarget.blur();
                            direct.put(-1,gridSource(grid));
                            return;
                          }
                        }
                        if(plain){e.preventDefault();document.execCommand("insertText",false,cleanPaste(plain))}
                      }}
                      onKeyDown={e=>{if(!imeKey(e.nativeEvent)&&e.key==="Enter"&&(e.ctrlKey||e.metaKey))e.currentTarget.blur()}}
                      onChange={e=>{setText(e.target.value);setDoc(old=>({...old,layout:undefined}))}}/>
                  ) : !outlineOnly && panel !== "demos" && (
                    <NoteFlow part={-1} layout={doc.layout} text={text} assets={assets}
                      excerpt={doc.localOnly ? excerptCitation : undefined} />
                  )}
                  {multiColumn && extra.length > 0 && panel !== "demos" && (
                    <DemoDeck demos={extra} jump={jump} />
                  )}
                  </ExcerptDeck>
                </div>
              )}
            </>
          )}
        </div>
      </div>}
      <div className="ks-foot">
        {(note.id||rescue) && (
          <button
            className="kn-export"
            title={rescue?"导出当前未保存的笔记，保留一份本机副本":changed ? (auto?"等待保存完成，或按 Ctrl+S":"请先保存修改") : "导出为 .zsn 文件"}
            disabled={changed&&!rescue}
            onClick={() => void exportNotebookFile(rescue?prepare():note)}
          >
            <Download />
            {rescue?"导出草稿":"导出"}
          </button>
        )}
        <small role="status">
          {onBoard && invalid==="核心笔记正文" ? "双击写便签，或切换到文档编辑正文" : auto&&!changed&&invalid==="核心笔记正文" ? "写下内容后自动保存" : loadingImage
            ? "正在处理图片…"
            : invalid
              ? "请补全" +
                (invalidPage ? "第 " + (incomplete + 1) + " 页的" : "") +
                invalid
              : noteStatus ? noteStatus+(doc.localOnly?" · 不参与复盘和知识库问答":"")
              : doc.localOnly
                ? "可加密同步 · 不参与七日复盘和知识库问答"
              : (syncEnabled !== undefined
                  ? (included.length ? "含 " + included.length + " 张题图 · " : "") +
                    (syncEnabled ? "保存后将同步到 GitHub" : "GitHub 同步已暂停")
                  : included.length
                    ? included.length + " 张截图将写入本机笔记和导出文件"
                    : "仅在本机保存") +
                (missing ? " · " + missing + " 张原图不可用" : "")}
        </small>
        {invalid && (!auto||changed) && (
          <button type="button" onClick={locateMissing}>
            去补全
          </button>
        )}
        <span className="spacer" />
        {auto ? <div className="kn-save-state">
          {session.safety&&<small className={session.safety.includes("失败")?"error":""}>{session.safety}</small>}
          <small role="status" className={session.failed?"error":""} title="立即保存 Ctrl+S">{session.status}</small>
          {!onBoard&&!editing&&<>
            <button aria-label="撤销" title="撤销 Ctrl+Z" disabled={!session.actions.canUndo} onMouseDown={e=>e.preventDefault()} onClick={()=>session.actions.step(false)}><Undo2/></button>
            <button aria-label="重做" title="重做 Ctrl+Y / Ctrl+Shift+Z" disabled={!session.actions.canRedo} onMouseDown={e=>e.preventDefault()} onClick={()=>session.actions.step(true)}><Redo2/></button>
          </>}
        </div> : <>
        {inline && (!note.id || changed || editing) && (
          <button onClick={() => void cancel(true)}>取消</button>
        )}
        <button
          className="primary"
          disabled={
            loadingImage || !!invalid || (!!inline && !!note.id && !changed)
          }
          onClick={() => {
            if (!invalid) commit(prepare());
          }}
        >
          <Check />
          {note.id ? "保存修改" : "保存笔记"}
        </button></>}
      </div>
    </div></DemoNotebook.Provider></NoteEditing.Provider></EditHistory.Provider>
  );
  if (inline) return <>
    <div className="ks-reader kn-reader">{content}</div>
    {canCheck && quote && <CrossNoteEvidence quote={quote} currentId={note.id}
      library={library} close={() => checkSelection("")} />}
  </>;
  return (
    <dialog
      className="ks-reader"
      aria-label="知时笔记"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        void cancel();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      {content}
    </dialog>
  );
}

function CrossNoteEvidence({ quote, currentId, library, close }: {
  quote: string; currentId: string; library: StudyLibrary; close: () => void;
}) {
  const dialog = useDialog();
  const [source, open] = useState<Locator>();
  const notes = useMemo(() => [...library.books.values()], [library]);
  const rows = useMemo(() => retrieve(notes, quote, {}, "hybrid", { currentId }), [notes, quote, currentId]);
  const active = source && rows.some(p => p.ref === source) && lookup(notes, source);
  return <>
    <dialog ref={dialog} className="zb-dialog np-evidence" aria-label="查其他笔记"
      data-search-ignore onCancel={e => { e.preventDefault(); close(); }}>
      <header>
        <BookOpen/><strong>查其他笔记</strong>
        <button className="zb-close" onClick={close}><ArrowLeft/>返回阅读</button>
      </header>
      <blockquote>{quote}</blockquote>
      <div className="zb-results">
        <small>仅在本机查找，排除当前篇和摘录笔记。{quote.length > 320 && "按所选内容的前 320 个字符检索。"}</small>
        {!rows.length && <div className="zb-blank" role="status">
          <strong>其他笔记中未找到直接依据</strong>
          <span>试试选中一个完整术语或公式。</span>
        </div>}
        {rows.map(p => <article key={p.ref.noteId}>
          <strong>{p.title}</strong>
          <small>{pageName(p.ref.page)} · {p.part}</small>
          <small className="zb-reason">{p.match === "related" ? "关联命中" : "关键词命中"} · {p.reason}</small>
          <p>{p.text}</p>
          <div><button onClick={() => open(p.ref)}>查看原文</button></div>
        </article>)}
      </div>
    </dialog>
    {active && <SourcePage result={active} close={() => open(undefined)} back="返回查证"/>}
  </>;
}
