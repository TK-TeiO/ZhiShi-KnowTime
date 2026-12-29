import { useRef } from "react";
import { putTemplate, texTemplates } from "./noteSnippets";
// The user may go offline before opening a note. Load the renderer and styles
// with the application so an unavailable dynamic chunk cannot unmount the editor.
import Formula from "./Formula";

export function Equation({
  tex,
  block = false,
}: {
  tex: string;
  block?: boolean;
}) {
  return <Formula tex={tex} block={block} />;
}
export function EquationInput({
  value,
  onChange,
  blur,
}: {
  value: string;
  onChange: (v: string) => void;
  blur: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  function insert(t: string) {
    const el = field.current!;
    const next=putTemplate(value,el.selectionStart,el.selectionEnd,t);
    onChange(next.value);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.start,next.end);
    });
  }
  return (
    <div className="nf-edit">
      <div className="nf-preview" aria-label="公式预览">
        {value.trim()?<Equation block tex={value} />:<small>选一个模板开始，或选中已有表达式再套用模板。</small>}
      </div>
      <div className="nr-actions">
        <strong>LaTeX</strong>
        {texTemplates.map(([name, tex]) => (
          <button
            key={name}
            title={tex.replaceAll("#","")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert(tex)}
          >
            {name}
          </button>
        ))}
      </div>
      <textarea
        aria-label="公式源码"
        placeholder="输入公式，或点上方符号插入"
        spellCheck={false}
        value={value}
        ref={field}
        onBlur={blur}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
