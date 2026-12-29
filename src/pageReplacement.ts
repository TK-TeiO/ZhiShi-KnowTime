export type Policy = "FIFO" | "LRU";
export type PageInput = { frames: number; references: number[] };
export type PageView = PageInput & { step: number };
export type PageSpec = Partial<PageInput> & {
  zhishi: 1;
  kind: "page-replacement";
  title: string;
  algorithms: Policy[];
  ruleVersion: 1;
  confirm?: ("frames" | "references")[];
  unsupported?: true;
  view?: PageView;
};
export type PageStep = {
  page: number | null;
  slots: (number | null)[];
  order: number[];
  hit: boolean;
  out: number | null;
  hits: number;
  faults: number;
};

export const pageLimits = { frames: 12, length: 128, page: 9999 };
const integer = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
export const validFrames = (n: unknown) => integer(n, 1, pageLimits.frames);
export const validReferences = (list: unknown): list is number[] =>
  Array.isArray(list) && list.length > 0 && list.length <= pageLimits.length &&
  list.every(n => integer(n, 0, pageLimits.page));

export function parseReferences(input: string) {
  if (!/^[0-9]+(?:(?:\s*[,，、;；→]\s*|\s+)[0-9]+)*$/.test(input.trim())) return;
  const values = input.trim().split(/[\s,，、;；→]+/).map(Number);
  if (validReferences(values)) return values;
}

// The physical slot is stable on a hit. Only the LRU priority list changes.
export function simulatePages(input: PageInput, algorithm: Policy): PageStep[] {
  if (!validFrames(input.frames) || !validReferences(input.references)) throw RangeError("页面置换条件越界");
  const slots: (number | null)[] = Array(input.frames).fill(null);
  const order: number[] = [];
  let hits = 0, faults = 0;
  const steps: PageStep[] = [{ page: null, slots: slots.slice(), order: [], hit: false, out: null, hits, faults }];
  for (const page of input.references) {
    const index = order.indexOf(page);
    const hit = index >= 0;
    let out: number | null = null;
    if (hit) {
      hits++;
      if (algorithm === "LRU") {
        order.splice(index, 1);
        order.push(page);
      }
    } else {
      faults++;
      if (order.length === input.frames) out = order.shift()!;
      slots[slots.indexOf(out)] = page;
      order.push(page);
    }
    steps.push({ page, slots: slots.slice(), order: order.slice(), hit, out, hits, faults });
  }
  return steps;
}

export function pageEvent({ page, hit, out }: PageStep) {
  if (page === null) return "等待访问";
  if (hit) return "命中";
  return out === null ? "缺页 · 装入空位" : "缺页 · 换出 " + out;
}

export function faultRate(row: PageStep) {
  const total = row.faults + row.hits;
  return total ? row.faults + "/" + total + " = " + Number((100 * row.faults / total).toFixed(2)) + "%" : "尚未访问";
}

export function pageReason(policy: Policy, row: PageStep) {
  const { page, hit, out, slots } = row;
  if (page === null) return policy === "FIFO" ? "满框时，先装入的页先换出。" : "满框时，最久没访问的页先换出。";
  if (hit) return policy === "FIFO"
    ? "页 " + page + " 已在内存，装入顺序不变。"
    : "页 " + page + " 最近访问，排在队尾。物理位置不变。";
  if (out === null) return "第 " + (slots.indexOf(page) + 1) + " 个页框空着，直接装入 " + page + "，无需换出。";
  return "页 " + out + (policy === "FIFO" ? " 最早装入" : " 最久未访问") + "，让出第 " +
    (slots.indexOf(page) + 1) + " 个页框给 " + page + "。";
}

export function initialView(spec: PageSpec): PageView | undefined {
  if (spec.unsupported) return;
  if (spec.view) return spec.view;
  if (!spec.confirm?.length && spec.frames && spec.references)
    return { frames: spec.frames, references: spec.references, step: 0 };
}

const known = new Set(["zhishi", "kind", "title", "frames", "references", "algorithms",
  "ruleVersion", "view", "confirm", "unsupported"]);

// Project untrusted JSON onto a small data-only type. Saved states require an explicit rule version.
export function readPages(data: Record<string, unknown>): PageSpec | undefined {
  if (data.zhishi !== 1 || data.kind !== "page-replacement" ||
      (data.ruleVersion !== undefined && data.ruleVersion !== 1)) return;
  const algorithms = data.algorithms;
  const valid = Array.isArray(algorithms) && algorithms.length >= 1 && algorithms.length <= 2 &&
    algorithms.every(a => a === "FIFO" || a === "LRU") && new Set(algorithms).size === algorithms.length;
  const spec: PageSpec = {
    zhishi: 1, kind: "page-replacement", ruleVersion: 1,
    title: typeof data.title === "string" && data.title.trim() && data.title.length <= 120 &&
      !/[\u0000-\u001f\u007f]/.test(data.title) ? data.title : "页面置换",
    algorithms: valid ? [...algorithms] : ["FIFO", "LRU"],
  };
  if (data.unsupported || !valid || "initial" in data || "initialFrames" in data || "countInitial" in data)
    spec.unsupported = true;
  if (validFrames(data.frames)) spec.frames = data.frames;
  if (validReferences(data.references)) spec.references = data.references;
  const check = data.confirm;
  if (Object.keys(data).some(k => !known.has(k)) ||
      (check !== undefined && (!Array.isArray(check) || check.some(k => k !== "frames" && k !== "references"))))
    spec.confirm = ["frames", "references"];
  else if (Array.isArray(check) && check.length) spec.confirm = [...new Set(check)];
  for (const key of ["frames", "references"] as const) {
    if (data[key] != null && !spec[key] && !spec.confirm?.includes(key))
      spec.confirm = [...(spec.confirm ?? []), key];
  }
  if (data.view !== undefined) {
    const v = data.view as Record<string, unknown>;
    if (!v || data.ruleVersion !== 1 || !validFrames(v.frames) || !validReferences(v.references) ||
        !integer(v.step, 0, v.references.length) || Object.keys(v).some(k => !["frames","references","step"].includes(k)))
      return;
    spec.view = { frames: v.frames, references: v.references, step: v.step };
  }
  return spec;
}

export function pageSummary(spec: PageSpec, view: PageView, includeTotal = true) {
  const { frames, references, step } = view;
  const lines = [frames + " 个页框，初始为空，首次装入计缺页。访问串 " + references.join("、") +
    "。第 " + step + " 步" + (step ? "访问 " + references[step-1] : "（尚未访问）") + "。"];
  for (const algorithm of spec.algorithms) {
    const steps = simulatePages(view, algorithm), row = steps[step], end = steps.at(-1)!;
    lines.push(algorithm + " " + pageEvent(row) + "，页框 [" + row.slots.map(n => n ?? "空").join(" ") +
      "]，顺序 [" + row.order.join(" ") + "]，累计缺页 " + row.faults + "、命中 " + row.hits +
      (includeTotal ? "，全程缺页 " + end.faults + "、命中 " + end.hits + "，缺页率 " + faultRate(end) : "") + "。");
  }
  return lines.join("\n");
}
