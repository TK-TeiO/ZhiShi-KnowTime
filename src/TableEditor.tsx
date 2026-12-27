import { useRef, useState } from "react";
import {
  AlignLeft,
  AlignRight,
  AlignCenter,
  Columns2,
  Rows2,
  Trash2,
} from "lucide-react";
import {
  maxRows,
  maxCols,
  pasteGrid,
  type Grid,
  type CellAlignment,
} from "./richBlocks";
import { StudyContent } from "./StudyContent";
import { inform } from "./PromptHost";

type EditProps = {
  grid: Grid;
  update: (value: Grid, typing?: boolean) => void;
  blur: () => void;
};
export function TableEditor({ grid, update, blur }: EditProps) {
  const box = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState([0, 0]);
  const count = grid.rows.length,
    cols = grid.align.length;
  const row = Math.min(focus[0], count - 1),
    col = Math.min(focus[1], cols - 1);
  const target = (r: number, c: number) =>
    box.current?.querySelector<HTMLTextAreaElement>(
      '[data-cell="' + r + "-" + c + '"]',
    );
  function go(r: number, c: number) {
    requestAnimationFrame(() => {
      const el = target(r, c);
      el?.focus();
      el?.select();
    });
  }
  function resize(axis: "row" | "col", remove = false) {
    const rows = grid.rows.map((a) => a.slice()),
      align = grid.align.slice();
    let i = row,
      j = col;
    if (axis === "row") {
      if (remove) {
        if (count === 1) return;
        rows.splice(row, 1);
        i = Math.min(row, count - 2);
      } else {
        if (count >= maxRows) return;
        rows.splice(++i, 0, Array(cols).fill(""));
      }
    } else {
      if (remove) {
        if (cols === 1) return;
        align.splice(col, 1);
        for (const line of rows) line.splice(col, 1);
        j = Math.min(col, cols - 2);
      } else {
        if (cols >= maxCols) return;
        align.splice(++j, 0, null);
        for (const line of rows) line.splice(j, 0, "");
      }
    }
    update({ rows, align });
    go(i, j);
  }
  function alignTo(a: CellAlignment) {
    update({ ...grid, align: grid.align.map((v, i) => (i === col ? a : v)) });
    go(row, col);
  }
  function cell(value: string, i: number, j: number) {
    const Tag = i ? "td" : "th";
    return (
      <Tag
        key={j}
        data-active={i === row && j === col}
        style={{ textAlign: grid.align[j] ?? "left" }}
      >
        {/\$[^$]+\$|\*\*[^*]+\*\*|\\\(.+?\\\)/.test(value) &&
          !value.includes("~~~") &&
          !value.includes("\x60\x60\x60") && (
            <div aria-hidden="true" className="nt-render">
              <StudyContent text={value} />
            </div>
          )}
        <textarea
          rows={1}
          spellCheck={false}
          data-cell={i + "-" + j}
          aria-label={"第 " + (i + 1) + " 行第 " + (j + 1) + " 列"}
          value={value}
          placeholder={i ? "" : "列 " + (j + 1)}
          style={{ textAlign: grid.align[j] ?? "left" }}
          onFocus={() => setFocus([i, j])}
          onBlur={blur}
          onChange={(e) => {
            const rows = grid.rows.slice();
            rows[i] = rows[i].slice();
            rows[i][j] = e.target.value.replace(/[\t\r\n]/g, " ");
            update({ ...grid, rows }, true);
          }}
          onPaste={(e) => {
            const plain = e.clipboardData.getData("text/plain");
            if (!/[\t\r\n]/.test(plain)) return;
            e.preventDefault();
            e.stopPropagation();
            const next = pasteGrid(grid, i, j, plain);
            if (!next)
              return inform(
                "无法粘贴这片区域",
                "请检查数据格式，每张表格最多 200 行、32 列。原表格保持不变。",
              );
            update(next);
            go(i, j);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey)
              return;
            const key = e.key;
            if (
              key === "Tab" &&
              !e.shiftKey &&
              i === count - 1 &&
              j === cols - 1 &&
              count < maxRows
            ) {
              e.preventDefault();
              resize("row");
              go(i + 1, 0);
              return;
            }
            const move =
              key === "Enter"
                ? e.shiftKey
                  ? -1
                  : 1
                : key === "ArrowDown"
                  ? 1
                  : key === "ArrowUp"
                    ? -1
                    : 0;
            if (!move) return;
            e.preventDefault();
            if (i + move >= 0 && i + move < count) go(i + move, j);
            else if (key === "Enter" && move === 1 && count < maxRows)
              resize("row");
          }}
        />
      </Tag>
    );
  }
  const alignments = [
    ["left", "左对齐", AlignLeft],
    ["center", "居中", AlignCenter],
    ["right", "右对齐", AlignRight],
  ] as const;
  return (
    <div className="nt-grid" ref={box}>
      <div className="nr-actions">
        <strong title={"第 " + (row + 1) + " 行第 " + (col + 1) + " 列"}>
          {count} 行 × {cols} 列
        </strong>
        <button
          title="在选中行下方添加"
          disabled={count >= maxRows}
          onClick={() => resize("row")}
        >
          <Rows2 />
          加行
        </button>
        <button
          title="在选中列右侧添加"
          disabled={cols >= maxCols}
          onClick={() => resize("col")}
        >
          <Columns2 />
          加列
        </button>
        <i />
        {alignments.map(([how, label, Icon]) => (
          <button
            key={how}
            title={"当前列" + label}
            aria-label={"当前列" + label}
            aria-pressed={(grid.align[col] ?? "left") === how}
            onClick={() => alignTo(how)}
          >
            <Icon />
          </button>
        ))}
        <span className="spacer" />
        <button
          title="删除当前行"
          disabled={count === 1}
          onClick={() => resize("row", true)}
        >
          <Trash2 />
          删行
        </button>
        <button
          title="删除当前列"
          disabled={cols === 1}
          onClick={() => resize("col", true)}
        >
          <Trash2 />
          删列
        </button>
      </div>
      <div className="nt-scroll">
        <table style={{ minWidth: cols * 116 }}>
          <thead>
            <tr>{grid.rows[0].map((v, j) => cell(v, 0, j))}</tr>
          </thead>
          <tbody>
            {grid.rows.slice(1).map((line, i) => (
              <tr key={i}>{line.map((v, j) => cell(v, i + 1, j))}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>Tab 切换单元格，Enter 向下。可直接粘贴多行多列。</small>
    </div>
  );
}
