import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleMinus,
  Clock3,
  ListChecks,
  PenLine,
  Plus,
  RotateCcw,
  Sparkles,
  Timer,
} from "lucide-react";
import { brief } from "./model";
import type { Data, Item } from "./model";
import "./plan.css";
import {GrowthStrip} from "./GrowthCenter";

type Props = {
  grow:()=>void;
  d: Data;
  patch: (update: Partial<Data>) => void;
  plan: (parent: string, editing?: Item) => void;
  total: (id: string) => number;
  suggest: () => void;
  busy: boolean;
  today: string;
};

function indexPlan(items: Item[]) {
  const byId = new Map(items.map((x) => [x.id, x]));
  const children = new Map<string, Item[]>();
  for (const item of items) {
    const siblings = children.get(item.parent) ?? [];
    siblings.push(item);
    children.set(item.parent, siblings);
  }
  const books = children.get("") ?? [];
  const completion = new Map<string, boolean>();
  function complete(item: Item): boolean {
    const stored = completion.get(item.id);
    if (stored !== undefined) return stored;
    const result = children.get(item.id)?.every(complete) ?? item.done;
    completion.set(item.id, result);
    return result;
  }
  function lineage(id: string) {
    const trail = [];
    let current = byId.get(id);
    while (current?.parent) {
      trail.unshift(current);
      current = byId.get(current.parent);
    }
    if (current) trail.unshift(current);
    return trail;
  }
  function path(book: Item, id: string) {
    const trail = lineage(id);
    return trail[0] === book ? trail : [book];
  }
  return { books, byId, children, complete, path, lineage };
}

function Deadline({ due, today }: { due: string; today: string }) {
  if (!due) return null;
  // Date-only inputs parse at UTC midnight, independent of local DST.
  const days = (Date.parse(due) - Date.parse(today)) / 86400000;
  if (!Number.isFinite(days)) return null;
  return (
    <time
      className={"pb-date" + (days < 0 ? " pb-overdue" : "")}
      dateTime={due}
    >
      <CalendarDays />
      <span>{due.slice(2)}</span>
      <span>
        {days < 0
          ? "已逾期 " + -days + " 天"
          : days
            ? "剩 " + days + " 天"
            : "今天截止"}
      </span>
    </time>
  );
}

function Duration({ ms, target }: { ms: number; target: number }) {
  return (
    <span className="pb-duration">
      <Clock3 />
      <span>累计 {brief(ms)}</span>
      {target > 0 && <span> / 目标 {brief(target * 60000)}</span>}
    </span>
  );
}

function revealBranch(board: HTMLDivElement, animate: boolean, alignEnd = true) {
  const behavior =
    animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "smooth"
      : "instant";
  // Each column scrolls independently. Revealing every ancestor with
  // scrollIntoView would also move the horizontal viewport back and forth.
  for (const row of board.querySelectorAll<HTMLElement>(".pb-path")) {
    const list = row.parentElement!;
    const item = row.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    const delta =
      item.top < box.top || item.height > box.height
        ? item.top - box.top - 5
        : item.bottom > box.bottom
          ? item.bottom - box.bottom + 5
          : 0;
    if (delta) list.scrollBy({ top: delta, behavior });
  }
  if (alignEnd)
    board.scrollTo({ left: board.scrollWidth - board.clientWidth, behavior });
  if (animate)
    board.scrollIntoView({ block: "nearest", inline: "nearest", behavior });
}

export function PlanBoard({
  grow,
  d,
  patch,
  plan,
  total,
  suggest,
  busy,
  today,
}: Props) {
  const tree = useMemo(() => indexPlan(d.items), [d.items]);
  const book = tree.byId.get(d.book)!;
  const count = tree.children.get(book.id)?.length ?? 0;
  const [browsing, browse] = useState("");
  const previous = useRef(d.items);
  const scroller = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const cursor = d.active && browsing ? browsing : d.task;
  const path = tree.path(book, cursor);
  // The running timer can belong to another branch with the same leaf name.
  const timed = d.active ? tree.lineage(d.active.task) : [];
  const timedPath = timed.map((x) => x.name).join(" / ");
  const branch = timed.find((x, i) => x !== path[i]);
  const timedTitle =
    branch && branch !== timed.at(-1)
      ? branch.name + (branch === timed.at(-2) ? " / " : " / … / ") + d.active?.title
      : d.active?.title;
  const columns = path.filter((x) => tree.children.has(x.id));
  const folded = path.length > 5 ? path.slice(1, -3) : [];

  useLayoutEffect(() => {
    // During a session, adding a task only opens its branch.
    if (!d.active) browse("");
    else if (d.items.length === previous.current.length + 1)
      browse(d.items.at(-1)!.id);
    previous.current = d.items;
  }, [d.items, d.active]);

  useLayoutEffect(() => {
    const board = scroller.current;
    if (!board) return;
    revealBranch(board, mounted.current);
    mounted.current = true;
    // A height change can hide a selected row even when the columns still fit.
    let width = board.clientWidth;
    let height = board.clientHeight;
    const size = new ResizeObserver(() => {
      const widthChanged = board.clientWidth !== width;
      if (!widthChanged && board.clientHeight === height) return;
      width = board.clientWidth;
      height = board.clientHeight;
      revealBranch(board, false, widthChanged);
    });
    size.observe(board);
    return () => size.disconnect();
  }, [cursor, book.id, columns.length]);

  function select(id: string) {
    if (id === cursor && scroller.current) {
      revealBranch(scroller.current, true);
      return;
    }
    if (d.active) browse(id);
    else if (id !== d.task) patch({ task: id });
  }

  function switchBook(id: string) {
    browse("");
    patch(d.active ? { book: id } : { book: id, task: id });
  }

  return (
    <section className="planBoard" aria-label="计划书">
      <div className="pb-bar">
        <h2>
          <BookOpen />
          计划书
        </h2>
        <select
          aria-label="选择计划书"
          title={book.name}
          value={book.id}
          onChange={(e) => switchBook(e.currentTarget.value)}
        >
          {tree.books.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        {book.id !== "base" && (
          <button title="编辑计划书" onClick={() => plan("", book)}>
            <PenLine />
          </button>
        )}
        <button onClick={() => plan("")}>
          <Plus />
          新建
        </button>
        <button className="pb-assist" disabled={busy} onClick={suggest}>
          <Sparkles />
          帮我拆解计划
        </button>
      </div>
      <GrowthStrip d={d} open={grow}/>
      <div className="pb-stats">
        {count > 0 && (
          <div className="pb-navigation">
            {path.length > 1 && (
              <button
                className="pb-back"
                title="返回上一级"
                aria-label="返回上一级"
                onClick={() => select(path[path.length - 2].id)}
              >
                <ArrowLeft />
              </button>
            )}
            <nav aria-label="当前任务路径" className="pb-trail">
              {path.map((item, i) => {
                if (i > 0 && i <= folded.length) {
                  if (i !== 1) return null;
                  return (
                    <span key="folded" className="pb-fold">
                      <ChevronRight aria-hidden="true" />
                      <label title="跳转到上级任务">
                        <span aria-hidden="true">···</span>
                        <select
                          aria-label="跳转到上级任务"
                          value=""
                          onChange={(e) => select(e.currentTarget.value)}
                        >
                          <option disabled value="">
                            上级任务
                          </option>
                          {folded.map((ancestor, j) => (
                            <option key={ancestor.id} value={ancestor.id}>
                              第 {j + 1} 级 · {ancestor.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </span>
                  );
                }
                return (
                  <span key={item.id}>
                    {i > 0 && <ChevronRight aria-hidden="true" />}
                    {i === path.length - 1 ? (
                      <b aria-current="location" title={item.name}>
                        {item.name}
                      </b>
                    ) : (
                      <button
                        title={"返回「" + item.name + "」"}
                        onClick={() => select(item.id)}
                      >
                        {item.name}
                      </button>
                    )}
                  </span>
                );
              })}
            </nav>
          </div>
        )}
        <Duration ms={total(book.id)} target={book.target} />
        <Deadline due={book.due} today={today} />
      </div>
      {count ? (
        <div className="pb-scroll" ref={scroller}>
          {columns.map((parent, depth) => {
            const list = tree.children.get(parent.id)!;
            const finished = list.filter(tree.complete).length;
            return (
              <div
                className="pb-column"
                role="group"
                aria-label={"第 " + (depth + 1) + " 级 · " + parent.name}
                key={parent.id}
              >
                <div className="pb-label">
                  <span className="pb-level">第 {depth + 1} 级</span>
                  <b title={parent.name}>{parent.name}</b>
                  <span className="pb-progress" title="本层已完成数 / 本层总数">
                    任务进度 {finished} / {list.length}
                  </span>
                </div>
                <div className="pb-list">
                  {list.map((x) => {
                    const group = tree.children.has(x.id);
                    const complete = tree.complete(x);
                    const chosen = x.id === path[depth + 1]?.id;
                    const current = chosen && x.id === cursor;
                    const timed = x.id === d.active?.task;
                    const status = complete ? (
                      <CircleCheck />
                    ) : group ? (
                      <CircleMinus />
                    ) : (
                      <Circle />
                    );
                    const title = [...path.slice(0, depth + 1), x]
                      .map((t) => t.name)
                      .join(" / ");
                    return (
                      <div
                        key={x.id}
                        className={
                          "pb-item" +
                          (chosen ? " pb-path" : "") +
                          (current ? " pb-current" : "") +
                          (timed ? " pb-timed" : "") +
                          (complete ? " pb-done" : "")
                        }
                      >
                        {group ? (
                          <span
                            className="pb-check"
                            title={
                              complete ? "子任务全部完成" : "还有子任务未完成"
                            }
                          >
                            {status}
                          </span>
                        ) : (
                          <button
                            className="pb-check"
                            aria-label="切换完成"
                            aria-pressed={complete}
                            title={complete ? "标为未完成" : "标为完成"}
                            onClick={() =>
                              patch({
                                items: d.items.map((y) =>
                                  y === x ? { ...x, done: !x.done } : y,
                                ),
                              })
                            }
                          >
                            {status}
                          </button>
                        )}
                        <button
                          className="pb-open"
                          aria-pressed={chosen}
                          aria-current={current ? "true" : undefined}
                          aria-expanded={group ? chosen : undefined}
                          title={
                            title +
                            (d.active ? " · 浏览任务" : " · 选为计时任务")
                          }
                          onClick={() => select(x.id)}
                        >
                          <strong>
                            {timed && <Timer aria-label="当前计时对象" />}
                            {x.name}
                          </strong>
                          <Duration ms={total(x.id)} target={x.target} />
                          <Deadline due={x.due} today={today} />
                        </button>
                        <div className="pb-tools">
                          <button
                            title="编辑任务"
                            onClick={() => plan(parent.id, x)}
                          >
                            <PenLine />
                          </button>
                          <button title="添加子任务" onClick={() => plan(x.id)}>
                            <Plus />
                          </button>
                        </div>
                        {group && <ChevronRight className="pb-next" />}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="pb-blank">
          <div>
            <ListChecks />
          </div>
          <b>还没有任务</b>
          <p>添加一个任务，选中它就能开始计时。</p>
        </div>
      )}

      <div className="pb-bottom">
        {d.active ? (
          <small title={timedPath || d.active.title}>
            <Timer />
            {d.active.since
              ? d.active.phase === "rest"
                ? "休息中"
                : "计时中"
              : "已暂停"}{" "}
            · {timedTitle}
          </small>
        ) : d.task !== book.id ? (
          <button onClick={() => select(book.id)}>
            <RotateCcw />
            返回整本计时
          </button>
        ) : (
          count > 0 && <small>点击任务可选为计时对象</small>
        )}
        <button className="primary" onClick={() => plan(book.id)}>
          <Plus />
          添加任务
        </button>
      </div>
    </section>
  );
}
