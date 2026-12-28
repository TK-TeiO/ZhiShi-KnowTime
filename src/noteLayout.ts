// 布局只描述正文如何分块和分栏，正文始终保留一份可检索的 Markdown。
export type Layout = {
  widths: number[];
  items: { id: string; lane: number; length: number }[];
  revision: string;
};
export type CellSource = { id: string; lane: number; source: string };
export const maxLanes = 6;
export const equalWidths = (count: number) => Array<number>(count).fill(1);
// 用于判断本机内容是否改动，不用于认证。
export function revisionOf(s: string) {
  let a = 2166136261,
    b = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b, 33) ^ c;
  }
  return [s.length, a >>> 0, b >>> 0].map((x) => x.toString(36)).join("-");
}
export function packLayout(cells: CellSource[], widths: number[]) {
  const parts = cells
    .filter((c) => c.source.trim())
    .map((c) => ({
      ...c,
      source: c.source.replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, ""),
    }));
  if (parts.length) {
    parts[0].source = parts[0].source.trimStart();
    parts.at(-1)!.source = parts.at(-1)!.source.trimEnd();
  }
  const text = parts.map((c) => c.source).join("\n\n");
  const items = parts.map(({ lane, id, source }) => ({
    lane,
    id,
    length: source.length,
  }));
  return { text, layout: { widths, items, revision: revisionOf(text) } };
}

export function unpackLayout(
  text: string,
  layout?: Layout,
): CellSource[] | undefined {
  if (!layout || layout.revision !== revisionOf(text)) return;
  const { widths, items } = layout;
  if (
    !Array.isArray(widths) ||
    widths.length < 1 ||
    widths.length > maxLanes ||
    widths.some((w) => !Number.isFinite(w) || w < 0.25 || w > maxLanes) ||
    !Array.isArray(items) ||
    items.length > text.length + 1
  )
    return;
  const ids = new Set<string>(),
    result: CellSource[] = [];
  let offset = 0,
    last = 0;
  for (const p of items) {
    if (
      !p ||
      typeof p.id !== "string" ||
      !/^[\w-]{1,80}$/.test(p.id) ||
      ids.has(p.id) ||
      !Number.isInteger(p.lane) ||
      p.lane < last ||
      p.lane >= widths.length ||
      !Number.isSafeInteger(p.length) ||
      p.length < 1
    )
      return;
    if (offset) {
      if (text.slice(offset, offset + 2) !== "\n\n") return;
      offset += 2;
    }
    const source = text.slice(offset, offset + p.length);
    if (!source.trim() || source.length !== p.length) return;
    result.push({ id: p.id, lane: p.lane, source });
    ids.add(p.id);
    offset += p.length;
    last = p.lane;
  }
  if (offset === text.length) return result;
}

export function resizePair(widths: number[], index: number, change: number) {
  const next = widths.slice(),
    total = next[index] + next[index + 1];
  const min=Math.min(.42,total/2);
  const left = Math.min(total - min, Math.max(min, next[index] + change));
  next[index] = left;
  next[index + 1] = total - left;
  return next;
}

// Keep existing proportions when adding or removing a lane. The sum of
// weights is the lane count, with a lower bound for each remaining lane.
export function laneWidths(widths:number[],index:number,remove=false){
  const next=widths.slice();
  if(remove)next.splice(index,1);
  const result=next.slice();
  let free=next.length;
  let remaining=next.reduce((s,w)=>s+w,0);
  for(const i of next.map((_,i)=>i).sort((a,b)=>next[a]-next[b])){
    if(next[i]*free/remaining>=.42)break;
    result[i]=.42;
    free-=.42;
    remaining-=next[i];
    next[i]=0;
  }
  for(let i=0;i<next.length;i++)if(next[i])result[i]=next[i]*free/remaining;
  if(!remove)result.splice(index,0,1);
  return result;
}
