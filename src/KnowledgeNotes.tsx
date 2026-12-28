import type {LeaveNote,WriteNote} from "./useNoteSession";
import { localOnly } from "./excerpts.ts";
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { GitHubNotes, type useGitHubNotes } from "./GitHubNotes";
import { ImportNote, NoteItem, UndoNote } from "./NoteFiles";
import { notePreview } from "./noteFormat";
import {
  CirclePlay,
  BookOpen,
  Layers,
  NotebookPen,
  Network,
  Plus,
  Search,
  X,
} from "lucide-react";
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
import { SectionMap } from "./NoteMap";
import { mapKey, type MapBook, type SectionLayout } from "./sectionMap";

type Props = {
  maps?: MapBook;
  onMap:(key:string, map:SectionLayout)=>void;
  filingService?: import("./CollectionFiling").FilingService;
  initialId?: string;
  github: ReturnType<typeof useGitHubNotes>;
  rules?: import("./noteFiling").FilingRule[];
  onRules?: (rules: import("./noteFiling").FilingRule[]) => void;
  chat: import("./conversations").ChatBook;
  notes: Entry[];
  today: string;
  hideDirectory: boolean;
  leave: LeaveNote;
  writeNote: WriteNote;
  unsaved: RefObject<boolean>;
  save: (entry: Entry) => void;
  remove: (entry: Entry, dirty?: boolean) => Promise<boolean>;
  onSource: (entry: Entry) => void;
  canOpen: (entry: Entry) => boolean;
};

export function KnowledgeNotes({
  maps, onMap,
  filingService,
  initialId,
  github,
  chat,
  rules,
  onRules,
  notes,
  today,
  hideDirectory,
  unsaved, leave, writeNote,
  save,
  remove,
  onSource,
  canOpen,
}: Props) {
  const tree = useMemo(() => buildNoteTree(notes), [notes]);
  const [scope, setScope] = useState<string | null>(null);
  const [mapping,showMap]=useState(false);
  const views=useRef(new Map<string,import("./noteBoard").Camera>());
  const key=mapKey(scope);
  const [term, search] = useState("");
  const [quiz, start] = useState<Entry[] | null>(null);
  const [deleted, setDeleted] = useState<Entry>();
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
    entry: entries.find(n => n.id === initialId) ?? entries[0] as Entry | undefined,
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
  const applied = useRef(github.refresh);
  useLayoutEffect(() => {
    if (applied.current === github.refresh) return;
    applied.current = github.refresh;
    if (unsaved.current || (reader.entry && !active)) return;
    const incoming = entries.find((n) => n.id === active);
    if (!incoming || incoming !== reader.entry) {
      const next = incoming ?? matches[0];
      setActive(next?.id ?? "");
      open(next, reader.query);
    }
  }, [github.refresh]);
  const leaveCurrent=()=>leave.current?.() ?? confirmDiscardNote();
  async function switchTo(entry: Entry) {
    if (!mapping && entry.id === active && reader.query === needle) return;
    if (unsaved.current && !(await leaveCurrent())) return;
    showMap(false);
    open(entry, needle);
  }
  async function create() {
    if (unsaved.current && !(await leaveCurrent())) return;
    search("");
    showMap(false);
    open(newKnowledgeNote(today, scope));
  }
  async function selectScope(path: string | null) {
    if (path === scope && !term) return;
    if (unsaved.current && !(await leaveCurrent())) return;
    setScope(path);
    list.current?.scrollTo(0, 0);
    const next = entries.find(
      (n) =>
        inSection(sectionPath(n.document?.section), path) &&
        (!needle || !noteMatches(n, query).next().done),
    );
    if (next || !needle || mapping) open(next, needle);
  }
  function commit(n: Entry, navigating = false) {
    save(n);
    if (!inSection(sectionPath(n.document?.section), scope)) setScope(null);
    if (needle && noteMatches(n, query).next().done) search("");
    list.current?.scrollTo(0, 0);
    if (!navigating) open(n);
  }
  async function importDraft(n: Entry) {
    if (unsaved.current && !(await leaveCurrent())) return;
    showMap(false);
    open(n);
  }
  async function deleteEntry(n: Entry) {
    if (!(await remove(n, active === n.id && unsaved.current))) return;
    setDeleted(n);
    if (mapping) {if (active===n.id) setActive('');return}
    if (active !== n.id) return;
    const pos = matches.findIndex((item) => item.id === n.id);
    const next = pos < 0 ? matches[0] : (matches[pos + 1] ?? matches[pos - 1]);
    if (!next) {
      search("");
      setScope(null);
    }
    open(next ?? entries.find((item) => item.id !== n.id), next ? needle : "");
  }
  function restore() {
    if (!deleted) return;
    if (!entries.some((e) => e.id === deleted.id)) save(deleted);
    setDeleted(undefined);
    if (!mapping && !unsaved.current && (!current || active)) {
      search("");
      setScope(null);
      open(deleted);
    }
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
          <div className="kn-create">
            <button className="primary" onClick={create}>
              <Plus />
              新建笔记
            </button>
            <ImportNote day={today} preview={importDraft} />
          </div>
          <button className="sm-toggle" aria-pressed={mapping} onClick={async()=>{
            if(!mapping&&unsaved.current&&!(await leaveCurrent()))return;
            const target=matches.find(n=>n.id===reader.entry?.id)??matches[0]??inScope[0];
            open(target,needle);
            showMap(!mapping);
          }}>
            {mapping?<BookOpen/>:<Network/>}{mapping?"返回笔记":"思维导图"}
            <span>{inScope.length} 篇</span>
          </button>
          <GitHubNotes controls={github} count={entries.length} />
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
          {matches.map((n) => {
            const preview = notePreview(n);
            return (
              <NoteItem
                key={n.id}
                n={n}
                active={!mapping && n.id === active}
                dirty={() => unsaved.current}
                open={() => switchTo(n)}
                remove={() => deleteEntry(n)}
              >
                <button
                  className="kn-row"
                  aria-current={!mapping && n.id === active ? "true" : undefined}
                  onClick={() => switchTo(n)}
                >
                  <b>{n.document?.title || readableNote(n).document.title}</b>
                  <ListPreview note={n} term={needle} />
                  <span className="kn-abstract">
                    <Snippet
                      text={preview.excerpt}
                      needle={
                        preview.excerpt.toLowerCase().includes(query.text.toLowerCase())
                          ? query.text.toLowerCase()
                          : ""
                      }
                    />
                  </span>
                  <small>
                    <time>{n.day}</time>
                    {localOnly(n) && <span className="kn-demo-count">摘录</span>}
                    {preview.count > 0 && (
                      <span className="kn-demo-count">
                        <CirclePlay />
                        演示 {preview.count}
                      </span>
                    )}
                    <span>{sectionPath(n.document?.section) || "未分类"}</span>
                  </small>
                </button>
              </NoteItem>
            );
          })}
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
      {mapping ? <SectionMap token={filingService?.token??""} key={key} scope={scope} entries={inScope} saved={maps?.[key]}
        camera={views.current.get(key)} remember={v=>views.current.set(key,v)}
        change={value=>onMap(key,value)} open={n=>{search("");showMap(false);open(n)}}/> : current ? (
        <StudyReader
          syncEnabled={github.sync?.enabled}
          rules={rules}
          onRules={onRules}
          key={reader.revision}
          notes={notes}
          note={current}
          unsaved={unsaved}
          query={reader.query}
          inline={{ leave, write:async (n,retry)=>{
            const ok=await writeNote(n,retry);
            if(ok) setReader(old=>!old.entry?.id||old.entry.id===n.id?{...old,entry:n}:old);
            return ok;
          }, filingService, onVisit: setActive, onSource, canOpen, chat }}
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
      {deleted && (
        <UndoNote key={deleted.id} restore={restore} clear={setDeleted} />
      )}
      {quiz && <Quiz cards={quiz} close={() => start(null)} />}
    </div>
  );
}
