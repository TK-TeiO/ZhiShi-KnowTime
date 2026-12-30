import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Frame, useNativeControls } from "./SmartUI";
import type { NativeSnapshot } from "./nativeDemoState";
import {
  analyzeFunction, emptyQuiz, quizResult, sortingSteps, submitQuiz, validValues,
  type FunctionPlot, type Quiz, type Sorting, type Teaching,
} from "./teachingDemos.ts";
import "./teachingDemos.css";

type Props<T extends Teaching> = {spec: T; Frame: typeof Frame; useControls: typeof useNativeControls};
const fill = (ratio: number) => ({"--fill": 100 * ratio + "%"} as CSSProperties);

export function QuizView({spec, Frame, useControls}: Props<Quiz>) {
  const [text, setText] = useState<string[]>([]);
  const [missing, warn] = useState(-1);
  function clear() { setText([]); warn(-1); }
  const [view, update, resume] = useControls(spec, emptyQuiz(spec), clear);
  const {submitted, responses} = view;
  const {results, score, summary} = quizResult(spec, view);
  const id = useId();
  const quiz = useRef<HTMLDivElement>(null);
  function submit() {
    const result = submitQuiz(spec, view, text);
    if (typeof result === "number") {
      warn(result);
      quiz.current?.querySelectorAll("fieldset")[result]?.querySelector("input")?.focus();
      return;
    }
    clear();
    update(result);
    quiz.current?.scrollIntoView({block: "start"});
  }
  return <Frame title={spec.title} summary={summary} resume={resume}>
    <div className="td-panel td-quiz" ref={quiz}>
      <small>按出题方的参考答案在本机核对，每题 1 分，不计入复习。填空原文不保存、不发送，重开后未交卷的填空需重填。</small>
      {submitted && <strong role="status" className="td-score">{score}</strong>}
      {spec.items.map((item, i) => {
        const value = responses[i], result = results[i];
        const selected = Array.isArray(value) ? value : [];
        const single = item.type === "single";
        return <fieldset key={i} disabled={submitted} className={missing === i ? "td-missing" : ""}>
          <legend><b>{i+1} · {item.type === "blank" ? "填空" : single ? "单选" : "多选"}</b> {item.question}</legend>
          {item.type === "blank" ? !submitted && <input type="text" aria-label={item.question}
            placeholder="填写答案（区分大小写）" autoComplete="off" spellCheck={false} maxLength={120}
            value={text[i] ?? ""} onChange={e => {
              const next = text.slice();
              next[i] = e.target.value;
              setText(next);
              warn(-1);
            }}/> : item.options.map((option,j) =>
            <label key={j} className="td-choice">
              <input type={single ? "radio" : "checkbox"} name={id+"-"+i} checked={selected.includes(j)}
                onChange={e => {
                  const next = responses.slice();
                  next[i] = single ? [j] : e.target.checked ? [...selected,j] : selected.filter(n => n !== j);
                  update({...view, responses: next});
                  warn(-1);
                }}/>
              {"ABCDEFGH"[j]}. {option}
            </label>)}
          {missing === i && <div className="td-warning" role="alert">请先完成第 {i+1} 题</div>}
          {result && <div className={result.right ? "td-right" : "td-wrong"}>
            <strong>{result.right ? "正确" : "错误"}</strong> · 参考答案 {result.answer}
            <div>解析　{item.explanation}</div>
          </div>}
        </fieldset>;
      })}
      <div className="td-row">
        <button type="button" className="td-action" onClick={submitted ? () => {
          clear(); update(emptyQuiz(spec)); quiz.current?.scrollIntoView({block:"start"});
        } : submit}>{submitted ? "重做" : "交卷"}</button>
        {!submitted && <small>多选需全部选对，不能多选或漏选。</small>}
      </div>
    </div>
  </Frame>;
}

const fmt = (n: number) => String(Number(n.toPrecision(7)));
function polynomial(a: number, b: number, c: number) {
  let value = "";
  for (const [n, term] of [[a,"x²"],[b,"x"],[c,""]] as const) {
    if (!n) continue;
    value += value ? (n > 0 ? " + " : " − ") : n < 0 ? "−" : "";
    value += (term && Math.abs(n) === 1 ? "" : Math.abs(n)) + term;
  }
  return "y = " + (value || "0");
}

export function FunctionView({spec, Frame, useControls}: Props<FunctionPlot>) {
  const initial = {kind: spec.kind, a: spec.a, b: spec.b, c: spec.c, x: spec.x};
  const [view, update, resume] = useControls(spec, initial);
  const {a,b,c,x} = view;
  const {vertex, roots, zero, slope, y} = analyzeFunction(view);
  const point = (x: number,y: number) => "(" + fmt(x) + ", " + fmt(y) + ")";
  const title = polynomial(a,b,c);
  const details = [
    vertex ? "顶点 " + point(vertex.x, vertex.y) : b ? "一次函数，无顶点" : "常函数，无顶点",
    "与 x 轴" + (zero ? "重合" : roots.length ? "相交于 " + roots.map(r => point(r,0)).join("、") : "无交点"),
    "与 y 轴相交于 " + point(0,c),
    "切点 " + point(x,y) + " · 斜率 2ax + b = " + fmt(slope),
  ];
  const rx = Math.max(4, Math.ceil(Math.abs(x) * 1.2));
  const ry = Math.max(4, Math.ceil(1.3 * Math.max(Math.abs(y), Math.abs(c),
    vertex && Math.abs(vertex.x) <= rx ? Math.abs(vertex.y) : 0, Math.abs(a)*4)));
  const px = (t: number) => 240 + 216*t/rx;
  const py = (v: number) => 125 - 102*v/ry;
  const f = (t: number) => a*t*t + b*t + c;
  const tangent = (t: number) => y + slope*(t-x);
  // Quadratic Bézier control is the intersection of the endpoint tangents.
  const path = "M24 " + py(f(-rx)) + " Q240 " + py(c-a*rx*rx) + " 456 " + py(f(rx));
  return <Frame title={spec.title} summary={[spec.title,title,...details].join("\n")} resume={resume}>
    <div className="td-panel td-function">
      <div className="td-row"><strong>{title}</strong><span>虚线为切线</span>
        <button type="button" onClick={() => update(initial)}>恢复原题</button></div>
      <svg viewBox="0 0 480 250" role="img" aria-label={[title,...details].join("，")}>
        <g stroke="var(--si-hair)" strokeOpacity=".45">
          {[-4,-3,-2,-1,1,2,3,4].map(i => <path key={i} d={"M"+px(rx*i/4)+" 23v204 M24 "+py(ry*i/4)+"h432"}/>)}
        </g>
        <path d="M24 125H456M240 23V227" stroke="currentColor"/>
        <g fill="currentColor" fontSize="13" textAnchor="middle">
          <text x="24" y="142">{-rx}</text><text x="456" y="142">{rx}</text>
          <text x="240" y="16">{ry}</text><text x="240" y="243">{-ry}</text>
          <text x="229" y="142">0</text><text x="470" y="129">x</text><text x="254" y="31">y</text>
        </g>
        <svg x="24" y="23" width="432" height="204" viewBox="24 23 432 204" overflow="hidden">
          <path d={path} fill="none" stroke="var(--si-blue)" strokeWidth="3"/>
          <line x1="24" x2="456" y1={py(tangent(-rx))} y2={py(tangent(rx))}
            stroke="var(--si-hot)" strokeDasharray="7 5" strokeWidth="2"/>
        </svg>
        {roots.filter(r => Math.abs(r)<=rx).map((r,i) => <circle key={i} cx={px(r)} cy="125" r="4" fill="var(--si-blue)"/>)}
        {vertex && Math.abs(vertex.x)<=rx && <circle cx={px(vertex.x)} cy={py(vertex.y)} r="5" fill="var(--si-teal)"/>}
        <circle cx={px(x)} cy={py(y)} r="6" stroke="var(--surface)" strokeWidth="2" fill="var(--si-hot)"/>
      </svg>
      <div className="td-sliders">{(["a","b","c","x"] as const).map(k =>
        <label key={k}>{k} = {view[k]}
          <input type="range" min="-10" max="10" step="0.01" aria-label={k} style={fill((view[k]+10)/20)}
            value={view[k]} onChange={e => update({...view, [k]: e.target.valueAsNumber})}/>
        </label>)}</div>
      <div className="td-details">{details.map(line => <div key={line}>{line}</div>)}</div>
      <small>拖动 x 移动切点。坐标轴自动缩放，交点和顶点可能在画面外，数值最多显示 7 位有效数字。</small>
    </div>
  </Frame>;
}

const algorithms = { bubble: "冒泡排序", insertion: "插入排序" };
export function SortingView({spec, Frame, useControls}: Props<Sorting>) {
  const [playing, play] = useState(false);
  const [draft, edit] = useState<string>();
  const [error, warn] = useState(false);
  function reset() { play(false); edit(undefined); warn(false); }
  const initial = {kind: spec.kind, algorithm: spec.algorithm, values: spec.values, index: 0};
  const [view, update, resume] = useControls<Extract<NativeSnapshot,{kind:"sorting"}>>(spec, initial, reset);
  const {algorithm, values, index} = view;
  const frames = useMemo(() => sortingSteps(algorithm, values), [algorithm, values]);
  const {cells, left, detail, comparisons, swaps} = frames[index];
  const last = frames.length - 1;
  useEffect(() => {
    if (!playing) return;
    if (index === last) { play(false); return; }
    const timer = setTimeout(() => update(prev => ({...prev, index: prev.index+1})), 850);
    return () => clearTimeout(timer);
  }, [playing, index, last, update]);
  function jump(index: number) { play(false); update({...view, index}); }
  function calculate() {
    const tokens = (draft ?? values.join(", ")).trim().split(/\s*[,，、]\s*|\s+/);
    const next = tokens.map(Number);
    if (!tokens.every(t => /^[+-]?\d+$/.test(t)) || !validValues(next)) { warn(true); return; }
    reset();
    update({...view, values: next, index: 0});
  }
  const counts = "比较 " + comparisons + " 次 · 交换 " + swaps + " 次";
  const summary = [spec.title, algorithms[algorithm], "原数组 " + values.join(", "),
    "当前 " + cells.map(c => c.value + "[" + c.origin + "]").join(" "), counts, detail].join("\n");
  return <Frame title={spec.title} summary={summary} resume={resume}>
    <div className="td-panel td-sort">
      <div className="td-row">
        <select aria-label="排序算法" value={algorithm} onChange={e => {
          play(false); update({...view, algorithm: e.target.value === "bubble" ? "bubble" : "insertion", index: 0});
        }}><option value="bubble">冒泡排序</option><option value="insertion">插入排序</option></select>
        <input aria-label="排序数据" type="text" maxLength={160} value={draft ?? values.join(", ")}
          onChange={e => {play(false); edit(e.target.value); warn(false);}}
          onKeyDown={e => {if (e.key === "Enter" && !e.nativeEvent.isComposing) {e.preventDefault(); calculate();}}}/>
        <button type="button" onClick={calculate}>重新计算</button>
        <button type="button" onClick={() => {reset(); update(initial);}}>恢复原题</button>
      </div>
      {error && <span role="alert" className="td-warning">请输入 2 至 16 个 −9999 到 9999 的整数，用逗号或空格分隔。</span>}
      <div className="td-cells">{cells.map(({value, origin}, i) =>
        <span key={origin} className={left >= 0 && (i === left || i === left+1) ? "td-active" : ""}>
          {value}<sub>{origin}</sub>
        </span>)}</div>
      <div className="td-row"><strong>{counts}</strong><span>{index===last ? "排序完成" : "第 "+index+" / "+last+" 步"}</span></div>
      <div className="td-details">{detail}</div>
      <div className="td-row">
        <button type="button" onClick={() => jump(index-1)} disabled={!index}>上一步</button>
        <button type="button" className="td-action" onClick={() => {
          if (index === last) jump(0);
          play(!playing);
        }}>{playing ? "暂停" : "播放"}</button>
        <button type="button" onClick={() => jump(index+1)} disabled={index===last}>下一步</button>
        <input type="range" aria-label="排序进度" value={index} min="0" max={last} style={fill(index/last)}
          onChange={e => jump(e.target.valueAsNumber)}/>
      </div>
      <small>每步比较一次，高亮显示比较后的两个数，下标为原位置。{algorithm === "bubble" ?
        "每轮向右冒泡，整轮无交换时提前结束。" : "采用相邻交换法，把新数向左插入已有序的区间。"}</small>
    </div>
  </Frame>;
}
