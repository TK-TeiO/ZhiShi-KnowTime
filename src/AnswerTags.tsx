import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { normalizeTags, type Knowledge } from "./answerKnowledge";
import "./answerTags.css";

const sourceName = { local: "本机建议", ai: "AI 建议", manual: "手动修改" };

type Props = {
  knowledge: Knowledge;
  showTags:(tag:string)=>void;
  onSave: (next: Knowledge) => void;
};

export function AnswerTags({ knowledge, onSave, showTags }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [edit, setEdit] = useState(false);
  const { tags, points, source } = knowledge;
  const more = tags.length > 3 || !!points.length;
  return (
    <div className="answer-tags" data-search-ignore>
      <div className="answer-tag-row">
        {(expanded ? tags : tags.slice(0, 3)).map((tag) => (
          <button type="button" className="answer-tag" key={tag} title={"查看同标签的问答和笔记 · "+tag}
            aria-label={"查看标签 "+tag} aria-haspopup="dialog" onClick={()=>showTags(tag)}>
            #{tag}
          </button>
        ))}
        {more && (
          <button
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? "收起"
              : [
                  tags.length > 3 && "+" + (tags.length - 3),
                  !!points.length && points.length + " 条要点",
                ]
                  .filter(Boolean)
                  .join(" · ")}
            {expanded ? <ChevronUp /> : <ChevronDown />}
          </button>
        )}
        <button onClick={() => setEdit(true)}>编辑标签</button>
        {(!!tags.length || !!points.length) && (
          <span>{sourceName[source]}</span>
        )}
      </div>
      {expanded && !!points.length && (
        <ul>
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      )}
      {edit && (
        <TagEditor
          knowledge={knowledge}
          close={() => setEdit(false)}
          onSave={(next) => {
            onSave(next);
            setEdit(false);
          }}
        />
      )}
    </div>
  );
}

function TagEditor({
  knowledge,
  close,
  onSave,
}: Omit<Props, "showTags"> & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [tags, setTags] = useState(knowledge.tags);
  const [pending, setPending] = useState("");
  const [value, setValue] = useState(knowledge.points.join("\n"));
  const [error, warn] = useState("");
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    input.current?.focus();
    return () => el.close();
  }, []);

  function combine() {
    const parts = pending
      .split(/[,，、;；]|\s+(?=[#＃])/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.some((part) => !normalizeTags([part]).length)) {
      warn("标签需含文字或数字，最多 40 字，不能含网址或路径。");
      return;
    }
    return normalizeTags([...tags, ...parts]);
  }
  function add() {
    const next = combine();
    if (next) {
      setTags(next);
      setPending("");
      warn("");
    }
    input.current?.focus();
  }
  function save() {
    const next = combine();
    if (!next) return;
    const points = [
      ...new Set(
        value
          .split("\n")
          .map((p) => p.trim())
          .filter(Boolean),
      ),
    ];
    if (points.some((point) => point.length > 180)) {
      warn("每条要点最多 180 字，请分行填写。");
      return;
    }
    onSave({ tags: next, points, source: "manual" });
  }
  return (
    <dialog
      ref={dialog}
      className="answer-tag-editor"
      aria-label="编辑标签和要点"
      onCancel={close}
    >
      <div className="answer-tag-title">
        <strong>编辑标签和要点</strong>
        <button aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="answer-tag-row">
        {tags.map((tag) => (
          <button
            key={tag}
            className="answer-tag"
            aria-label={"移除标签 " + tag}
            onClick={() => setTags(tags.filter((other) => other !== tag))}
          >
            #{tag}
            <X />
          </button>
        ))}
      </div>
      <div className="answer-tag-input">
        <input
          ref={input}
          aria-label="新增标签"
          value={pending}
          placeholder="输入标签，多个标签用逗号或 # 分隔"
          onChange={(e) => {
            setPending(e.target.value);
            warn("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add();
            }
          }}
        />
        <button onClick={add} aria-label="添加标签">
          <Plus />
          添加
        </button>
      </div>
      <label>
        要点
        <textarea
          rows={5}
          placeholder="每行一条，可留空"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            warn("");
          }}
        />
      </label>
      {error && <div role="alert">{error}</div>}
      <div className="answer-tag-actions">
        <small>只修改这条回答，已保存的笔记不变。</small>
        <button onClick={close}>取消</button>
        <button className="primary" onClick={save}>
          保存修改
        </button>
      </div>
    </dialog>
  );
}
