import type { Item } from "./model";

export type ImportRow = {
  id: string;
  name: string;
  minutes: string;
  due: string;
  level: number;
};
export const importLimit = 200;
export function emptyImportRow(level = 0): ImportRow {
  return { id: crypto.randomUUID(), name: "", minutes: "", due: "", level };
}

const trimStyle = (s: string) =>
  s
    .trim()
    .replace(/^(?:\*\*|__)(.+)(?:\*\*|__)$/, "$1")
    .trim();
const placeholder = (s: string) => /^(?:-|—|无|待定|未定|不设)?$/.test(s);
function minutesFor(value: string) {
  const field = value.replace(/^(?:目标|预计|时长)[：: ]*/, "");
  if (placeholder(field)) return "";
  const parts = field.match(
    /^(?:(\d+(?:\.\d+)?)\s*(?:小时|h))?\s*(?:(\d+)\s*(?:分钟|分|min|m)?)?$/i,
  );
  if (!parts) return undefined;
  return String(Math.round(Number(parts[1] || 0) * 60 + Number(parts[2] || 0)));
}
function dueFor(value: string) {
  const field = value.replace(/^截止(?:日期)?[：: ]*/, "");
  if (placeholder(field)) return "";
  const parts = field.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/);
  if (!parts) return undefined;
  return (
    parts[1] + "-" + parts[2].padStart(2, "0") + "-" + parts[3].padStart(2, "0")
  );
}

function parseLine(line: string, level: number) {
  const row = emptyImportRow(level);
  const text = line.replace(/^\[[ xX]\]\s*/, "").trim();
  const fields = text.split(/[|｜]/).map(trimStyle);
  const target =
    fields.length === 2 && dueFor(fields[1]) !== undefined
      ? ""
      : minutesFor(fields[1] ?? "");
  const due = dueFor(fields[2] ?? (target === "" ? (fields[1] ?? "") : ""));
  // 只移除能识别的字段，名称中的竖线等原文不能丢失。
  if (
    fields.length > 1 &&
    fields.length <= 3 &&
    target !== undefined &&
    due !== undefined
  )
    return { ...row, name: fields[0], minutes: target, due };
  return { ...row, name: trimStyle(text) };
}

export function readTaskDraft(text: string, plain = false, sections = false) {
  const candidates: { indent: number; content: string; marked: boolean }[] = [];
  let headingDepth = 0;
  let fence = "",
    ignored = 0;
  for (const original of text.split(/\r\n?|\n/)) {
    const line = original.trim();
    if (!line) continue;
    if (fence) {
      if (line.startsWith(fence)) fence = "";
      ignored++;
      continue;
    }
    const block = line.match(/^(?:\x60{3,}|~{3,})/);
    if (block) {
      fence = block[0];
      ignored++;
      continue;
    }
    const heading = sections && line.match(/^(#{2,6})\s+(.+)$/);
    if (heading) {
      headingDepth = heading[1].length - 1;
      candidates.push({
        indent: (headingDepth - 1) * 2,
        content: heading[2],
        marked: true,
      });
      continue;
    }
    if (/^(?:#{1,6}(?:\s|$)|>|\||[-*_]{3,}$)/.test(line)) {
      ignored++;
      continue;
    }
    const marker = line.match(
      /^(?:[-*+•]\s+|\d+(?:\.\d+)+\s+|(?:\d+(?:\.\d+)*|[一二三四五六七八九十]+)(?:\.(?!\d)|[、．)）])\s*|[（(]\d+[）)]\s*)/,
    );
    const content = (marker ? line.slice(marker[0].length) : line).trim();
    if (!content) {
      ignored++;
      continue;
    }
    const indent = original
      .slice(0, original.length - original.trimStart().length)
      .replace(/[\t　]/g, "  ").length;
    const numbered = marker?.[0].match(/^(\d+(?:\.\d+)*)/)?.[0];
    const depth = numbered ? numbered.split(".").length - 1 : 0;
    candidates.push({
      indent: headingDepth * 2 + Math.max(indent, depth * 2),
      content,
      marked: !!marker,
    });
  }
  const hasList = candidates.some((x) => x.marked);
  const structured =
    !hasList && candidates.some((x) => x.indent > 0 || /[|｜]/.test(x.content));
  const items = candidates.filter(
    (x) =>
      plain ||
      x.marked ||
      (!hasList &&
        (structured || x.content.length <= 120) &&
        !/[。！？:：;；]/.test(x.content)),
  );
  ignored += candidates.length - items.length;
  if (items.length > importLimit)
    return { rows: [] as ImportRow[], ignored, count: items.length };
  const steps: number[] = [];
  const rows = items.map(({ indent, content }) => {
    while (steps.length && steps[steps.length - 1] >= indent) steps.pop();
    const row = parseLine(content, steps.length);
    steps.push(indent);
    return row;
  });
  return { rows, ignored, count: rows.length };
}

export function rowError(row: ImportRow) {
  if (!row.name.trim()) return "请填写任务名称";
  if (row.name.trim().length > 120) return "任务名称最多 120 个字符";
  if (
    row.minutes &&
    (!/^\d+$/.test(row.minutes) || Number(row.minutes) > 9999999)
  )
    return "目标时长应为 0 至 9999999 之间的整数分钟";
  if (row.due) {
    const stamp = new Date(row.due + "T00:00:00Z");
    if (
      !/^\d{4}-\d\d-\d\d$/.test(row.due) ||
      row.due.startsWith("0000") ||
      !Number.isFinite(stamp.getTime()) ||
      stamp.toISOString().slice(0, 10) !== row.due
    )
      return "请检查截止日期";
  }
  return "";
}

export function previewError(
  rows: ImportRow[],
  destination: {
    book: string;
    title: string;
    parentValid: boolean;
    items: Item[];
  },
) {
  const { book, title, parentValid, items } = destination;
  if (!book) {
    const name = title.trim();
    if (!name) return "请填写新计划书名称";
    if (name.length > 120) return "计划书名称最多 120 个字符";
    if (items.some((i) => !i.parent && i.name === name))
      return "已有同名计划书，请换个名称或选择已有计划书";
  } else if (!parentValid) return "请选择有效的计划书和上级任务";
  // 新建和追加都先校验所有任务，确认前即可看到首个问题的位置。
  for (const [i, row] of rows.entries()) {
    const error = rowError(row);
    if (error) return "第 " + (i + 1) + " 行，" + error;
  }
  return "";
}

export function branchEnd(rows: ImportRow[], index: number) {
  let end = index + 1;
  while (end < rows.length && rows[end].level > rows[index].level) end++;
  return end;
}
export function changeLevel(rows: ImportRow[], index: number, delta: 1 | -1) {
  const current = rows[index];
  if (
    !current ||
    (delta === 1 && (!index || rows[index - 1].level < current.level)) ||
    (delta === -1 && !current.level)
  )
    return rows;
  const end = branchEnd(rows, index);
  const group = rows
    .slice(index, end)
    .map((row) => ({ ...row, level: row.level + delta }));
  // 提级时把整棵子树移到原父项之后，避免误收后面的兄弟项。
  let after = end;
  if (delta === -1)
    while (after < rows.length && rows[after].level >= current.level) after++;
  return [
    ...rows.slice(0, index),
    ...rows.slice(end, after),
    ...group,
    ...rows.slice(after),
  ];
}
export function removeRow(rows: ImportRow[], index: number) {
  const end = branchEnd(rows, index);
  return [
    ...rows.slice(0, index),
    ...rows.slice(index + 1, end).map((r) => ({ ...r, level: r.level - 1 })),
    ...rows.slice(end),
  ];
}
export function importItems(rows: ImportRow[], parent: string): Item[] {
  if (!parent || !rows.length || rows.length > importLimit)
    throw Error("请检查上级任务和任务数量");
  const path = [parent];
  return rows.map((row) => {
    const error = rowError(row);
    if (error) throw Error(error);
    if (!path[row.level]) throw Error("请检查任务层级");
    const item = {
      id: row.id,
      parent: path[row.level],
      name: row.name.trim(),
      target: Number(row.minutes),
      due: row.due,
      done: false,
    };
    path.length = row.level + 1;
    path.push(row.id);
    return item;
  });
}
