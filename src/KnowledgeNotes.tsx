import type {LeaveNote,WriteNote} from "./useNoteSession";
import {imeKey} from "./noteKeys";
import {lazy,Suspense} from "react";
const TextbookShelf=lazy(()=>import("./TextbookShelf"));
import {useNoteWindow} from "./useNoteWindow";
import { localOnly } from "./excerpts.ts";
import { memo, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { GitHubNotes, type useGitHubNotes } from "./GitHubNotes";
import { ImportNote, NoteItem, UndoNote } from "./NoteFiles";
import { NoteRecoveryDialog } from "./NoteRecoveryDialog";
import {QuickSwitch, Favorite, BatchDialog} from "./OrganizeDialogs";
import type {NoteChange,Shelf,ShelfAction} from "./noteOrganize";
import {ListChecks,SearchCheck,Layers3,Sparkles} from "lucide-react";
import { inform } from "./PromptHost";
import { call } from "./model";
import { notePreview } from "./noteFormat";
import {
  CirclePlay,
  ArchiveRestore,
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
import { noteMatches, parseNoteQuery, searchPreview } from "./noteSearch";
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
import { TagButton } from "./TagExplorer";
import { mapKey, type MapBook, type SectionLayout } from "./sectionMap";

const PreviewTags=memo(ListPreview);
type Props = {
  askBook:(q:string)=>void;
  due:number;
  recall:(id:string,create:boolean)=>void;
  teach:(id:string)=>void;
  shelf:Shelf;
  changeShelf:(action:ShelfAction,id:string)=>void;
  organizeNotes:(changes:NoteChange[])=>Promise<boolean>;
  maps?: MapBook;
  onMap:(key:string, map:SectionLayout)=>void;
  filingService?: import("./CollectionFiling").FilingService;
  initialId?: string;
  openedNote?: {entry:Entry;page?:number;term?:string;matchedPages?:number[]};
  showTags: (tag?:string) => void;
  onReceived: () => void;
  github: ReturnType<typeof useGitHubNotes>;
  rules?: import("./noteFiling").FilingRule[];
  onRules?: (rules: import("./noteFiling").FilingRule[]) => void;
  chat: import("./conversations").ChatBook;
  notes: Entry[];
  today: string;
  hideDirectory: boolean;
  leave: LeaveNote;
  writeNote: WriteNote;
  restoreNote:(n:Entry,expected?:Entry)=>Promise<boolean>;
  unsaved: RefObject<boolean>;
  save: (entry: Entry) => void;
  remove: (entry: Entry, dirty?: boolean) => Promise<boolean>;
  onSource: (entry: Entry) => void;
  canOpen: (entry: Entry) => boolean;
};

export function KnowledgeNotes({
  askBook,
  due,recall,teach,
  shelf,changeShelf,organizeNotes,
  maps, onMap,
  filingService,
  initialId,
  openedNote,
  showTags,
  onReceived,
  github,
  chat,
  rules,
  onRules,
  notes,
  today,
  hideDirectory,
  unsaved, leave, writeNote, restoreNote,
  save,
  remove,
  onSource,
  canOpen,
}: Props) {
  const tree = useMemo(() => buildNoteTree(notes), [notes]);
  const [scope, setScope] = useState<string | null>(null);
  const [mapping,showMap]=useState(false);
  const [books,showBooks]=useState(false);
  const views=useRef(new Map<string,import("./noteBoard").Camera>());
  const key=mapKey(scope);
  const [term, search] = useState("");
  const [quiz, start] = useState<Entry[] | null>(null);
  const [deleted, setDeleted] = useState<Entry>();
  const [recover,recovery]=useState(false);
  const [tool,showTool]=useState<"quick"|"batch">();
  const stars=useMemo(()=>new Set(shelf.stars),[shelf.stars]);
  useLayoutEffect(()=>{
    function key(e:KeyboardEvent){
      if(!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.key.toLowerCase()!=="p"||imeKey(e)||
        document.querySelector("dialog[open],.shade"))return;
      e.preventDefault();showTool("quick");
    }
    window.addEventListener("keydown",key,true);
    return ()=>window.removeEventListener("keydown",key,true);
  },[]);
  const [draftCount,count]=useState(0);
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
  const {list,reveal,start:firstRow,end,style}=useNoteWindow(matches.length,140);
  const previews=useMemo(()=>matches.slice(firstRow,end).map(n=>{
    const preview=notePreview(n);
    const snippet=query.text?searchPreview(n,query)??preview.excerpt:preview.excerpt;
    return {n,preview,snippet};
  }),[matches,query,firstRow,end]);
  const cards = useMemo(
    () => matches.filter((n) => n.question?.trim() && n.text.trim()),
    [matches],
  );

  // 编辑器只在明确选中、保存或放弃时重置。筛选列表不影响正在编辑的草稿。
  const [reader, setReader] = useState<{
    entry?:Entry; query:string; revision:number; recoveryOf?:string; page?:number;matchedPages?:number[];
  }>(() => ({
    entry: entries.find(n => n.id === initialId) ?? entries[0],
    query: "",
    revision: 0,
  }));
  const [active, setActive] = useState(reader.entry?.id ?? "");
  useLayoutEffect(()=>{
    if(active)reveal(matches.findIndex(n=>n.id===active));
  },[active]);
  useLayoutEffect(()=>{
    if(reader.entry?.id)reveal(matches.findIndex(n=>n.id===reader.entry?.id));
  },[reader.revision]);
  const current = useMemo(
    () => reader.entry && readableNote(reader.entry),
    [reader.entry],
  );
  const latest=useRef(entries);
  latest.current=entries;
  useLayoutEffect(()=>{
    if(recover)return;
    let active=true;
    call<number>("note_recovery",{req:{action:"count"}}).then(n=>{if(active)count(n||0)}).catch(()=>{});
    return ()=>{active=false};
  },[recover,reader.revision]);
  function open(entry?: Entry, query = "",recoveryOf?:string,page?:number,matchedPages?:number[]) {
    setReader((old) => ({ entry, query, revision: old.revision + 1,recoveryOf,page,matchedPages }));
  }
  const visited=useRef(active);
  useLayoutEffect(()=>{
    if(visited.current!==active&&active)changeShelf("visit",active);
    visited.current=active;
  },[active]);
  async function quickOpen(n:Entry,query:string){
    if(unsaved.current&&!(await leaveCurrent()))return;
    const next=latest.current.find(e=>e.id===n.id);
    if(!next)return;
    changeShelf("visit",n.id);
    showTool(undefined);showMap(false);setScope(null);search("");
    open(next,query);
  }
  async function applyChanges(changes:NoteChange[]){
    if(unsaved.current&&!leave.current&&changes.some(c=>c.before.id===active)&&!(await leaveCurrent()))return false;
    if(!await organizeNotes(changes))return false;
    showTool(undefined);
    const replacement=changes.find(c=>c.before.id===active)?.after;
    if(replacement)open(replacement);
    if(changes.some(c=>!inSection(sectionPath(c.after.document?.section),scope)))setScope(null);
    search("");
    return true;
  }
  function showRecovered(n:Entry,recoveryOf?:string){
    recovery(false);search("");setScope(null);showMap(false);open(n,"",recoveryOf);
    list.current?.scrollTo(0,0);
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
  async function browseTags(tag?:string){
    // A click can precede the next autosave. Do not discard an incomplete
    // draft or navigate with a stale snapshot of its tags.
    if(unsaved.current&&leave.current&&!await leave.current("browse")){
      inform("本次编辑还未保存","请先补全笔记并确认已保存，再按最新标签查找。当前编辑仍保留在这里。");
      return;
    }
    showTags(tag);
  }
  async function practice(create:boolean){
    if(unsaved.current&&leave.current&&!await leave.current())return;
    recall(active,create);
  }
  async function teachNote(){
    if(unsaved.current&&(!leave.current||!await leave.current("browse"))){
      inform("本次编辑还未保存","请先补全并保存笔记，再选择要讲的段落。");
      return;
    }
    if(active&&!mapping)teach(active);
  }
  async function switchTo(entry: Entry) {
    if (!mapping && entry.id === active && reader.query === needle) {
      changeShelf("visit",entry.id);return;
    }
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
  useLayoutEffect(() => {
    if (!openedNote) return;
    showMap(false);
    const {entry,page}=openedNote;
    if(entry.id){
      if(!inSection(sectionPath(entry.document?.section),scope))setScope(null);
      if(needle&&noteMatches(entry,query).next().done)search("");
    }
    open(entry,openedNote.term,undefined,page,openedNote.matchedPages);
    onReceived();
  }, [openedNote]);
  async function deleteEntry(n: Entry) {
    if(active===n.id&&unsaved.current&&!(await leaveCurrent()))return;
    const saved=latest.current.find(item=>item.id===n.id);
    if (!saved||!(await remove(saved))) return;
    setDeleted(saved);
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
  async function restore() {
    if (!deleted) return;
    setDeleted(undefined);
    if (latest.current.some(n=>n.id===deleted.id)) return;
    if (!await restoreNote(deleted).catch(()=>false)) {
      inform("撤销未完成","请检查本机保存状态，再到「恢复 → 回收站」核对这篇笔记。");
      return;
    }
    if (!mapping && !unsaved.current && (!current || active)) {
      search("");
      setScope(null);
      setReader(old=>old.revision===reader.revision
        ? {entry:deleted,query:"",revision:old.revision+1,recoveryOf:undefined}:old);
    }
  }
  function cancel() {
    const saved = entries.find((n) => n.id === active);
    open(saved ?? matches[0], saved ? reader.query : needle);
  }
  return (
    <div className="kn-workspace" data-folded={hideDirectory}>
      {books&&<Suspense fallback={<span>打开学习资料…</span>}>
        <TextbookShelf close={()=>showBooks(false)} ask={askBook} note={(title,text)=>{
          const n=newKnowledgeNote(today,"教材摘录");
          n.document.title=title.slice(0,60);n.text=text;
          showBooks(false);void importDraft(n);
        }}/>
      </Suspense>}
      {!hideDirectory && (
        <div className="kn-directory">
          <h2>
            <BookOpen />
            笔记本
          </h2>
          <TagButton show={browseTags}/>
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
          {hideDirectory&&<TagButton show={browseTags}/>}
          <div className="kn-create">
            <button className="primary" onClick={create}>
              <Plus />
              新建笔记
            </button>
            <ImportNote day={today} preview={importDraft} />
            <button className="rc-open" aria-label="笔记恢复" title="草稿、历史版本与回收站" onClick={async()=>{
              if(unsaved.current&&!(await leaveCurrent()))return;
              setDeleted(undefined);recovery(true);
            }}>
              <ArchiveRestore/>恢复{draftCount>0&&<i>{draftCount}</i>}
            </button>
          </div>
          <button className="sm-toggle" onClick={async()=>{
            if(!unsaved.current||await leaveCurrent())showBooks(true);
          }}><BookOpen/>学习资料<span>PDF 书架</span></button>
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
          <div className="no-actions">
            <button title="快速切换、收藏与最近打开 Ctrl+P" aria-label="快速切换" onClick={()=>showTool("quick")}><SearchCheck/>快速切换<kbd>Ctrl+P</kbd></button>
            <button title="移动分区、合并标签" disabled={!matches.length} onClick={async()=>{
              if(unsaved.current&&leave.current&&!await leave.current())return;
              showTool("batch");
            }}><ListChecks/>批量整理</button>
          </div>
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
                if (imeKey(e.nativeEvent)) return;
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
          <div className="kn-results" style={style} data-windowed={!!style}>
          {previews.map(({n,preview,snippet}) => {
            return (
              <NoteItem
                key={n.id}
                n={n}
                active={!mapping && n.id === active}
                dirty={() => unsaved.current}
                open={() => switchTo(n)}
                remove={() => deleteEntry(n)}
              >
                <Favorite note={n} on={stars.has(n.id)} toggle={()=>changeShelf("star",n.id)}/>
                <button
                  className="kn-row"
                  aria-current={!mapping && n.id === active ? "true" : undefined}
                  onClick={() => switchTo(n)}
                >
                  <b>{n.document?.title || readableNote(n).document.title}</b>
                  <PreviewTags note={n} term={needle} />
                  <span className="kn-abstract">
                    <Snippet
                      text={snippet}
                      needle={
                        snippet.toLowerCase().includes(query.text.toLowerCase())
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
          </div>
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
        {active&&!mapping&&<button className="nb-start" aria-label="讲给伙伴" onClick={()=>void teachNote()}>
          <NotebookPen/>讲给伙伴<span>选本篇一段</span>
        </button>}
        <div className="mr-launch">
          <button onClick={()=>void practice(true)} title="扫描以前的笔记，提取知识点和错题"><Sparkles/>AI 制卡</button>
          <button aria-label="记忆卡复习" title="到期复习与全部卡片" onClick={()=>void practice(false)}>
            <Layers3/>复习{due>0&&<b>{due}</b>}
          </button>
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
          noteStatus={github.noteStatus}
          rules={rules}
          onRules={onRules}
          key={reader.revision}
          notes={notes}
          note={current}
          unsaved={unsaved}
          query={reader.query}
          matchedPages={reader.matchedPages}
          initialPage={reader.page}
          inline={{ leave,showTags:browseTags,recoveryOf:reader.recoveryOf, write:async (n,retry)=>{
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
          <p>可以直接记录想法，从知识问答中保存回答，或拖入 .zsn 笔记预览。</p>
          <button onClick={create}>
            <Plus />
            开始写笔记
          </button>
        </div>
      )}
      {deleted && (
        <UndoNote key={deleted.id} restore={restore} clear={setDeleted} />
      )}
      {recover&&<NoteRecoveryDialog active={active} entries={entries} close={()=>recovery(false)}
        draft={n=>showRecovered({...n,id:""},n.id)}
        restore={async(n,expected)=>{
          if(!await restoreNote(n,expected))return false;
          showRecovered(n);return true;
        }}/>}
      {tool==="quick"&&<QuickSwitch entries={entries} shelf={shelf} change={changeShelf}
        close={()=>showTool(undefined)} open={quickOpen}/>}
      {tool==="batch"&&<BatchDialog matches={matches} paths={[...tree.byPath.keys()]}
        close={()=>showTool(undefined)} apply={applyChanges}/>}
      {quiz && <Quiz cards={quiz} close={() => start(null)} />}
    </div>
  );
}
