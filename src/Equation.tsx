import { lazy, Suspense, useRef } from "react";
const Formula = lazy(() => import("./Formula"));

export function Equation({
  tex,
  block = false,
}: {
  tex: string;
  block?: boolean;
}) {
  return (
    <Suspense fallback={<span>{tex}</span>}>
      <Formula tex={tex} block={block} />
    </Suspense>
  );
}
const templates = [
  ["分数", "\\frac{a}{b}"],
  ["根号", "\\sqrt{x}"],
  ["上标", "x^{2}"],
  ["下标", "x_{i}"],
  ["求和", "\\sum_{i=1}^{n} i"],
  ["积分", "\\int_{a}^{b} f(x)\\,dx"],
  ["矩阵", "\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}"],
];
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
    const a = el.selectionStart;
    onChange(value.slice(0, a) + t + value.slice(el.selectionEnd));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + t.length, a + t.length);
    });
  }
  return (
    <div className="nf-edit">
      <div className="nf-preview" aria-label="公式预览">
        <Equation block tex={value} />
      </div>
      <div className="nr-actions">
        <strong>LaTeX</strong>
        {templates.map(([name, tex]) => (
          <button
            key={name}
            title={tex}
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
