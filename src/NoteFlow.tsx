import { NoteEditing, TextChange } from "./LiveText";
import { packLayout } from "./noteLayout";
import { useContext, useRef, useState, useEffect, type RefObject } from "react";
import { resizePair, unpackLayout, type Layout } from "./noteLayout";
import type { Assets } from "./richBlocks";
import { StudyContent } from "./StudyContent";
import { DemoPage } from "./DemoSession";
import { pageCells, parseBody } from "./noteFormat";
import type { DemoProgress } from "./demoProgress";
import { PanelsTopLeft } from "lucide-react";
import "./columns.css";
export function laneStyle(widths: number[]) {
  return {
    gridTemplateColumns: widths
      .map((w) => "minmax(210px, " + w + "fr)")
      .join(" "),
    minWidth: 286 * widths.length + "px",
  };
}
export function LaneJump({
  row,
  widths,
  pick,
}: {
  row: RefObject<HTMLDivElement | null>;
  widths: number[];
  pick?: (n: number) => void;
}) {
  const [narrow, show] = useState(false);
  const [at, move] = useState(0);
  useEffect(() => {
    const parent = row.current;
    if (!parent || widths.length < 2) return;
    const update = () => {
      show(parent.scrollWidth > parent.clientWidth + 4);
      const cells = Array.from(
        parent.querySelector(".zl-grid")?.children ?? [],
      );
      const x = parent.getBoundingClientRect().left + parent.clientWidth / 2;
      const n = cells.findIndex((el) => el.getBoundingClientRect().right >= x);
      move(n < 0 ? 0 : n);
    };
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    if (parent.firstElementChild) observer.observe(parent.firstElementChild);
    parent.addEventListener("scroll", update);
    update();
    return () => {
      observer.disconnect();
      parent.removeEventListener("scroll", update);
    };
  }, [row, widths]);
  if (!narrow) return null;
  return (
    <div className="zl-pager">
      <span>跳到</span>
      {widths.map((_, n) => (
        <button
          key={n}
          aria-label={"跳到第 " + (n + 1) + " 栏"}
          aria-pressed={at === n}
          onClick={() => {
            const parent = row.current;
            const cell = parent?.querySelector(".zl-grid")?.children[n];
            if (!parent || !cell) return;
            const rect = cell.getBoundingClientRect();
            parent.scrollBy({
              left:
                rect.left -
                parent.getBoundingClientRect().left +
                (rect.width - parent.clientWidth) / 2,
            });
            pick?.(n);
          }}
        >
          {n + 1} 栏
        </button>
      ))}
    </div>
  );
}
export function Divider({
  index,
  widths,
  preview,
  save,
}: {
  index: number;
  widths: number[];
  preview: (w?: number[]) => void;
  save: (w: number[]) => void;
}) {
  const drag = useRef<{ x: number; unit: number } | undefined>(undefined);
  function value(e: React.PointerEvent<HTMLDivElement>) {
    const { x, unit } = drag.current!;
    return resizePair(widths, index, (e.clientX - x) / unit);
  }
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={"调整第 " + (index + 1) + " 栏宽度"}
      aria-valuenow={Math.round((widths[index] / widths.length) * 100)}
      title="拖动调整栏宽，左右键微调，双击恢复均分"
      className="zl-handle"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const grid=e.currentTarget.closest<HTMLElement>(".zl-grid")!;
        const scale=grid.getBoundingClientRect().width/grid.offsetWidth;
        const unit =
          (grid.offsetWidth - 16 * (widths.length - 1)) * scale /
          widths.length;
        drag.current = { x: e.clientX, unit };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
          preview(value(e));
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        const next = value(e);
        if (Math.abs(e.clientX - drag.current.x) > 1) save(next);
        drag.current = undefined;
        preview();
      }}
      onLostPointerCapture={() => {
        preview();
        drag.current = undefined;
      }}
      onDoubleClick={() => save(widths.map(() => 1))}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          const step=(e.shiftKey ? .05 : .01)*widths.length;
          save(resizePair(widths, index, e.key === "ArrowLeft" ? -step : step));
        }
      }}
    />
  );
}

// Layout for reading questions is temporary. Only dividers in the document
// itself write a Layout to the editing session.
export function QuestionPair({index,question,children}:{
  index:number;question:React.ReactNode;children:React.ReactNode;
}){
  const [compare,pair]=useState(false);
  const [split,setSplit]=useState([.82,1.18]);
  const [preview,previewSplit]=useState<number[]>();
  return <>
    <button type="button" className="zl-compare" aria-pressed={compare}
      title="原题和解析可分别滚动，不改动笔记内容" onClick={()=>pair(!compare)}>
      <PanelsTopLeft/>{compare?"退出对照":"对照原题与解析"}
    </button>
    <div className={compare?"zl-pair-scroll":undefined}>
      <div className={compare?"zl-grid zl-pair":undefined}
        style={compare?{...laneStyle(preview??split),minWidth:"436px"}:undefined}>
        <div className="zl-question">
          {compare&&<div className="zl-pair-name">原题</div>}
          <div className="zl-question-body" key={index}>{question}</div>
          {compare&&<Divider index={0} widths={split} preview={previewSplit} save={setSplit}/>}
        </div>
        <div className="zl-answer">
          {compare&&<div className="zl-pair-name">解析</div>}
          <div className="zl-answer-body" key={index}>{children}</div>
        </div>
      </div>
    </div>
  </>;
}

export function NoteFlow({
  part,
  progress,
  text,
  layout,
  assets,
  excerpt,
  mark,
}: {
  part?:number;
  progress?: DemoProgress;
  text: string;
  layout?: Layout;
  assets?: Assets;
  mark?: string;
  excerpt?: (n: number) => React.ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [sizing,preview]=useState<number[]>();
  const edit=useContext(NoteEditing);
  const write=edit&&part!==undefined?edit.put:undefined;
  const stored=unpackLayout(text,layout);
  const widths=stored?layout!.widths:[1];
  if ((!stored || (!write && part===undefined && widths.length===1)) && !mark)
    return <TextChange.Provider value={write?s=>write(part!,s):undefined}>
      <div data-prose-page={write?part:undefined} data-note-page={part}>
        <DemoPage.Provider value={{page: part, progress}}>
          <StudyContent excerpt={excerpt} text={text} assets={assets} />
        </DemoPage.Provider>
      </div>
    </TextChange.Provider>;
  const cells = pageCells(text, layout);
  let offset = 0;
  const starts = new Map(cells.map(cell => {
    const start = offset;
    if (cell.kind === "interactive") offset += parseBody(cell.source).clips.length;
    return [cell.id, start] as const;
  }));
  const multi = widths.length > 1;
  return (
    <>
      {multi && <LaneJump row={row} widths={widths} />}
      <div ref={row} className={multi ? "zl-scroll zl-view" : ""} data-prose-page={write?part:undefined} data-note-page={part}>
        <div
          className={multi ? "zl-grid" : ""}
          style={multi ? laneStyle(sizing??widths) : undefined}
        >
          {widths.map((_, n) => (
            <div key={n} className="zl-read">
              <div className="zl-content">
              {cells
                .filter((c) => c.lane === n)
                .map((c) => (
                  <div
                    className="zl-cell"
                    key={c.id}
                    data-prose-cell={c.id}
                    data-evidence={mark === c.id || undefined}
                  >
                    <TextChange.Provider value={write?s=>{
                      const next=packLayout(cells.map(cell=>cell.id===c.id?{...cell,source:s}:cell),widths);
                      write(part!,next.text,next.layout);
                    }:undefined}>
                      <DemoPage.Provider value={{page: part, offset: starts.get(c.id), progress}}>
                        <StudyContent excerpt={excerpt} text={c.source} assets={assets} />
                      </DemoPage.Provider>
                    </TextChange.Provider>
                  </div>
                ))}
              </div>
              {multi&&write&&n<widths.length-1&&
                <Divider index={n} widths={widths} preview={preview}
                  save={w=>write(part!,text,{...layout!,widths:w})}/>}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
