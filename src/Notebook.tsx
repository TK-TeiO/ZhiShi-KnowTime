import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import {imeKey} from "./noteKeys";
import { NoteFlow } from "./NoteFlow";
import {
  buildNoteTree,
  inSection,
  sectionPath,
  type NoteBranch,
} from "./noteTree";
import { noteMatches, parseNoteQuery } from "./noteSearch";
import { NoteFilters, NoteChips, ListPreview } from "./NoteFilters";
import {
  Book,
  Check,
  ChevronDown,
  CircleCheck,
  Folder,
  Inbox,
  Layers,
  LibraryBig,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  RotateCcw,
  Search,
  Undo2,
  X,
} from "lucide-react";
import type { Entry } from "./model";
import { diagramAbstract } from "./chatReading";
import "./notebook.css";

type Props = {
  notes: Entry[];
  day: string;
  mode: number;
  pick: (mode: number) => void;
  journal: (note: Entry, query?: string) => void;
  onSource: (note: Entry) => void;
  canOpen: (note: Entry) => boolean;
};
const knowledge = "知识笔记";
const scopes = ["当天", "全部记录", knowledge];
const kinds = ["每日总结", "每周总结", "随手记", knowledge];

const NoteText = memo(function NoteText({
  text,
  assets,
  layout,
}: {
  layout?: import("./noteLayout").Layout;
  text: string;
  assets?: import("./richBlocks").Assets;
}) {
  return (
    <div className="nb-markdown">
      <NoteFlow layout={layout} text={text} assets={assets} />
    </div>
  );
});

export const Snippet = memo(function Snippet({
  text,
  needle,
}: {
  text: string;
  needle: string;
}) {
  const raw = text.replace(/\s+/g, " ").trim();
  // 折叠时只显示正文，搜索到链接地址或标记本身时保留命中位置。
  const plain = diagramAbstract(text)
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/\*\*|~~|\x60/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const value =
    plain && (!needle || plain.toLowerCase().includes(needle)) ? plain : raw;
  const i = needle ? value.toLowerCase().indexOf(needle) : -1;
  if (i < 0)
    return (
      <>
        {value.slice(0, 156)}
        {value.length > 156 ? "…" : ""}
      </>
    );
  const start = Math.max(i - 25, 0),
    end = i + needle.length;
  return (
    <>
      {start > 0 && "…"}
      {value.slice(start, i)}
      <mark>{value.slice(i, end)}</mark>
      {value.slice(end, end + 110)}
      {value.length > end + 110 && "…"}
    </>
  );
});

function NoteItem({
  filterTag,
  note,
  needle,
  journal,
  onSource,
  canOpen,
}: Pick<Props, "journal" | "onSource" | "canOpen"> & {
  note: Entry;
  needle: string;
  filterTag: (term: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const question = note.question?.trim();
  const doc = note.document;
  const path = doc && (sectionPath(doc.section) || "未分类");
  const long =
    !!question ||
    note.text.length > 200 ||
    note.text.trim().split("\n").length > 4;
  return (
    <article className="nb-item">
      <div className="nb-meta">
        <span className="nb-kind">{note.kind}</span>
        <time dateTime={note.day}>{note.day}</time>
        <span className="spacer" />
        {note.source &&
          (canOpen(note) ? (
            <button className="nb-source" onClick={() => onSource(note)}>
              <MessageCircle />
              原对话
            </button>
          ) : (
            <small className="nb-missing">原对话已失效</small>
          ))}
        <button onClick={() => journal(note, needle)}>
          <PenLine />
          {doc ? "打开笔记" : "编辑"}
        </button>
      </div>
      {doc && (
        <button className="ks-open" onClick={() => journal(note, needle)}>
          <span title={path}>{path}</span>
          <b title={doc.title}>{doc.title}</b>
          <small>
            {doc.pages.length} 组问答 ·{" "}
            {doc.pages.filter((p) => p.picture).length} 张原图
          </small>
        </button>
      )}
      {doc && needle && <ListPreview note={note} term={needle} onlyPage />}
      {doc && <NoteChips note={note} term={needle} search={filterTag} />}
      {!doc && long && (
        <button
          className="nb-expand"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span>
            {question ? (
              open ? (
                question
              ) : (
                <Snippet text={question} needle={needle} />
              )
            ) : open ? (
              "收起正文"
            ) : (
              <Snippet text={note.text} needle={needle} />
            )}
          </span>
          <ChevronDown />
        </button>
      )}
      {doc ? null : long && !open ? (
        <button className="nb-snippet" onClick={() => setOpen(true)}>
          {question && (
            <span>
              <Snippet text={note.text} needle={needle} />
            </span>
          )}
          <b>{question ? "展开答案" : "展开全文"}</b>
        </button>
      ) : (
        <NoteText
          layout={note.document?.layout}
          text={note.text}
          assets={note.document?.assets}
        />
      )}
    </article>
  );
}

export function Quiz({ cards, close }: { cards: Entry[]; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const [deck, setDeck] = useState(cards);
  const [index, setIndex] = useState(0);
  const [shown, reveal] = useState(false);
  const [missed, setMissed] = useState<Entry[]>([]);
  const [round, setRound] = useState(1);
  const card = deck[index];
  useLayoutEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
    action.current?.focus({ preventScroll: true });
  }, [index, round]);
  useLayoutEffect(() => {
    if (shown && answer.current && scroll.current) {
      const zone = scroll.current;
      const bounds = answer.current.getBoundingClientRect();
      const area = zone.getBoundingClientRect();
      if (bounds.top > area.bottom - 50)
        zone.scrollTop += bounds.top - area.top - 20;
      answer.current.focus({ preventScroll: true });
    }
  }, [shown, index]);
  function rate(retry: boolean) {
    if (retry) setMissed((entries) => [...entries, card]);
    reveal(false);
    setIndex(index + 1);
  }
  function undoRating() {
    if (!index) return;
    // A replay has its own deck. Only remove a retry for the card being undone.
    if (missed.at(-1) === deck[index - 1]) setMissed(missed.slice(0, -1));
    setIndex(index - 1);
    reveal(true);
  }
  function repeat() {
    setDeck(missed.length ? missed : cards);
    setMissed([]);
    setIndex(0);
    setRound(round + 1);
  }
  return (
    <dialog
      className="nb-quiz"
      ref={modal}
      aria-label="知识自测"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
        if (
          e.defaultPrevented ||
          imeKey(e.nativeEvent) ||
          e.altKey ||
          e.shiftKey
        )
          return;
        if (e.ctrlKey || e.metaKey) {
          if (index && e.key.toLowerCase() === "z") {
            e.preventDefault();
            if (!e.repeat) undoRating();
          }
        } else if (card && shown && (e.key === "1" || e.key === "2")) {
          e.preventDefault();
          if (!e.repeat) rate(e.key === "1");
        }
      }}
    >
      <div className="nb-sheet">
        <div className="nb-bar">
          <h2>
            <Layers />
            知识自测
          </h2>
          {index > 0 && (
            <button
              className="nb-undo"
              title="撤回上一题的判断（Ctrl + Z）"
              aria-keyshortcuts="Control+z"
              onClick={undoRating}
            >
              <Undo2 /> 撤回上一题
            </button>
          )}
          <small>第 {round} 轮</small>
          <button aria-label="关闭自测" onClick={close}>
            <X />
          </button>
        </div>
        <progress max={deck.length} value={index} aria-label="本轮已完成" />
        <div className="nb-scroll" ref={scroll}>
          {card ? (
            <div key={card.id}>
              <small aria-live="polite">
                第 {index + 1} / {deck.length} 题　·　{card.day}
              </small>
              <h3 className="nb-question">{card.question}</h3>
              {shown ? (
                <div className="nb-answer" tabIndex={-1} ref={answer}>
                  <NoteText
                    layout={card.document?.layout}
                    text={card.text}
                    assets={card.document?.assets}
                  />
                </div>
              ) : (
                <p>先自己回想一下，再对照笔记。</p>
              )}
            </div>
          ) : (
            <div className="nb-finished" role="status">
              <CircleCheck />
              <h3>本轮完成</h3>
              <p>
                {deck.length} 题中，已掌握 {deck.length - missed.length}{" "}
                题，还有 {missed.length} 题待练。
              </p>
            </div>
          )}
        </div>
        <div className="nb-controls">
          <small>
            {card ? "标记再练 " + missed.length + " 题" : "本次结果不写入记录"}
          </small>
          <div>
            {card ? (
              shown ? (
                <>
                  <button
                    className="nb-again"
                    aria-keyshortcuts="1"
                    onClick={() => rate(true)}
                  >
                    <RotateCcw />
                    再练<kbd aria-hidden="true">1</kbd>
                  </button>
                  <button
                    className="primary"
                    aria-keyshortcuts="2"
                    onClick={() => rate(false)}
                  >
                    <Check />
                    会了<kbd aria-hidden="true">2</kbd>
                  </button>
                </>
              ) : (
                <button
                  className="primary"
                  ref={action}
                  onClick={() => reveal(true)}
                >
                  查看答案
                </button>
              )
            ) : (
              <>
                <button onClick={close}>结束自测</button>
                <button className="primary" ref={action} onClick={repeat}>
                  <RotateCcw />
                  {missed.length ? "重练错题" : "再测一次"}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}

export const NoteDirectory = memo(function NoteDirectory({
  tree,
  hidden,
  selected,
  select,
}: {
  tree: ReturnType<typeof buildNoteTree>;
  hidden: boolean;
  selected: string | null;
  select: (path: string | null) => void;
}) {
  const [folded, setFolded] = useState(new Set<string>());
  function toggle(path: string) {
    const next = new Set(folded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setFolded(next);
  }
  function branches(nodes: NoteBranch[], depth: number): React.ReactNode {
    return nodes.map(({ path, name, count, children }) => {
      const expanded = !folded.has(path);
      const Icon = !path ? Inbox : depth ? Folder : Book;
      return (
        <li key={path}>
          <div
            className="nb-branch"
            style={{ paddingLeft: Math.min(depth, 4) * 14 }}
          >
            {children.length > 0 && (
              <button
                className="nb-fold"
                aria-expanded={expanded}
                aria-label={(expanded ? "收起" : "展开") + path}
                onClick={() => toggle(path)}
              >
                <ChevronDown />
              </button>
            )}
            <button
              className="nb-path"
              title={path || "未分类"}
              aria-label={(path || "未分类") + "，共 " + count + " 条"}
              aria-pressed={selected === path}
              onClick={() => select(path)}
            >
              <Icon />
              <span>{name}</span>
              <small>{count}</small>
            </button>
          </div>
          {expanded && children.length > 0 && (
            <ul>{branches(children, depth + 1)}</ul>
          )}
        </li>
      );
    });
  }
  return (
    <nav className="nb-tree" aria-label="笔记分区" hidden={hidden}>
      <button
        className="nb-path"
        aria-pressed={selected === null}
        onClick={() => select(null)}
      >
        <LibraryBig />
        <span>全部笔记</span>
        <small>{tree.total}</small>
      </button>
      <ul>{branches(tree.roots, 0)}</ul>
    </nav>
  );
});

export function Notebook({
  notes,
  day,
  mode,
  pick,
  journal,
  onSource,
  canOpen,
}: Props) {
  const [term, search] = useState("");
  const [kind, filter] = useState("");
  const [quiz, start] = useState<Entry[] | null>(null);
  const needle = term.trim().replace(/\s+/g, " ").toLowerCase();
  const type = mode === 2 ? knowledge : kind;
  const query = useMemo(() => parseNoteQuery(needle), [needle]);
  const [section, group] = useState<string | null>(null);
  const [directory, showDirectory] = useState(true);
  const tree = useMemo(() => buildNoteTree(notes), [notes]);
  const hasTree = mode === 2 && tree.total > 0;
  const branch =
    mode === 2 && section !== null ? tree.byPath.get(section) : null;
  // 该分区最后一篇笔记移走或被删除后，立即回到全部笔记。
  useLayoutEffect(() => {
    if (mode === 2 && section !== null && !branch) {
      group(null);
      search("");
    }
  }, [mode, section, branch]);
  const range = useMemo(
    () =>
      notes.filter((n) => {
        if (mode === 0 && n.day !== day) return false;
        if (type && n.kind !== type) return false;
        return (
          !branch || inSection(sectionPath(n.document?.section), branch.path)
        );
      }),
    [notes, day, mode, type, branch],
  );
  const matches = useMemo(
    () =>
      needle ? range.filter((n) => !noteMatches(n, query).next().done) : range,
    [range, needle, query],
  );
  const cards = useMemo(
    () =>
      matches.filter(
        (n) => n.kind === knowledge && n.question?.trim() && n.text.trim(),
      ),
    [matches],
  );
  const showCount = type === knowledge || !!needle || !!kind;
  return (
    <div className="nb-book">
      <div className="nb-toolbar">
        <div className="nb-tabs" role="group" aria-label="笔记范围">
          {scopes.map((name, i) => (
            <button
              key={name}
              aria-pressed={mode === i}
              onClick={() => {
                pick(i);
                filter("");
              }}
            >
              {name}
            </button>
          ))}
        </div>
        {hasTree && (
          <button
            className="nb-directory"
            onClick={() => showDirectory(!directory)}
            aria-expanded={directory}
            title={directory ? "收起笔记目录" : "展开笔记目录"}
          >
            {directory ? <PanelLeftClose /> : <PanelLeftOpen />}
            目录
          </button>
        )}
        <div className="nb-search">
          <Search />
          <input
            type="search"
            aria-label="搜索笔记"
            placeholder="搜索问题、正文、日期或 #标签"
            value={term}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (!imeKey(e.nativeEvent) && e.key === "Escape") search("");
            }}
          />
        </div>
        {mode !== 2 && (
          <select
            aria-label="记录类型"
            value={kind}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="">全部类型</option>
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        )}
        {!!cards.length && (
          <button
            className="nb-start"
            aria-label="开始自测"
            title={"自测当前结果中的 " + cards.length + " 条问答笔记"}
            onClick={() => start(cards)}
          >
            <Layers />
            开始自测 <span>{cards.length}</span>
          </button>
        )}
      </div>
      {type === knowledge && (
        <NoteFilters term={term} notes={range} search={search} />
      )}
      <div className={hasTree && directory ? "nb-library" : undefined}>
        {hasTree && (
          <NoteDirectory
            tree={tree}
            hidden={!directory}
            selected={section}
            select={group}
          />
        )}
        <div className="nb-list">
          {(branch || (matches.length > 0 && showCount)) && (
            <div className="nb-count" role="status">
              {branch && (
                <button
                  title="返回全部笔记"
                  onClick={() => group(null)}
                  className="nb-scope"
                >
                  <span title={branch.path || branch.name}>
                    {branch.path || branch.name}
                  </span>
                  {branch.children.length > 0 && <small>含子分区</small>}
                  <X />
                </button>
              )}
              共 {matches.length} 条
              {type === knowledge &&
                matches.length > 0 &&
                !cards.length &&
                "　编辑知识笔记并补充问题后即可自测。"}
            </div>
          )}
          {matches.length ? (
            matches.map((note) => (
              <NoteItem
                filterTag={search}
                key={note.id}
                note={note}
                needle={needle}
                journal={journal}
                onSource={onSource}
                canOpen={canOpen}
              />
            ))
          ) : (
            <div className="nb-empty" role="status">
              {needle || kind || branch ? (
                <>
                  没有匹配的记录。
                  <button
                    onClick={() => {
                      search("");
                      filter("");
                      group(null);
                    }}
                  >
                    清除筛选
                  </button>
                </>
              ) : mode === 2 ? (
                "在顶部「知识笔记」新建，或在知识问答中将回答存为笔记。"
              ) : mode === 0 ? (
                "当天还没有手记，可以写下一点收获。"
              ) : (
                "还没有记录。写下今天完成的事，或一个没想通的问题。"
              )}
            </div>
          )}
        </div>
      </div>
      {quiz && <Quiz cards={quiz} close={() => start(null)} />}
    </div>
  );
}
