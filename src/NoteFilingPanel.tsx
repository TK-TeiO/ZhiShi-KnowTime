import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Link2, Tags, X } from "lucide-react";
import { normalizeTags, tagKey } from "./answerKnowledge";
import type { Entry } from "./model";
import type { PageLink, SavedNote } from "./noteLinks";
import { sectionPath } from "./noteTree";
import type { StudyDocument } from "./studyPages";
import { roundPreview } from "./chatReading";
import {
  editNoteTags,
  localTagPreview,
  topicTags,
  ruleKey,
  updateDraft,
  continueNote,
  type Filing,
  type FilingRule,
  type Related,
} from "./noteFiling";
import "./noteFiling.css";

export function ContinueNote({
  saved, draft, separate, save, cancel, sync,
}: {
  saved: SavedNote[];
  draft: Entry;
  separate: () => void;
  save: (entry: Entry) => void;
  cancel: () => void;
  sync?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, select] = useState(saved[0].id);
  const prior = saved.find(n => n.id === id);
  const count = prior?.document.pages.length ?? 0;
  const extra = draft.document!.pages.slice(count);
  const photos = extra.filter(p => p.picture).length;
  const missing = extra.filter(p => p.missing).length;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog className="kf-duplicate kf-continue" ref={dialog} aria-label="追加追问"
    onKeyDown={e => { if (e.key === "Escape") e.stopPropagation(); }}
    onCancel={e => { e.preventDefault(); cancel(); }}>
    <h2>把追问接在原笔记里？</h2>
    {saved.length === 1 && prior ? <strong>《{prior.document.title}》</strong> :
      <select aria-label="选择追加到哪篇笔记" value={prior ? id : ""} onChange={e => select(e.target.value)}>
        {!prior && <option value="">原笔记已变化，请重新选择</option>}
        {saved.map(n => <option key={n.id} value={n.id}>
          {n.document.title} · {n.document.section} · {n.document.pages.length} 轮 · {n.day}
        </option>)}
      </select>}
    {prior && <>
      <p>保留前 {count} 轮、原题图和你做的修改。每轮新问答单独一页。</p>
      <div className="kf-new-pages">{extra.map((p, i) => {
        const preview = roundPreview(p.question,p.answer);
        return <article key={p.originId}>
          <strong>{count+i+1}　{preview.question}</strong>
          <div>{preview.answer}</div>
          {p.picture && <img src={p.picture} loading="lazy" alt="新增题图"/>}
        </article>;
      })}</div>
      <p>本次新增 {extra.length} 轮{photos ? "、"+photos+" 张题图" : ""}。{missing ? missing+" 张新题图不可用。" : ""}
        {sync ? "保存后将同步到 GitHub。" : "仅在本机保存。"}不调用模型。</p>
    </>}
    <div className="kf-actions">
      <button onClick={cancel}>取消</button>
      <button onClick={separate}>整段另存</button>
      <button className="primary" disabled={!prior} onClick={() => prior && save(continueNote(prior,draft))}>
        追加 {extra.length} 轮
      </button>
    </div>
  </dialog>;
}

// 标题、目录和页内容均可编辑，不能据此判定同源或覆盖旧文。
export function DuplicateNote({
  saved,
  draft,
  choose,
  cancel,
}: {
  saved: SavedNote[];
  draft: Entry;
  choose: (entry: Entry) => void;
  cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [number, select] = useState(0);
  const [append, toggle] = useState(false);
  const prior = saved[number];
  const different = !prior.text.includes(draft.text);
  const missing = prior.document.pages.filter(
    (p, i) => p.missing && draft.document!.pages[i].picture,
  ).length;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="kf-duplicate"
      aria-label="同源笔记"
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <h2>这组问答已经保存过</h2>
      {saved.length > 1 ? (
        <select
          aria-label="选择要更新的笔记"
          value={number}
          onChange={(e) => {
            select(Number(e.target.value));
            toggle(false);
          }}
        >
          {saved.map((n, i) => (
            <option key={n.id} value={i}>
              {i + 1}. {n.document.title} · {n.document.section} · {n.day}
            </option>
          ))}
        </select>
      ) : (
        <strong>
          《{prior.document.title}》 · {prior.document.section} · {prior.day}
        </strong>
      )}
      <p>
        更新会保留原文、分区、问答、题图、标签和引用，来源指向本次回答。确认保存后才写入。
      </p>
      {!!missing && <p>将补齐 {missing} 张原先缺失的题图。</p>}
      {!prior.document.tags && <p>已有内容未打标，将带入本次标签供核对。</p>}
      {different ? (
        <>
          <label>
            <input
              type="checkbox"
              checked={append}
              onChange={(e) => toggle(e.target.checked)}
            />
            把本次整理追加到核心笔记末尾
          </label>
          <div className="kf-excerpt">{draft.text}</div>
        </>
      ) : (
        <p>已有相同正文，无需追加。</p>
      )}
      <div className="kf-actions">
        <button onClick={cancel}>取消</button>
        <button onClick={() => choose(draft)}>另存一篇</button>
        <button
          className="primary"
          onClick={() => choose(updateDraft(prior, draft, append))}
        >
          更新已有笔记
        </button>
      </div>
    </dialog>
  );
}

export function NoteMetadata({
  showTags,
  doc,
  index,
  text,
  question,
  change,
}: {
  doc: StudyDocument;
  text: string;
  question: string;
  index: number;
  change: (next: StudyDocument) => void;
  showTags?:(tag:string)=>void;
}) {
  const core = index === -1;
  const tags =
    (core
      ? (doc.tags ?? doc.pages.flatMap((p) => p.tags ?? []))
      : doc.pages[index].tags) ?? [];
  const points = doc.points ?? [];
  const [draft, type] = useState<string>();
  const [lines, edit] = useState<string>();
  const start = useRef(doc);
  const [showLocal, show] = useState(false);
  const preview = useMemo(
    () => (showLocal ? localTagPreview(doc, index, text, question) : null),
    [showLocal, doc, index, text, question],
  );
  return (
    <details
      className="kf-meta"
      onToggle={(e) => {
        if (!e.currentTarget.open) show(false);
      }}
    >
      <summary title="查看和编辑标签、知识点">
        <Tags />
        {tags.length > 0 && (
          <span title={tags.join("、")}>
            {tags
              .slice(0, 3)
              .map((t) => "#" + t)
              .join("  ")}
            {tags.length > 3 && " +" + (tags.length - 3)}
          </span>
        )}
        <b>{tags.length ? "编辑标签" : "添加标签"}</b>
        {core && <small>知识点 {points.length}</small>}
        <ChevronDown />
      </summary>
      <div className="kf-body">
        <label>
          {core ? "全篇标签" : "本页标签"}
          <input
            aria-label={core ? "全篇标签" : "本页标签"}
            placeholder="用逗号分隔，如 TCP，快速重传"
            value={draft ?? tags.join("，")}
            onFocus={() => {
              start.current = doc;
            }}
            onChange={(e) => {
              type(e.target.value);
              // 在一次输入期间始终从聚焦时的逐页标签计算，避免改写中间态误删其他页。
              change(
                editNoteTags(
                  start.current,
                  index,
                  e.target.value.split(/[,，、;；\n]/),
                ),
              );
            }}
            onBlur={() => type(undefined)}
          />
        </label>
        {draft
          ?.split(/[,，、;；\n]/)
          .some((part) => part.trim() && !normalizeTags([part]).length) && (
          <small role="alert">
            请检查无效标签，单项最多 40 个字符，路径和链接不会保存为标签。
          </small>
        )}
        <div className="kf-pills">
          {tags.map((tag) => (
            <span className="kf-tag-actions" key={tagKey(tag)}>
            {showTags&&<button type="button" aria-label={"查看标签 "+tag} aria-haspopup="dialog"
              title={"查看同标签的问答和笔记 · "+tag} onClick={()=>showTags(tag)}>#{tag}</button>}
            <button type="button"
              aria-label={"移除标签 " + tag}
              title={"移除标签 "+tag}
              onClick={() =>
                change(
                  editNoteTags(
                    doc,
                    index,
                    tags.filter((v) => v !== tag),
                  ),
                )
              }
            >
              {!showTags&&tag} <X />
            </button>
            </span>
          ))}
        </div>
        <small>
          {core
            ? "用逗号分隔。从全篇移除标签会同时移除各页的同名标签，原对话不变。"
            : "用逗号分隔。本页标签会同时用于全篇检索。"}
        </small>
        <div className="kf-pills">
          <button aria-expanded={showLocal} onClick={() => show(!showLocal)}>
            {showLocal ? "收起建议" : "本机建议"}
          </button>
          {preview && !preview.changes.length && (
            <small>当前内容没有新的标签建议。</small>
          )}
        </div>
        {preview && preview.changes.length > 0 && (
          <>
            <div className="kf-additions">
              {preview.changes.map(({ page, tags }) => (
                <small key={page}>
                  {page < 0 ? "全篇" : "问答 " + (page + 1)} 新增{" "}
                  {tags.map((t) => "#" + t).join(" ")}
                </small>
              ))}
            </div>
            <button
              onClick={() => {
                change(preview.next);
                show(false);
              }}
            >
              采纳建议
            </button>
          </>
        )}
        {core && (
          <label>
            知识点
            <textarea
              aria-label="知识点"
              rows={Math.min(7, Math.max(2, points.length + 1))}
              value={lines ?? points.join("\n")}
              placeholder="每行一条可复习的陈述"
              onChange={(e) => {
                edit(e.target.value);
                change({
                  ...doc,
                  points: [
                    ...new Set(
                      e.target.value
                        .split("\n")
                        .map((v) => v.trim())
                        .filter(Boolean),
                    ),
                  ],
                });
              }}
              onBlur={() => edit(undefined)}
            />
          </label>
        )}
      </div>
    </details>
  );
}

export function FilingSettings({
  doc,
  filing,
  move,
  rules,
  omit,
  selected,
  select,
}: {
  doc: StudyDocument;
  filing: Filing;
  move: (path: string) => void;
  rules: FilingRule[];
  omit?: (rule: FilingRule) => void;
  selected: string[];
  select: (tags: string[]) => void;
}) {
  const tags = normalizeTags(doc.tags ?? []);
  const section = sectionPath(doc.section);
  const chosen = !!selected.length;
  const specific = topicTags(selected);
  const replace =
    chosen &&
    rules.some(
      (r) => ruleKey(r.tags) === ruleKey(selected) && r.section !== section,
    );
  return (
    <details className="kf-filing">
      <summary>
        归档建议{omit && "与规则"}
        {chosen && " · 待记住"}
        <ChevronDown />
      </summary>
      <div className="kf-body">
        <strong>建议归入 {filing.section}</strong>
        <small>{filing.reason}</small>
        <div className="kf-pills">
          {[filing.section, ...filing.candidates]
            .filter((s) => s !== section)
            .map((s) => (
              <button key={s} onClick={() => move(s)}>
                改到 {s}
              </button>
            ))}
        </div>
        {omit && (
          <>
            {!!topicTags(tags).length && section && section !== "待整理" && (
              <label className="kf-check">
                <input
                  type="checkbox"
                  checked={chosen}
                  onChange={(e) =>
                    select(e.target.checked ? topicTags(tags) : [])
                  }
                />
                以后同类也放这里
              </label>
            )}
            {chosen && (
              <>
                <small>以后同时含有所选标签的笔记将优先归入「{section}」</small>
                <div className="kf-pills">
                  {tags.map((t) => (
                    <button
                      key={t}
                      aria-pressed={selected.includes(t)}
                      disabled={specific.length === 1 && specific[0] === t}
                      onClick={() =>
                        select(
                          selected.includes(t)
                            ? selected.filter((s) => s !== t)
                            : [...selected, t],
                        )
                      }
                    >
                      #{t}
                    </button>
                  ))}
                </div>
                {replace && <small>保存后将替换相同组合的旧规则。</small>}
              </>
            )}
            {!!rules.length && (
              <>
                <strong>已记住的规则</strong>
                {rules.map((r, i) => (
                  <div className="kf-rule" key={i}>
                    <span>
                      {r.tags.join(" + ")} → {r.section}
                    </span>
                    <button onClick={() => omit(r)}>撤回规则</button>
                  </div>
                ))}
              </>
            )}
            <small>
              规则随笔记一起保存，仅影响以后归档。选择具体主题和分区后可以记住规则。
            </small>
          </>
        )}
      </div>
    </details>
  );
}

export function RelatedSuggestions({
  items,
  index,
  add,
}: {
  items: Related[];
  index: number;
  add: (link: PageLink) => void;
}) {
  const [ignored, ignore] = useState<string[]>([]);
  const visible = items.filter((r) => !ignored.includes(r.target.id));
  return (
    <details className="kf-related">
      <summary>
        <Link2 />
        相关笔记 {visible.length}
        <ChevronDown />
      </summary>
      <div className="kf-body">
        {visible.map(({ target, page, reason }) => (
          <div className="kf-rule" key={target.id}>
            <span>
              <strong>
                《{target.document.title}》 ·{" "}
                {page < 0 ? "核心笔记" : "问答 " + (page + 1)}
              </strong>
              <small>
                {target.document.section} · {reason}
              </small>
              {page >= 0 && (
                <small>
                  {target.document.pages[page].question.slice(0, 80)}
                </small>
              )}
            </span>
            <button
              onClick={() => add({ from: index, noteId: target.id, page })}
            >
              加入引用
            </button>
            <button onClick={() => ignore([...ignored, target.id])}>
              忽略
            </button>
          </div>
        ))}
        {ignored.length > 0 && (
          <button onClick={() => ignore([])}>显示已忽略的建议</button>
        )}
        <small>选择后可在「引用」里查看和移除，保存笔记后生效。</small>
      </div>
    </details>
  );
}
