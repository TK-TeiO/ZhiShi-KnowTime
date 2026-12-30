import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  BookOpenCheck,
  ChevronDown,
  CornerUpLeft,
} from "lucide-react";
import { cited, lookup, pageName, type Evidence, type Passage } from "./knowledgeBase";
import { sentPreview } from "./libraryEvidence";
import { mathText } from "./richBlocks";
import { readableNote } from "./noteTree";
import type { Entry } from "./model";
import { StudyContent } from "./StudyContent";
import { NoteFlow } from "./NoteFlow";
import { DemoLesson } from "./DemoSession";
import "./knowledgeBase.css";
import "./sourceReview.css";

export function useDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return ref;
}

type Result = ReturnType<typeof lookup>;
type Source = {
  number: number;
  result: Result;
  cited: boolean;
};
type Review = {
  sources: Source[];
  current: Source;
  select: (number: number) => void;
  preview?: string;
};

const titleOf = (p: Passage) =>
  [p.title, pageName(p.ref.page), p.part].join(" · ");
const describe = (r: Result) =>
  r.passage ? [titleOf(r.passage), r.state].filter(Boolean).join(" · ") : r.state;
const statusOf = (used: boolean) => used ? "已引用" : "未引用";

export function SourcePage({
  result,
  close,
  back = "返回回答",
  review,
}: {
  result: Result;
  close: () => void;
  back?: string;
  review?: Review;
}) {
  const dialog = useDialog();
  const { passage: p, note, state } = result;
  const current = review?.current.number;
  const jump = useCallback(() => {
    const article = dialog.current?.querySelector(".zb-original");
    const active = article?.querySelector<HTMLElement>('[data-evidence="true"]');
    if (!article || !active) return;
    active.scrollIntoView({
      block: active.offsetHeight + 24 >= article.clientHeight ? "start" : "center",
      inline: "nearest",
    });
  }, [dialog]);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(jump);
    return () => cancelAnimationFrame(frame);
  }, [p, current, jump]);

  const d = note && readableNote(note).document;
  const page = p && d?.pages[p.ref.page];
  const question = page ? page.question : note?.question;
  return (
    <dialog
      ref={dialog}
      className="zb-dialog zb-source"
      aria-label="笔记原文"
      data-search-ignore
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <BookOpenCheck />
        <strong title={p?.title}>{p?.title || "笔记出处"}</strong>
        <button className="zb-close" onClick={close} aria-label={back}>
          <CornerUpLeft />
          {back}
        </button>
      </header>
      {review && review.sources.length > 1 && (
        <nav className="zb-switch" aria-label="本次发送的资料">
          {review.sources.map(({ number, result: r, cited }) => (
            <button
              key={number}
              data-source={number}
              aria-pressed={number === current}
              aria-label={`来源 ${number} · ${statusOf(cited)} · ${describe(r)}`}
              title={describe(r)}
              disabled={!r.passage}
              onClick={() => number === current ? jump() : review.select(number)}
            >
              <b>{number}</b>
              {statusOf(cited)}
              {r.state && <span>{r.passage ? "已更新" : "失效"}</span>}
            </button>
          ))}
        </nav>
      )}
      {p && note && d ? (
        <>
          <div className="zb-place">
            <span aria-live="polite">
              {review && (
                <b>来源 {current} · {statusOf(review.current.cited)}</b>
              )}
              {p.section || "未分类"}　/　{pageName(p.ref.page)} · {p.part}
            </span>
            <button onClick={jump}>定位引用</button>
          </div>
          {state && (
            <div className="zb-notice" role="status">
              {state}，以下为当前版本。无法还原当时的原文，请重新核对。
            </div>
          )}
          {review && !state && !review.preview && p.text.length > 640 && (
            <div className="zb-notice">
              高亮显示当前整段。未记录节选位置，当时可能只发送了其中一部分。
            </div>
          )}
          {review?.preview && (
            <details key={"preview-" + current} className="zb-sent-preview" onToggle={jump}>
              <summary>查看当时发送的节选</summary>
              <p>{review.preview}</p>
            </details>
          )}
          <article key={current} className="zb-original nb-markdown" tabIndex={0}>
            {page?.picture?.startsWith("data:image/png;base64,") && (
              <img className="zb-question-picture" alt="来源页题图" src={page.picture} onLoad={jump} />
            )}
            {question && (
              <h3 data-evidence={p.ref.block === "@question" || undefined}>
                {question}
              </h3>
            )}
            {!page &&
              d.points?.map((s, i) => (
                <p key={i} data-evidence={p.ref.block === "@point" + i || undefined}>
                  {s}
                </p>
              ))}
            <DemoLesson.Provider value={null}>
              <NoteFlow
                text={page ? page.answer : note.text}
                progress={page ? page.demoProgress : d.demoProgress}
                layout={page ? page.layout : d.layout}
                assets={d.assets}
                mark={p.ref.block}
              />
            </DemoLesson.Provider>
          </article>
        </>
      ) : (
        <div className="zb-notice" role="status">{state}，该出处已失效。</div>
      )}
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
  const [expanded, expand] = useState(false);
  const used = useMemo(
    () => cited(mathText(text), evidence.refs.length),
    [text, evidence.refs.length],
  );
  // 只按发送顺序编号。重复引用共享同一行，失效来源也保留原来的位置。
  const sources = useMemo(
    () => evidence.refs.map((ref, i) => ({
      number: i + 1,
      result: lookup(notes, ref),
      cited: used.has(i + 1),
    })),
    [evidence, notes, used],
  );
  const active = opened === undefined ? undefined : sources[opened - 1];
  const otherCount = sources.length - used.size;
  const cite = useCallback((n: number) => {
    const result = sources[n - 1]?.result;
    if (!result)
      return (
        <span className="zb-bad" data-search-ignore>
          〔{n} · 无效编号〕
        </span>
      );
    const label = describe(result);
    return (
      <button
        data-search-ignore
        data-source={n}
        className={"zb-ref" + (result.state ? " revised" : "")}
        title={label}
        aria-label={"查看来源 " + n + " · " + label}
        disabled={!result.passage}
        onClick={() => open(n)}
      >
        {n}
        {!result.passage && " · 失效"}
      </button>
    );
  }, [sources]);

  function sourceRow({ number, result: r, cited }: Source) {
    return (
      <button
        key={number}
        data-source={number}
        onClick={() => open(number)}
        disabled={!r.passage}
        title={describe(r)}
      >
        <b>{number}</b>
        {r.passage && <span>{titleOf(r.passage)}</span>}
        <small>{statusOf(cited)}</small>
        {r.state && <em>{r.state}</em>}
        {r.passage && <ArrowUpRight />}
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
        {sources.filter(s => s.cited).map(sourceRow)}
        {used.size > 0 && otherCount > 0 && (
          <button
            className="zb-other-toggle"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            {expanded ? "收起" : "查看"}未引用资料 · {otherCount}
            <ChevronDown />
          </button>
        )}
        {(!used.size || expanded) && sources.filter(s => !s.cited).map(sourceRow)}
      </div>
      {active && (
        <SourcePage
          result={active.result}
          close={() => open(undefined)}
          review={{
            sources,
            current: active,
            select: open,
            preview: sentPreview(evidence, active.number - 1, active.result),
          }}
        />
      )}
    </>
  );
}
