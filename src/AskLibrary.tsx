import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronDown, Search, Send, ShieldCheck, X } from "lucide-react";
import { normalizeTags } from "./answerKnowledge";
import { Dictation } from "./Dictation";
import { localOnly } from "./excerpts";
import {
  defaultSources,
  lookup,
  maxSources,
  onlyNotes,
  pageName,
  retrieve,
  scopeLabels,
  type Locator,
  type Passage,
  type Scope,
} from "./knowledgeBase";
import { SourcePage, useDialog } from "./KnowledgeBaseView";
import { keyOf, pageMaterials, retainSelection, samePage, visibleMatches } from "./librarySelection";
import { readableNote, sectionPath } from "./noteTree";
import { serviceName } from "./serviceConfig";
import type { Chats } from "./useChats";
import "./askLibrary.css";

type View = "matches" | "selected" | Passage;

export function AskLibrary({
  chats,
  close,
}: {
  chats: Chats;
  close: () => void;
}) {
  const dialog = useDialog();
  const { draft, service, edit, notes } = chats;
  const field = useRef<HTMLTextAreaElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const [scopeKey, scopeTo] = useState("{}");
  const scope = useMemo<Scope>(() => JSON.parse(scopeKey), [scopeKey]);
  const [search, searchFor] = useState("");
  const [mode, setMode] = useState<"hybrid" | "keyword">("hybrid");
  const query = search.trim() || draft.q.trim();
  const [strictOverride, limit] = useState<boolean>();
  const strict = strictOverride ?? onlyNotes(draft.q);
  const [manual, setManual] = useState<Passage[]>();
  const [view, setView] = useState<View>("matches");
  const [source, open] = useState<Locator>();
  const [error, report] = useState("");
  const [cap, expand] = useState(10);
  const available = useMemo(() => {
    const entries = notes.filter((n) => n.kind === "知识笔记" && n.id && !localOnly(n));
    const paths = new Set<string>();
    for (const n of entries) {
      const parts = sectionPath(n.document?.section).split("/");
      for (let i = 1; i <= parts.length; i++)
        paths.add(parts.slice(0, i).join("/"));
    }
    const tags = normalizeTags(entries.flatMap(scopeLabels)).sort();
    return { entries, paths: [...paths].sort(), tags };
  }, [notes]);
  const matches = useMemo(
    () => !query && scopeKey === "{}" ? [] : retrieve(available.entries, query, scope, mode),
    [available, query, scope, scopeKey, mode],
  );
  const anchor = typeof view === "object" ? view : undefined;
  const page = useMemo(
    () => anchor ? pageMaterials(available.entries, scope, matches, anchor) : [],
    [available, scope, matches, anchor],
  );

  // 在下一次绘制前移除失效勾选，防止清空检索词后旧选择再次出现。
  const [prior, setPrior] = useState({ query, scope, matches, mode, available });
  if (prior.matches !== matches) {
    setPrior({ query, scope, matches, mode, available });
    const changed = prior.query !== query || prior.scope !== scope;
    if (manual && (changed || prior.mode === mode || prior.available !== available)) {
      const extras = changed ? undefined :
        (p: Passage) => pageMaterials(available.entries, scope, matches, p);
      setManual(prior.scope !== scope ? [] : retainSelection(manual, matches, extras));
    }
    if (changed || prior.mode !== mode || (anchor && !page.length)) {
      setView("matches");
      expand(10);
      report("");
    }
  }
  const defaults = defaultSources(matches);
  const chosen = manual ?? defaults;
  const numbers = new Map(chosen.map((p, i) => [keyOf(p), i + 1]));
  const hits = new Set(matches.map(keyOf));
  const outside = anchor ? chosen.filter((p) => !samePage(p, anchor)).length : 0;
  const { rows, more } = visibleMatches(matches, chosen, cap);
  const visible = anchor ? page : view === "selected" ? chosen : rows;
  const active = source && lookup(available.entries, source);

  function navigate(next: View) {
    if (view === "matches") scroll.current = results.current?.scrollTop ?? 0;
    // 进入核对后固定可见的勾选，避免库刷新时新命中项自动替换已经看过的段落。
    if (next === "selected" && !manual) setManual(chosen);
    setView(next);
  }
  useLayoutEffect(() => {
    scroll.current = 0;
  }, [query, scope, mode]);
  useLayoutEffect(() => {
    const list = results.current!;
    list.scrollTop = view === "matches" ? scroll.current : 0;
    if (anchor)
      list.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "center" });
  }, [view, anchor, query, scope, mode]);

  function pick(next: Passage[]) {
    report("");
    setManual(next);
  }
  function exclude(p: Passage, all: boolean) {
    pick(chosen.filter((r) => all ? r.ref.noteId !== p.ref.noteId : !samePage(r, p)));
  }
  function changeQuestion(q: string) {
    report("");
    edit({ q, error: "", externalText: true });
  }
  const offline = service.provider === "none";
  const model = serviceName(service.provider, service);
  return (
    <>
      <dialog
        ref={dialog}
        aria-label="查我的笔记"
        className="zb-dialog"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <header>
          <BookOpen />
          <strong>查我的笔记</strong>
          <span className="zb-local">
            <ShieldCheck />
            本机检索 · 排除摘录笔记
          </span>
          <button className="zb-close" aria-label="关闭查找" onClick={close}>
            <X />
          </button>
        </header>
        <div className="zb-fields">
          <textarea
            ref={field}
            autoFocus={!draft.q}
            rows={2}
            value={draft.q}
            aria-label="向笔记提问"
            placeholder="想从笔记里了解什么？"
            onChange={(e) => changeQuestion(e.target.value)}
          />
          <div className="zb-scope">
            <Dictation target={field} change={changeQuestion} />
            <select
              value={scopeKey}
              aria-label="检索范围"
              onChange={(e) => scopeTo(e.target.value)}
            >
              <option value="{}">全部知识笔记</option>
              <optgroup label="分区">
                {available.paths.map((path) => (
                  <option key={path} value={JSON.stringify({ section: path })}>
                    {path || "未分类"}
                  </option>
                ))}
              </optgroup>
              <optgroup label="标签">
                {available.tags.map((tag) => (
                  <option key={tag} value={JSON.stringify({ tag })}>
                    #{tag}
                  </option>
                ))}
              </optgroup>
              <optgroup label="指定笔记">
                {available.entries.map((n, i) => (
                  <option key={n.id} value={JSON.stringify({ note: n.id })}>
                    {readableNote(n).document.title} ·{" "}
                    {n.document?.section || "未分类"} · {n.day} · {i + 1}
                  </option>
                ))}
              </optgroup>
            </select>
            <label>
              <Search />
              <input
                aria-label="检索关键词"
                value={search}
                onChange={(e) => searchFor(e.target.value)}
                placeholder="默认按问题检索，也可单独输入关键词"
              />
            </label>
          </div>
          <div className="zb-search-mode">
            {(["hybrid", "keyword"] as const).map(option => (
              <button key={option} aria-pressed={mode === option} onClick={() => {
                if (mode === option) return;
                pick(chosen);
                setMode(option);
              }}>
                {option === "hybrid" ? "关键词 + 关联" : "只按关键词"}
              </button>
            ))}
            <span>{mode === "hybrid" ? "本机按概念和库内别名补充，关联项需手选。" : "切换模式保留已选材料。"}</span>
          </div>
        </div>
        <div className="zb-tally">
          <strong>{anchor ? "同页补选" : view === "selected" ? "已选材料" : "发送预览"}</strong>
          <span aria-live="polite">已选 {chosen.length} / {maxSources} 段</span>
          {(matches.length > 0 || chosen.length > 0) && (
            <div className="zb-controls">
              {view !== "matches" && (
                <button onClick={() => navigate("matches")}>返回匹配</button>
              )}
              {view !== "selected" && (
                <button
                  className="zb-review"
                  disabled={!chosen.length}
                  onClick={() => navigate("selected")}
                >
                  只看已选
                </button>
              )}
              {!anchor && (chosen.length > 0 || defaults.length > 0) && (
                <button onClick={() => pick(chosen.length ? [] : defaults)}>
                  {chosen.length ? "全不选" : "选择前 " + defaults.length + (matches.some(p => p.match === "related") ? " 条关键词结果" : " 条")}
                </button>
              )}
            </div>
          )}
        </div>
        {anchor && (
          <div className="zb-context">
            <span>
              {pageName(anchor.ref.page)} · 仅勾选的段落会发送。
              {outside > 0 && <b>另有 {outside} 段在其他页。</b>}
            </span>
            {page.some((p) => p.ref.block === "@question") && (
              <button onClick={() =>
                results.current?.querySelector("[data-question]")?.scrollIntoView({ block: "start" })
              }>
                {anchor.ref.page < 0 ? "定位自测" : "定位原题"}
              </button>
            )}
          </div>
        )}
        <div
          className="zb-results"
          data-view={typeof view === "string" ? view : "page"}
          ref={results}
        >
          {view === "selected" && !chosen.length && (
            <div className="zb-blank">
              <strong>还没有选中材料</strong>
              <button onClick={() => navigate("matches")}>返回匹配列表勾选</button>
            </div>
          )}
          {view === "matches" && visible.length === 0 && (
            <div className="zb-blank">
              <BookOpen />
              <strong>
                {available.entries.length
                  ? !query
                    ? "输入问题或选择查找范围"
                    : "没有找到相关笔记"
                  : "还没有知识笔记"}
              </strong>
              <span>
                {available.entries.length
                  ? !query
                    ? "先在本机查阅，勾选后再发送。"
                    : "试试更短的关键词，或指定分区和笔记。"
                  : "先保存一篇知识笔记，再来这里提问。"}
              </span>
            </div>
          )}
          {visible.map((p) => {
            const key = keyOf(p);
            const number = numbers.get(key);
            const current = !!anchor && keyOf(anchor) === key;
            return (
              <article
                key={key}
                data-match={p.match}
                className={number ? "zb-on" : ""}
                aria-current={current || undefined}
                data-question={p.ref.block === "@question" || undefined}
              >
                <label>
                  <input
                    type="checkbox"
                    checked={!!number}
                    disabled={!number && chosen.length >= maxSources}
                    onChange={() => {
                      if (number) pick(chosen.filter((r) => keyOf(r) !== key));
                      else if (chosen.length < maxSources) pick([...chosen, p]);
                    }}
                  />
                  <span>
                    <strong>
                      {number && <b>{number}</b>}
                      {p.title.slice(0, 240)}
                    </strong>
                    <small>
                      {view !== "selected" && (p.section || "未分类") + "　/　"}
                      {pageName(p.ref.page)} · {p.part}
                      {current && <em>从这里进入</em>}
                      {!!number && !hits.has(key) && view !== "selected" && <em>补选</em>}
                    </small>
                    {p.reason && <small className="zb-reason">
                      {p.match === "related" ? "关联命中" : "关键词命中"} · {p.reason}
                    </small>}
                  </span>
                </label>
                <p>{p.text}</p>
                <div className="zb-actions">
                  <button onClick={() => open(p.ref)}>查看原文</button>
                  {!anchor && matches.some(m => samePage(m, p)) && <button onClick={() => navigate(p)}>同页补选</button>}
                  <button onClick={() => exclude(p, false)}>排除此页</button>
                  <button onClick={() => exclude(p, true)}>排除整篇</button>
                </div>
              </article>
            );
          })}
          {view === "matches" && more && (
            <button className="zb-more" onClick={() => expand(cap + 10)}>
              更多匹配 <ChevronDown />
            </button>
          )}
        </div>
        <footer>
          <div className="zb-mode">
            <button aria-pressed={!strict} onClick={() => limit(false)}>
              笔记优先
            </button>
            <button aria-pressed={strict} onClick={() => limit(true)}>
              仅依据笔记
            </button>
          </div>
          <button
            className="primary"
            disabled={offline || !chosen.length || !draft.q.trim() || chats.waiting}
            onClick={() => {
              const result = chats.askNotes(chosen, strict, scope);
              if (result === true) close();
              else report(result);
            }}
          >
            <Send />
            发送 {chosen.length} 段
          </button>
          <small role="status">
            {error || (offline ? "未选择问答模型，可在本机查阅。" : (
              <>
                本次发送给 <b>{model}</b>{" "}
                的只有问题和所选标题、位置、原文。不附历史、个人记忆和图片。
                {!strict && "模型可另列补充。"}
              </>
            ))}
          </small>
        </footer>
      </dialog>
      {active?.passage && (
        <SourcePage result={active} back="返回选材" close={() => open(undefined)} />
      )}
    </>
  );
}
