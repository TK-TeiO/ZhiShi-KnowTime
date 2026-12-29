import { localOnly } from "./excerpts.ts";
import { Dictation } from "./Dictation";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  BookOpenCheck,
  Search,
  ArrowUpRight,
  ChevronDown,
  ShieldCheck,
  X,
  CornerUpLeft,
  Send,
} from "lucide-react";
import {
  cited,
  lookup,
  maxSources,
  onlyNotes,
  pageName,
  retrieve,
  type Passage,
  type Locator,
  type Scope,
  type Evidence,
} from "./knowledgeBase";
import { noteTags } from "./noteSearch";
import { readableNote, sectionPath } from "./noteTree";
import type { Entry } from "./model";
import type { Chats } from "./useChats";
import { serviceName } from "./serviceConfig";
import { StudyContent } from "./StudyContent";
import { NoteFlow } from "./NoteFlow";
import "./knowledgeBase.css";

function useDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return ref;
}

const titleOf = (p: Passage) =>
  [p.title, pageName(p.ref.page), p.part].join(" · ");
const keyOf = (p: Passage) => JSON.stringify(p.ref);
const pageOf = (p: Passage) => JSON.stringify([p.ref.noteId, p.ref.page]);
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
  const [scope, scopeTo] = useState("{}");
  const [search, searchFor] = useState("");
  const [strictOverride, limit] = useState<boolean>();
  const strict = strictOverride ?? onlyNotes(draft.q);
  // 一旦用户手动筛过，改检索词只保留仍然匹配的选择，不自动补齐被排除的资料。
  const [selected, setSelected] = useState<Set<string>>();
  const [error, report] = useState("");
  const [cap, expand] = useState(10);
  const available = useMemo(() => {
    const entries = notes.filter((n) => n.kind === "知识笔记" && n.id && !localOnly(n));
    const paths = new Set<string>(),
      tags = new Set<string>();
    for (const n of entries) {
      const parts = sectionPath(n.document?.section).split("/");
      for (let i = 1; i <= parts.length; i++)
        paths.add(parts.slice(0, i).join("/"));
      for (const tag of noteTags(n)) tags.add(tag);
    }
    return { entries, paths: [...paths].sort(), tags: [...tags].sort() };
  }, [notes]);
  const query = search.trim() || draft.q.trim();
  const matches = useMemo(
    () =>
      !query && scope === "{}"
        ? []
        : retrieve(notes, query, JSON.parse(scope) as Scope),
    [notes, query, scope],
  );
  const checked = selected ?? new Set(matches.slice(0, 5).map(keyOf));
  const chosen = matches.filter((p) => checked.has(keyOf(p)));
  function pick(keys: Set<string>) {
    report("");
    setSelected(keys);
  }
  function exclude(p: Passage, all: boolean) {
    pick(
      new Set(
        chosen
          .filter((row) =>
            all ? row.ref.noteId !== p.ref.noteId : pageOf(row) !== pageOf(p),
          )
          .map(keyOf),
      ),
    );
  }
  const model = serviceName(service.provider, service);
  return (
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
          onChange={(e) =>
            edit({ q: e.target.value, error: "", externalText: true })
          }
        />
        <div className="zb-scope">
          <Dictation target={field} change={q=>edit({q, error:"", externalText:true})}/>
          <select
            value={scope}
            aria-label="检索范围"
            onChange={(e) => {
              scopeTo(e.target.value);
              setSelected(selected ? new Set() : undefined);
              expand(10);
            }}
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
      </div>
      <div className="zb-tally">
        <strong>发送预览</strong>
        <span>
          已选 {chosen.length} / {maxSources} 段
        </span>
        {matches.length > 0 && (
          <button
            onClick={() =>
              pick(new Set(chosen.length ? [] : matches.slice(0, 5).map(keyOf)))
            }
          >
            {chosen.length
              ? "全不选"
              : "选择前 " + Math.min(matches.length, 5) + " 条"}
          </button>
        )}
      </div>
      <div className="zb-results" key={scope + query}>
        {matches.length === 0 && (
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
        {matches.slice(0, cap).map((p) => {
          const key = keyOf(p),
            included = checked.has(key);
          return (
            <article key={key} className={included ? "zb-on" : ""}>
              <label>
                <input
                  type="checkbox"
                  checked={included}
                  disabled={!included && chosen.length >= maxSources}
                  onChange={() => {
                    const next = new Set(chosen.map(keyOf));
                    if (included) next.delete(key);
                    else next.add(key);
                    pick(next);
                  }}
                />
                <span>
                  <strong>
                    {included && <b>{chosen.indexOf(p) + 1}</b>}
                    {p.title.slice(0, 240)}
                  </strong>
                  <small>
                    {p.section || "未分类"}　/　{pageName(p.ref.page)} ·{" "}
                    {p.part}
                  </small>
                </span>
              </label>
              <p>{p.text}</p>
              <div>
                <button onClick={() => exclude(p, false)}>排除此页</button>
                <button onClick={() => exclude(p, true)}>排除整篇</button>
              </div>
            </article>
          );
        })}
        {matches.length > cap && (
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
          disabled={!chosen.length || !draft.q.trim() || chats.waiting}
          onClick={() => {
            if (chats.askNotes(chosen, strict)) close();
            else report("未发送，请检查问题长度、笔记或当前模型后重新选择。");
          }}
        >
          <Send />
          发送 {chosen.length} 段
        </button>
        <small role="status">
          {error || (
            <>
              本次发送给 <b>{model}</b>{" "}
              的只有问题和所选标题、位置、原文。不附历史、个人记忆和图片。
              {!strict && "模型可另列补充。"}
            </>
          )}
        </small>
      </footer>
    </dialog>
  );
}

export function SourcePage({
  result,
  close,
  back="返回回答",
}: {
  result: ReturnType<typeof lookup>;
  close: () => void;
  back?:string;
}) {
  const dialog = useDialog();
  const { passage: p, note, state } = result;
  const jump = () => {
    const active = dialog.current?.querySelector<HTMLElement>(
      '[data-evidence="true"]',
    );
    active?.scrollIntoView({ block: "center", inline: "nearest" });
  };
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(jump);
    return () => cancelAnimationFrame(frame);
  }, [p]);
  if (!note || !p) return null;
  const { document: d } = readableNote(note);
  const page = d.pages[p.ref.page];
  const question = page?.question ?? note.question;
  return (
    <dialog
      ref={dialog}
      className="zb-dialog zb-source"
      aria-label="笔记原文"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <BookOpenCheck />
        <strong>{p.title}</strong>
        <button className="zb-close" onClick={close} aria-label={back}>
          <CornerUpLeft />
          {back}
        </button>
      </header>
      <div className="zb-place">
        <span>
          {p.section || "未分类"}　/　{pageName(p.ref.page)} · {p.part}
        </span>
        <button onClick={jump}>定位引用</button>
      </div>
      {state && (
        <div className="zb-notice">{state}，以下为当前版本，请重新核对。</div>
      )}
      <article className="zb-original nb-markdown">
        {page?.picture && <img className="zb-question-picture" alt="来源页题图" src={page.picture} />}
        {question && (
          <h3 data-evidence={p.ref.block === "@question" || undefined}>
            {question}
          </h3>
        )}
        {!page &&
          d.points?.map((s, i) => (
            <p
              key={i}
              data-evidence={p.ref.block === "@point" + i || undefined}
            >
              {s}
            </p>
          ))}
        <NoteFlow
          text={page ? page.answer : note.text}
          progress={page ? page.demoProgress : d.demoProgress}
          layout={page ? page.layout : d.layout}
          assets={d.assets}
          mark={p.ref.block}
        />
      </article>
    </dialog>
  );
}
export function GroundedAnswer({
  text,
  evidence,
  notes,
}: {
  text: string;
  evidence: Evidence;
  notes: Entry[];
}) {
  const [opened, open] = useState<number>();
  const results = useMemo(
    () => evidence.refs.map((r) => lookup(notes, r)),
    [evidence, notes],
  );
  const used = useMemo(
    () => cited(text, results.length),
    [text, results.length],
  );
  const active = opened === undefined ? undefined : results[opened - 1];
  const close = () => open(undefined);
  function cite(n: number) {
    const result = results[n - 1];
    if (!result)
      return (
        <span className="zb-bad" data-search-ignore>
          〔{n} · 无效编号〕
        </span>
      );
    const label = result.passage ? titleOf(result.passage) : result.state;
    return (
      <button
        data-search-ignore
        className={"zb-ref" + (result.state ? " revised" : "")}
        title={label}
        aria-label={"查看来源 " + n + " · " + label}
        disabled={!result.passage}
        onClick={() => open(n)}
      >
        {n}
      </button>
    );
  }
  return (
    <>
      {!used.size && (
        <div className="zb-notice" data-search-ignore>
          {evidence.strict
            ? "笔记资料不足或模型没有给出有效出处，无法核实这次回答。"
            : "模型未标出有效出处，以下内容仅供参考。"}
        </div>
      )}
      <StudyContent text={text} cite={cite} />
      <div className="zb-sources" data-search-ignore>
        <div>
          <BookOpen />
          {used.size ? "笔记出处 · " + used.size : "本次选用的资料"}
          <small>{evidence.strict ? "仅依据笔记" : "笔记优先"}</small>
        </div>
        {results.map((r, i) =>
          used.size && !used.has(i + 1) ? null : (
            <button
              key={i}
              onClick={() => open(i + 1)}
              disabled={!r.passage}
              title={r.passage?.text.slice(0, 180)}
            >
              <b>{i + 1}</b>
              {r.passage && <span>{titleOf(r.passage)}</span>}
              {r.state && <em>{r.state}</em>}
              {r.passage && <ArrowUpRight />}
            </button>
          ),
        )}
      </div>
      {active?.passage && <SourcePage result={active} close={close} />}
    </>
  );
}
