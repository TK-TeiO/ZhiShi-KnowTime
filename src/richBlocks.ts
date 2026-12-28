import { unified } from "unified";
import remarkParse from "remark-parse";
import gfm from "remark-gfm";
import math from "remark-math";

const parser = unified().use(remarkParse).use(gfm).use(math).freeze();
export const richTree = (s: string) => parser.parse(s);

// 兼容模型常用的反斜线定界符。只转换阅读副本，跳过源码和智能 UI 的 JSON。
type Origin = (offset:number)=>number;
export function mathText(s: string, track?: (start:number, end:number, origin:Origin)=>void) {
  if (!/\\[([]|\$\$|\$\d/.test(s)) return s;
  const skip: { start: number; end: number }[] = [];
  const visit = (
    n:
      | ReturnType<typeof richTree>
      | ReturnType<typeof richTree>["children"][number],
  ) => {
    if (
      n.type === "code" ||
      n.type === "inlineCode" ||
      n.type === "math" ||
      n.type === "html"
    ) {
      const start = n.position?.start.offset,
        end = n.position?.end.offset;
      if (start !== undefined && end !== undefined) skip.push({ start, end });
    } else if ("children" in n) for (const c of n.children) visit(c);
  };
  visit(richTree(s));
  let result = "", start = 0;
  const convert = (part: string) => {
    const input = start, output = result.length;
    let origin:Origin = at => at + input;
    // A reading-only conversion can change lengths before an editable run.
    // Keep the inverse mapping per pass, without indexing every character.
    function sub(pattern:RegExp, replacement:(...args:string[])=>string) {
      const prior=origin;
      const shifts:{end:number; delta:number}[]=[];
      let delta=0;
      part=part.replace(pattern,(match,...args)=>{
        const value=replacement(match,...args);
        if(track){
          delta+=value.length-match.length;
          shifts.push({end:args[args.length-2]+match.length+delta,delta});
        }
        return value;
      });
      if(shifts.length)origin=at=>{
        let lo=0,hi=shifts.length;
        while(lo<hi){
          const mid=(lo+hi)>>>1;
          if(shifts[mid].end<=at)lo=mid+1;else hi=mid;
        }
        return prior(at-(shifts[lo-1]?.delta??0));
      };
    }
    sub(
        /(^|[^\\])\\\[([\s\S]+?)\\\]/g,
        (_, lead, tex) => lead + "\n\n$$\n" + tex.trim() + "\n$$\n\n",
      );
    sub(
        /(^|[^\\])\\\((.+?)\\\)/g,
        (_, lead, tex) => lead + "$" + tex + "$",
      );
    sub(
        /^[ \t]{0,3}\$\$([^\n$]+)\$\$[ \t]*$/gm,
        (_, tex) => "$$\n" + tex.trim() + "\n$$",
      );
    sub(/\$(?=\d+(?:[,.]\d+)*\s+[^\n$]*\$\d)/g, () => "\\$");
    track?.(output,output+part.length,at=>origin(at-output));
    return part;
  };
  for (const span of skip) {
    result += convert(s.slice(start, span.start));
    const shift=span.start-result.length;
    track?.(result.length,span.end-shift,at=>at+shift);
    result += s.slice(span.start, span.end);
    start = span.end;
  }
  return result + convert(s.slice(start));
}

export function readingCopy(raw:string){
  const parts:{end:number; origin:Origin}[]=[];
  const text=mathText(raw,(_,end,origin)=>parts.push({end,origin}));
  return {text, offset(at:number){
    if(text===raw)return at;
    let lo=0,hi=parts.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(parts[mid].end<at)lo=mid+1;else hi=mid;
    }
    return parts[lo]?.origin(at)??at;
  }};
}

export function displayTex(source: string) {
  const s = source.trim();
  const tex =
    s.match(/^\$\$([\s\S]*?)\$\$$/)?.[1] ??
    s.match(/^\\\[([\s\S]*?)\\\]$/)?.[1];
  if (tex !== undefined && !tex.includes("$$") && !tex.includes("\\]"))
    return tex.replace(/^\r?\n|\r?\n$/g, "");
}

export type CellAlignment = "left" | "center" | "right" | null;
export type Grid = { rows: string[][]; align: CellAlignment[] };
export const maxRows = 200,
  maxCols = 32;
export const emptyGrid = (r = 3, c = 3): Grid => ({
  rows: Array.from({ length: r }, () => Array<string>(c).fill("")),
  align: Array<CellAlignment>(c).fill(null),
});

export function readGrid(s: string): Grid | undefined {
  if (!s.includes("|") || !s.includes("\n") || s.length > 500000) return;
  const tree = richTree(s);
  const table = tree.children[0];
  if (
    tree.children.length !== 1 ||
    table?.type !== "table" ||
    !table.align?.length ||
    table.children.length > maxRows ||
    table.align.length > maxCols
  )
    return;
  const align = table.align;
  const rows: string[][] = [];
  for (const row of table.children) {
    if (row.children.length > align.length) return;
    const cells = row.children.map((cell) => {
      const first = cell.children[0]?.position?.start.offset;
      const last = cell.children.at(-1)?.position?.end.offset;
      return first === undefined || last === undefined
        ? ""
        : s.slice(first, last).replace(/\\\|/g, "|");
    });
    rows.push(align.map((_, i) => cells[i] ?? ""));
  }
  return { rows, align };
}
export function gridSource(grid: Grid) {
  const row = (values: string[]) =>
    "| " +
    values
      .map((v) => v.replace(/\r?\n/g, " ").replace(/\|/g, "\\|"))
      .join(" | ") +
    " |";
  const divider = grid.align.map((a) =>
    a === "center"
      ? ":---:"
      : a === "right"
        ? "---:"
        : a === "left"
          ? ":---"
          : "---",
  );
  return [row(grid.rows[0]), row(divider), ...grid.rows.slice(1).map(row)].join(
    "\n",
  );
}

export type CellRange={top:number;left:number;bottom:number;right:number};
export function gridText(grid:Grid,range:CellRange) {
  const quote=(s:string)=>/["\t\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  return grid.rows.slice(range.top,range.bottom+1)
    .map(row=>row.slice(range.left,range.right+1).map(quote).join("\t")).join("\n");
}
export function fillGrid(grid:Grid,range:CellRange,value:string):Grid|undefined {
  const {top,left,bottom,right}=range;
  if((bottom-top+1)*(right-left+1)*value.length>500000)return;
  const rows=grid.rows.map((line,i)=>i<top||i>bottom?line:line.map((cell,j)=>j<left||j>right?cell:value));
  const next={...grid,rows};
  if(gridSource(next).length<=500000)return next;
}

// 电子表格复制的 TSV 可以包含 Excel 的双引号与引号内换行。单元格统一为一行。
export function pasteGrid(
  grid: Grid,
  r: number,
  c: number,
  raw: string,
): Grid | undefined {
  if (raw.length > 500000 || !Number.isInteger(r) || !Number.isInteger(c) || r<0 || c<0) return;
  const s = raw.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const lines: string[][] = [[]];
  let value = "",
    quoted = false;
  for (let i = 0; i < s.length; i++) {
    const t = s[i];
    if (t === '"' && quoted && s[i + 1] === '"') {
      value += '"';
      i++;
    } else if (t === '"' && (quoted || !value)) {
      quoted = !quoted;
    } else if (!quoted && (t === "\t" || t === "\n")) {
      lines.at(-1)!.push(value);
      value = "";
      if (t === "\n") lines.push([]);
      if (lines.length + r > maxRows || lines.at(-1)!.length + c >= maxCols)
        return;
    } else value += t === "\n" || t === "\t" ? " " : t;
  }
  if (quoted) return;
  lines.at(-1)!.push(value);
  const width = Math.max(
    grid.align.length,
    c + Math.max(...lines.map((a) => a.length)),
  );
  const height = Math.max(grid.rows.length, r + lines.length);
  if (width > maxCols || height > maxRows) return;
  const next = emptyGrid(height, width);
  next.align.splice(0, grid.align.length, ...grid.align);
  grid.rows.forEach((cells, i) =>
    next.rows[i].splice(0, cells.length, ...cells),
  );
  lines.forEach((cells, i) =>
    next.rows[r + i].splice(c, cells.length, ...cells),
  );
  if(gridSource(next).length<=500000)return next;
}

export type Assets = Record<string, string>;
// Coordinates use thousandths of the original width and height. The same
// asset may be used by multiple blocks, each with its own visible region.
export type CropBox = {x:number;y:number;w:number;h:number};
export const fullPhoto:CropBox={x:0,y:0,w:1000,h:1000};
export function cropBetween(x:number,y:number,endX:number,endY:number):CropBox {
  const edge=(n:number)=>Math.max(0,Math.min(1000,Math.round(n)));
  const left=edge(Math.min(x,endX)),top=edge(Math.min(y,endY));
  return {x:Math.min(990,left),y:Math.min(990,top),
    w:Math.max(10,edge(Math.max(x,endX))-left),h:Math.max(10,edge(Math.max(y,endY))-top)};
}
export function moveCrop(box:CropBox,dx:number,dy:number):CropBox {
  return {...box,x:Math.max(0,Math.min(1000-box.w,box.x+Math.round(dx))),
    y:Math.max(0,Math.min(1000-box.h,box.y+Math.round(dy)))};
}
export type Photo = {
  id: string;
  crop?: CropBox;
  width: number;
  position: number;
  caption: string;
  alt: string;
};
export const assetId = (x: unknown): x is string =>
  typeof x === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
export const photoBlock = (p: Photo) =>
  "~~~zhishi-image\n" + JSON.stringify(p) + "\n~~~";
export function photoData(raw: string): Photo | undefined {
  if (raw.length > 4096) return;
  try {
    const { id, width, position, caption, alt, crop } = JSON.parse(raw);
    if (
      assetId(id) &&
      Number.isInteger(width) &&
      width >= 15 &&
      width <= 100 &&
      Number.isInteger(position) &&
      position >= 0 &&
      position <= 100 &&
      typeof caption === "string" &&
      caption.length <= 360 &&
      typeof alt === "string" &&
      alt.length <= 240
    ) {
      const p:Photo={id,width,position,caption,alt};
      if(crop!==undefined){
        if(!crop||typeof crop!=="object")return;
        const {x,y,w,h}=crop;
        if(![x,y,w,h].every(Number.isInteger)||x<0||y<0||w<10||h<10||x+w>1000||y+h>1000)return;
        p.crop={x,y,w,h};
      }
      return p;
    }
  } catch {
    /* 未识别图片块保持源码 */
  }
}
export function readPhoto(source: string) {
  const m = source.trim().match(/^(~~~+|```+)zhishi-image\s*\n([\s\S]+?)\n\1$/);
  return m ? photoData(m[2]) : undefined;
}
export function usedAssets(
  text: string,
  pages: { answer: string }[],
  assets?: Assets,
) {
  if (!assets) return;
  const keep: Assets = {};
  for (const s of [text, ...pages.map((p) => p.answer)]) {
    if (!s.includes("zhishi-image")) continue;
    const pending = [...richTree(s).children];
    while (pending.length) {
      const node = pending.pop()!;
      if ("children" in node)
        for (const child of node.children) pending.push(child);
      if (node.type !== "code" || node.lang !== "zhishi-image") continue;
      const img = photoData(node.value);
      if (img && assets[img.id]) keep[img.id] = assets[img.id];
    }
  }
  if (Object.keys(keep).length) return keep;
}
export function photoSummary(s: string) {
  return s.replace(
    /^~~~zhishi-image\r?\n([^\n]+)\r?\n~~~[ \t]*$/gm,
    (block, data) => {
      const p = photoData(data);
      return p
        ? "[图片" +
            (p.caption || p.alt ? " · " + (p.caption || p.alt) : "") +
            "]"
        : block;
    },
  );
}
