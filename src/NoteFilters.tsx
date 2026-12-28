import { useState, useMemo } from "react";
import { ChevronDown, Tags, X } from "lucide-react";
import { tagKey } from "./answerKnowledge";
import {
  noteQuery,
  parseNoteQuery,
  tagCounts,
  noteTags,
  noteMatches,
} from "./noteSearch";
import type { Entry } from "./model";
import "./noteFilters.css";

type Props = { term: string; search: (value: string) => void };
function toggle(term: string, label: string) {
  const q = parseNoteQuery(term);
  const selected = q.tags.filter((t) => tagKey(t) !== tagKey(label));
  return noteQuery({
    ...q,
    tags: selected.length === q.tags.length ? [...q.tags, label] : selected,
  });
}

export function NoteFilters({
  notes,
  term,
  search,
  compact = false,
}: Props & { notes: Entry[]; compact?: boolean }) {
  const [expanded, show] = useState(!compact);
  const [all, showAll] = useState(false);
  const counts = useMemo(() => tagCounts(notes), [notes]);
  const q = useMemo(() => parseNoteQuery(term), [term]);
  const chosen = q.tags.map(tagKey);
  if (!counts.length && !chosen.length) return null;
  const limit = compact ? counts.length : 6;
  const visible = expanded ? (all ? counts : counts.slice(0, limit)) : [];
  const extra = q.tags.filter(
    (t) => !visible.some(({ label }) => tagKey(label) === tagKey(t)),
  );
  return (
    <div
      className="nt-filter"
      data-compact={compact}
      role="group"
      aria-label="按标签筛选"
    >
      <div className="nt-head">
        <button
          className="nt-toggle"
          aria-expanded={expanded}
          onClick={() => show(!expanded)}
        >
          <Tags />
          标签{chosen.length > 0 ? " · " + chosen.length : ""}
          <ChevronDown />
        </button>
        {chosen.length > 1 && (
          <button
            className="nt-mode"
            title={
              q.any
                ? "匹配任一选中标签，点击改为同时满足"
                : "同时满足所有标签，点击改为任一"
            }
            onClick={() => search(noteQuery({ ...q, any: !q.any }))}
          >
            {q.any ? "任一满足" : "同时满足"}
          </button>
        )}
        {chosen.length > 0 && (
          <button
            className="nt-clear"
            title="保留关键词，清除标签"
            aria-label="清除标签"
            onClick={() => search(q.text)}
          >
            <X />
            清除
          </button>
        )}
      </div>
      {(visible.length > 0 || extra.length > 0) && (
        <div className="nt-tags">
          {[
            ...extra.map((label) => ({
              label,
              count:
                counts.find((v) => tagKey(v.label) === tagKey(label))?.count ??
                0,
            })),
            ...visible,
          ].map(({ label, count }) => (
            <button
              aria-pressed={chosen.includes(tagKey(label))}
              key={label}
              title={"#" + label + " · " + count + " 篇"}
              aria-label={"筛选标签 " + label}
              onClick={() => search(toggle(term, label))}
            >
              <span>#{label}</span>
              <small>{count}</small>
            </button>
          ))}
          {expanded && !all && limit > 0 && counts.length > limit && (
            <button onClick={() => showAll(true)}>更多</button>
          )}
        </div>
      )}
    </div>
  );
}

export function NoteChips({ note, term, search }: Props & { note: Entry }) {
  const tags = noteTags(note);
  if (!tags.length) return null;
  const selected = parseNoteQuery(term).tags.map(tagKey);
  return (
    <div className="nt-tags nt-row">
      {tags.slice(0, 6).map((label) => (
        <button
          key={label}
          aria-pressed={selected.includes(tagKey(label))}
          title={"#" + label}
          onClick={() => search(toggle(term, label))}
        >
          <span>#{label}</span>
        </button>
      ))}
      {tags.length > 6 && (
        <small title={tags.slice(6).join(" · ")}>+{tags.length - 6}</small>
      )}
    </div>
  );
}

// 复用目录的命中顺序，摘要与阅读器首屏保持一致。
export function ListPreview({
  note,
  term,
  onlyPage,
}: {
  onlyPage?: boolean;
  note: Entry;
  term: string;
}) {
  const tags = noteTags(note);
  const hit = term ? noteMatches(note, term).next().value : undefined;
  const index = typeof hit === "number" ? hit : -1;
  const page = note.document?.pages[index];
  const q = parseNoteQuery(term);
  const label = page
    ? (page.excerpt ? "摘录 " : "问答 ") + (index + 1) + " · " + page.question.slice(0, 60)
    : "";
  if (!label && (onlyPage || !tags.length)) return null;
  return (
    <span className="nt-preview" title={label || tags.join(" · ")}>
      {label ||
        tags
          .slice()
          .sort(
            (a, b) => Number(q.tags.includes(b)) - Number(q.tags.includes(a)),
          )
          .map((t) => "#" + t)
          .join("  ")}
    </span>
  );
}
