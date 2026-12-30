type Question = { question: string; explanation: string } & (
  | { type: "single" | "multiple"; options: string[]; correct: number[] }
  | { type: "blank"; accepted: string[] }
);
export type Quiz = { kind: "quiz"; title: string; items: Question[] };
export type Coefficients = { a: number; b: number; c: number; x: number };
export type FunctionPlot = { kind: "function-plot"; title: string } & Coefficients;
export type Algorithm = "bubble" | "insertion";
export type Sorting = { kind: "sorting"; title: string; algorithm: Algorithm; values: number[] };
export type Teaching = Quiz | FunctionPlot | Sorting;

export const normalizeAnswer = (s: string) => s.normalize("NFKC").trim();
function label(s: unknown, limit: number): s is string {
  return typeof s === "string" && s.length <= limit && !!normalizeAnswer(s) && !/[\u0000-\u001f\u007f]/.test(s);
}
function labels(xs: unknown, min: number): xs is string[] {
  return Array.isArray(xs) && xs.length >= min && xs.length <= 8 &&
    xs.every(s => label(s, 120)) && new Set(xs.map(normalizeAnswer)).size === xs.length;
}
export function validIndices(xs: unknown, count: number, single: boolean, required = true): xs is number[] {
  return Array.isArray(xs) && (!required || xs.length > 0) && xs.length <= (single ? 1 : count) &&
    xs.every(i => Number.isInteger(i) && i >= 0 && i < count) && new Set(xs).size === xs.length;
}
export function validValues(xs: unknown): xs is number[] {
  return Array.isArray(xs) && xs.length >= 2 && xs.length <= 16 &&
    xs.every(v => Number.isInteger(v) && Math.abs(v) <= 9999);
}
export function coefficient(n: unknown): n is number {
  return typeof n === "number" && Math.abs(n) <= 10 && Math.round(n * 100) / 100 === n;
}

export function readTeaching(data: Record<string, unknown>, title: string): Teaching | undefined {
  const {kind, algorithm, values, a, b, c, x = 1} = data;
  if (kind === "sorting" && (algorithm === "bubble" || algorithm === "insertion") && validValues(values))
    return { kind, title, algorithm, values };
  if (kind === "function-plot" && coefficient(a) && coefficient(b) && coefficient(c) && coefficient(x))
    return { kind, title, a, b, c, x };
  if (kind !== "quiz" || !Array.isArray(data.items) || data.items.length < 1 || data.items.length > 10) return;
  const items: Question[] = [];
  for (const raw of data.items) {
    if (!raw || typeof raw !== "object") return;
    const {type, question, explanation, options, correct, accepted} = raw;
    if (!label(question, 600) || !label(explanation, 800)) return;
    if (type === "blank" && labels(accepted, 1)) {
      items.push({ type, question, explanation, accepted });
    } else if ((type === "single" || type === "multiple") && labels(options, 2) &&
      validIndices(correct, options.length, type === "single")) {
      items.push({ type, question, explanation, options, correct });
    } else return;
  }
  return { kind, title, items };
}

// Blank text stays in the component. A submitted result keeps only a yes/no
// verdict for each blank and the selected indices for each choice question.
export type QuizState = { kind: "quiz"; submitted: boolean; responses: (number[] | boolean | null)[] };
export function emptyQuiz(spec: Quiz): QuizState {
  return { kind: "quiz", submitted: false, responses: spec.items.map(i => i.type === "blank" ? null : []) };
}
export function submitQuiz(spec: Quiz, state: QuizState, text: string[]): QuizState | number {
  const responses = state.responses.slice();
  for (const [i, item] of spec.items.entries()) {
    const value = responses[i];
    if (item.type === "blank") {
      const answer = normalizeAnswer(text[i] ?? "");
      if (!answer) return i;
      responses[i] = item.accepted.some(s => normalizeAnswer(s) === answer);
    } else if (!validIndices(value, item.options.length, item.type === "single")) return i;
  }
  return { kind: "quiz", submitted: true, responses };
}
export function quizResult(spec: Quiz, state: QuizState) {
  const lines = [spec.title];
  const results = spec.items.map((item, i) => {
    lines.push((i + 1) + ". " + item.question);
    if (item.type !== "blank") lines.push(...item.options.map((s, j) => "ABCDEFGH"[j] + ". " + s));
    if (!state.submitted) return;
    const value = state.responses[i];
    const right = item.type === "blank" ? value === true : Array.isArray(value) &&
      value.length === item.correct.length && item.correct.every(idx => value.includes(idx));
    const answer = item.type === "blank" ? item.accepted.join(" 或 ") :
      item.correct.map(j => "ABCDEFGH"[j] + ". " + item.options[j]).join("、");
    lines.push((right ? "正确" : "错误") + " · 参考答案 " + answer, "解析 " + item.explanation);
    return { right, answer };
  });
  const score = "得分 " + results.filter(r => r?.right).length + " / " + results.length;
  if (state.submitted) lines.push(score);
  return { score, results, summary: lines.join("\n") };
}

export function analyzeFunction({a,b,c,x}: Coefficients) {
  // Exact hundredths make a repeated root distinguishable from two close roots.
  const [A,B,C,X] = [a,b,c,x].map(n => Math.round(n * 100));
  const delta = B * B - 4 * A * C;
  const roots = !A ? (B ? [-C / B] : []) : delta < 0 ? [] : delta === 0 ? [-B / (2*A)] :
    [(-B - Math.sqrt(delta)) / (2*A), (-B + Math.sqrt(delta)) / (2*A)].sort((p,q) => p-q);
  const vertex = A ? {x: -B / (2*A), y: -delta / (400*A)} : undefined;
  const y = (A*X*X + B*X*100 + C*10000) / 1e6;
  const slope = (2*A*X + B*100) / 1e4;
  return { roots, vertex, y, slope, zero: !A && !B && !C };
}

export function sortingSteps(algorithm: Algorithm, values: number[]) {
  const cells = values.map((value, origin) => ({value, origin}));
  let comparisons = 0, swaps = 0;
  const frame = (left: number, detail: string) => ({cells: cells.slice(), comparisons, swaps, left, detail});
  const frames = [frame(-1, "按从小到大排序。下标记录每个数在原数组中的位置，从 0 开始。")];
  function compare(i: number, round: number) {
    const a = cells[i], b = cells[i+1], exchange = a.value > b.value;
    comparisons++;
    if (exchange) {
      [cells[i], cells[i+1]] = [b, a];
      swaps++;
    }
    const action = a.value === b.value ? "相等，保留原顺序" : exchange ?
      (algorithm === "bubble" ? "左边更大，交换" : "右边更小，向左插入一格") :
      (algorithm === "bubble" ? "顺序正确，不交换" : "顺序正确，结束本轮插入");
    frames.push(frame(i, "第 " + round + " 轮 · 比较 " + a.value + " 和 " + b.value + "。"+action+"。"));
    return exchange;
  }
  for (let round = 1; round < cells.length; round++) {
    if (algorithm === "bubble") {
      const start = swaps;
      for (let i = 0; i < cells.length - round; i++) compare(i, round);
      if (swaps === start) break;
    } else {
      for (let i = round - 1; i >= 0; i--) if (!compare(i, round)) break;
    }
  }
  return frames;
}

export const teachingExamples = [
  {
    name: "随堂测验", section: "数学/函数", title: "读懂一条抛物线",
    question: "用三道题检查自己是否理解了 y = x² 的图像和斜率。",
    spec: { kind: "quiz", items: [
      { type: "single", question: "y = x² 的顶点在哪？", options: ["(0, 0)", "(1, 1)", "(0, 1)"], correct: [0],
        explanation: "平方值非负，只有 x = 0 时取得最小值 0。" },
      { type: "multiple", question: "哪些点在 y = x² 上？", options: ["(−2, 4)", "(1, 2)", "(3, 9)"], correct: [0,2],
        explanation: "把横坐标平方，依次得到 4、1、9。第二个点的纵坐标不符合。" },
      { type: "blank", question: "y = x² 在 x = 2 处的切线斜率是多少？", accepted: ["4","四"],
        explanation: "导数为 2x，代入 x = 2 得到 4。" },
    ] },
  },
  {
    name: "函数图像", section: "数学/函数", title: "从抛物线到切线",
    question: "移动切点观察斜率，再将 a 调到 0，图像会怎样变化？",
    spec: { kind: "function-plot", a: 1, b: -2, c: -3, x: 2 },
  },
  {
    name: "排序演示", section: "算法/排序", title: "冒泡与插入 · 相同的数会换位吗？",
    question: "追踪两个 3 的原下标，再换一种算法比较交换次数。",
    spec: { kind: "sorting", algorithm: "bubble", values: [3,1,3,2] },
  },
];
