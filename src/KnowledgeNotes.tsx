import { useMemo, useRef, useState, type RefObject } from "react";
import { BookOpen, Layers, NotebookPen, Plus, Search, X } from "lucide-react";
import { NoteDirectory, Quiz, Snippet } from "./Notebook";
import { StudyReader, confirmDiscardNote } from "./StudyReader";
import { noteMatches, parseNoteQuery } from "./noteSearch";
import { NoteFilters, ListPreview } from "./NoteFilters";
import {
  buildNoteTree,
  inSection,
  newKnowledgeNote,
  readableNote,
  sectionPath,
} from "./noteTree";
import type { Entry } from "./model";
import "./knowledgeNotes.css";

type Props = {
  rules?: import("./noteFiling").FilingRule[];
  onRules?: (rules: import("./noteFiling").FilingRule[]) => void;
  notes: Entry[];
  today: string;
  hideDirectory: boolean;
  unsaved: RefObject<boolean>;
  save: (entry: Entry) => void;
  remove: (entry: Entry) => Promise<boolean>;
  onSource: (entry: Entry) => void;
  canOpen: (entry: Entry) => boolean;
};

export function KnowledgeNotes({
  rules,
  onRules,
  notes,
  today,
  hideDirectory,
  unsaved,
  save,
  remove,
  onSource,
  canOpen,
}: Props) {
  const tree = useMemo(() => buildNoteTree(notes), [notes]);
  const [scope, setScope] = useState<string | null>(null);
  const [term, search] = useState("");
  const [quiz, start] = useState<Entry[] | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const needle = term.trim().replace(/\s+/g, " ");
  const entries = useMemo(
    () => notes.filter((n) => n.kind === "知识笔记"),
    [notes],
  );
  const inScope = useMemo(
    () =>
      entries.filter((n) => inSection(sectionPath(n.document?.section), scope)),
    [entries, scope],
  );
  const query = useMemo(() => parseNoteQuery(needle), [needle]);
  const matches = useMemo(
    () =>
      !needle
        ? inScope
        : inScope.filter((n) => !noteMatches(n, query).next().done),
    [inScope, needle, query],
  );
  const cards = useMemo(
    () => matches.filter((n) => n.question?.trim() && n.text.trim()),
    [matches],
  );

  // 编辑器只在明确选中、保存或放弃时重置。筛选列表不影响正在编辑的草稿。
  const [reader, setReader] = useState(() => ({
    entry: entries[0] as Entry | undefined,
    query: "",
    revision: 0,
  }));
  const [active, setActive] = useState(reader.entry?.id ?? "");
  const current = useMemo(
    () => reader.entry && readableNote(reader.entry),
    [reader.entry],
  );
  function open(entry?: Entry, query = "") {
    setReader((old) => ({ entry, query, revision: old.revision + 1 }));
  }
  async function switchTo(entry: Entry) {
    if (entry.id === active && reader.query === needle) return;
    if (unsaved.current && !(await confirmDiscardNote())) return;
    open(entry, needle);
  }
  async function create() {
    if (unsaved.current && !(await confirmDiscardNote())) return;
    search("");
    open(newKnowledgeNote(today, scope));
  }
  async function selectScope(path: string | null) {
    if (path === scope && !term) return;
    if (unsaved.current && !(await confirmDiscardNote())) return;
    setScope(path);
    list.current?.scrollTo(0, 0);
    const next = entries.find(
      (n) =>
        inSection(sectionPath(n.document?.section), path) &&
        (!needle || !noteMatches(n, query).next().done),
    );
    if (next || !needle) open(next, needle);
  }
  function commit(n: Entry, navigating = false) {
    save(n);
    if (!inSection(sectionPath(n.document?.section), scope)) setScope(null);
    if (needle && noteMatches(n, query).next().done) search("");
    list.current?.scrollTo(0, 0);
    if (!navigating) open(n);
  }
  async function deleteEntry(n: Entry) {
    if (!(await remove(n))) return;
    const next = matches.find((item) => item.id !== n.id);
    if (!next) {
      search("");
      setScope(null);
    }
    open(next ?? entries.find((item) => item.id !== n.id));
  }
  function cancel() {
    const saved = entries.find((n) => n.id === active);
    open(saved ?? matches[0], saved ? reader.query : needle);
  }
  return (
    <div className="kn-workspace" data-folded={hideDirectory}>
      {!hideDirectory && (
        <div className="kn-directory">
          <h2>
            <BookOpen />
            笔记本
          </h2>
          <NoteDirectory
            tree={tree}
            hidden={false}
            selected={scope}
            select={selectScope}
          />
          {!tree.total && <p>保存笔记后，分区会显示在这里。</p>}
        </div>
      )}
      <div className="kn-list">
        <div className="kn-list-head">
          <button className="primary" onClick={create}>
            <Plus />
            新建笔记
          </button>
          <label className="nb-search">
            <Search />
            <input
              type="search"
              aria-label="搜索笔记"
              placeholder="搜索笔记或 #标签"
              value={term}
              onChange={(e) => {
                search(e.target.value);
                list.current?.scrollTo(0, 0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") search("");
                if (e.key === "Enter" && matches.length)
                  void switchTo(matches[0]);
              }}
            />
          </label>
          <NoteFilters
            compact
            term={term}
            notes={inScope}
            search={(value) => {
              search(value);
              list.current?.scrollTo(0, 0);
            }}
          />
          <div className="kn-summary">
            <span title={scope ?? "全部笔记"}>
              {scope === null ? "全部笔记" : scope || "未分类"}
            </span>
            <small>{matches.length} 篇</small>
            {scope !== null && (
              <button
                aria-label="返回全部笔记"
                onClick={() => selectScope(null)}
              >
                <X />
              </button>
            )}
          </div>
        </div>
        <div className="kn-entries" ref={list} aria-label="笔记列表">
          {matches.map((n) => (
            <button
              className="kn-row"
              key={n.id}
              aria-current={n.id === active ? "true" : undefined}
              onClick={() => switchTo(n)}
            >
              <b>{n.document?.title || readableNote(n).document.title}</b>
              <ListPreview note={n} term={needle} />
              <span className="kn-abstract">
                <Snippet
                  text={n.text
                    .slice(0, 1200)
                    .replace(/(?:~{3}|`{3})zhishi-steps[\s\S]*/, "交互演示")}
                  needle={
                    n.text.toLowerCase().includes(query.text.toLowerCase())
                      ? query.text.toLowerCase()
                      : ""
                  }
                />
              </span>
              <small>
                <time>{n.day}</time>
                <span>{sectionPath(n.document?.section) || "未分类"}</span>
              </small>
            </button>
          ))}
          {!matches.length && (
            <div className="nb-empty">
              {needle ? (
                <>
                  没有匹配的笔记
                  <button onClick={() => search("")}>清除搜索</button>
                </>
              ) : (
                "还没有笔记"
              )}
            </div>
          )}
        </div>
        {!!cards.length && (
          <button
            className="nb-start"
            aria-label="开始自测"
            onClick={() => start(cards)}
          >
            <Layers />
            开始自测<span>{cards.length}</span>
          </button>
        )}
      </div>
      {current ? (
        <StudyReader
          rules={rules}
          onRules={onRules}
          key={reader.revision}
          notes={notes}
          note={current}
          unsaved={unsaved}
          query={reader.query}
          inline={{ onVisit: setActive, onSource, canOpen }}
          close={cancel}
          save={commit}
          remove={deleteEntry}
        />
      ) : (
        <div className="kn-welcome">
          <NotebookPen />
          <h2>写下第一篇笔记</h2>
          <p>可以直接记录想法，也可以从知识问答中保存回答。</p>
          <button onClick={create}>
            <Plus />
            开始写笔记
          </button>
        </div>
      )}
      {quiz && <Quiz cards={quiz} close={() => start(null)} />}
    </div>
  );
}
