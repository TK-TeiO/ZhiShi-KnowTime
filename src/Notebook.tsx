import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StudyContent } from "./StudyContent";
import { pageMatches } from "./studyPages";
import {
  Check,
  ChevronDown,
  CircleCheck,
  Layers,
  MessageCircle,
  PenLine,
  RotateCcw,
  Search,
  Undo2,
  X,
} from "lucide-react";
import type { Entry } from "./model";
import "./notebook.css";

type Props = {
  notes: Entry[];
  day: string;
  mode: number;
  pick: (mode: number) => void;
  journal: (note: Entry) => void;
  onSource: (note: Entry) => void;
  canOpen: (note: Entry) => boolean;
};
const knowledge = "知识笔记";
const scopes = ["当天", "全部记录", knowledge];
const kinds = ["每日总结", "每周总结", "随手记", knowledge];

const NoteText = memo(function NoteText({ text }: { text: string }) {
  return (
    <div className="nb-markdown">
      <StudyContent text={text} />
    </div>
  );
});

const Snippet = memo(function Snippet({
  text,
  needle,
}: {
  text: string;
  needle: string;
}) {
  const raw = text.replace(/\s+/g, " ").trim();
  // 折叠时只显示正文，搜索到链接地址或标记本身时保留命中位置。
  const plain = text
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
  note,
  needle,
  journal,
  onSource,
  canOpen,
}: Pick<Props, "journal" | "onSource" | "canOpen"> & {
  note: Entry;
  needle: string;
}) {
  const [open, setOpen] = useState(false);
  const question = note.question?.trim();
  const doc = note.document;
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
        <button onClick={() => journal(note)}>
          <PenLine />
          {doc ? "打开笔记" : "编辑"}
        </button>
      </div>
      {doc && (
        <button className="ks-open" onClick={() => journal(note)}>
          <span>{doc.section}</span>
          <b>{doc.title}</b>
          <small>
            {doc.pages.length} 组问答 ·{" "}
            {doc.pages.filter((p) => p.picture).length} 张原图
          </small>
        </button>
      )}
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
        <NoteText text={note.text} />
      )}
    </article>
  );
}

function Quiz({ cards, close }: { cards: Entry[]; close: () => void }) {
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
          e.nativeEvent.isComposing ||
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
                  <NoteText text={card.text} />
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
  const [section, group] = useState("");
  const sections = useMemo(
    () =>
      Array.from(
        new Set(notes.flatMap((n) => (n.document ? [n.document.section] : []))),
      ),
    [notes],
  );
  const matches = useMemo(
    () =>
      notes.filter((n) => {
        if (mode === 0 && n.day !== day) return false;
        if (type && n.kind !== type) return false;
        if (mode === 2 && section && n.document?.section !== section)
          return false;
        if (!needle) return true;
        return (
          pageMatches(n.document, needle) ||
          [n.day, n.question, n.text].some((value) =>
            value?.replace(/\s+/g, " ").toLowerCase().includes(needle),
          )
        );
      }),
    [notes, day, mode, type, needle, section],
  );
  const cards = useMemo(
    () =>
      matches.filter(
        (n) => n.kind === knowledge && n.question?.trim() && n.text.trim(),
      ),
    [matches],
  );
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
        <div className="nb-search">
          <Search />
          <input
            type="search"
            aria-label="搜索笔记"
            placeholder="搜索问题、正文或日期"
            value={term}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") search("");
            }}
          />
        </div>
        {mode === 2 && !!sections.length && (
          <select
            aria-label="笔记分区"
            value={section}
            onChange={(e) => group(e.target.value)}
          >
            <option value="">所有分区</option>
            {sections.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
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
      {matches.length ? (
        <div className="nb-list">
          {(type === knowledge || needle || kind) && (
            <div className="nb-count" role="status">
              共 {matches.length} 条
              {type === knowledge &&
                !cards.length &&
                "　编辑知识笔记并补充问题后即可自测。"}
            </div>
          )}
          {matches.map((note) => (
            <NoteItem
              key={note.id}
              note={note}
              needle={needle}
              journal={journal}
              onSource={onSource}
              canOpen={canOpen}
            />
          ))}
        </div>
      ) : (
        <div className="nb-empty" role="status">
          {needle || kind || (mode === 2 && section) ? (
            <>
              没有匹配的记录。
              <button
                onClick={() => {
                  search("");
                  filter("");
                  group("");
                }}
              >
                清除筛选
              </button>
            </>
          ) : mode === 2 ? (
            "在知识问答中将回答存为笔记，即可在这里回顾和自测。"
          ) : mode === 0 ? (
            "当天还没有手记，可以写下一点收获。"
          ) : (
            "还没有记录。写下今天完成的事，或一个没想通的问题。"
          )}
        </div>
      )}
      {quiz && <Quiz cards={quiz} close={() => start(null)} />}
    </div>
  );
}
