import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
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

type Props = {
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
  const progress = new Map<string, { count: number; done: number }>();
  function visit(item: Item) {
    const kids = children.get(item.id) ?? [];
    const leaf = !kids.length && !!item.parent;
    const result = { count: Number(leaf), done: Number(leaf && item.done) };
    for (const kid of kids) {
      const child = visit(kid);
      result.count += child.count;
      result.done += child.done;
    }
    progress.set(item.id, result);
    return result;
  }
  const books = children.get("") ?? [];
  books.forEach(visit);
  function complete(item: Item) {
    const p = progress.get(item.id)!;
    return p.count > 0 && p.count === p.done;
  }
  function path(book: Item, id: string) {
    const trail = [];
    let current = byId.get(id);
    while (current?.parent) {
      trail.unshift(current);
      current = byId.get(current.parent);
    }
    return current === book ? [book, ...trail] : [book];
  }
  return { books, byId, children, progress, complete, path };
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

export function PlanBoard({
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
  const { count, done } = tree.progress.get(book.id)!;
  const percent = count ? Math.round((done * 100) / count) : 0;
  const [browsing, browse] = useState("");
  const previous = useRef(d.items);
  const scroller = useRef<HTMLDivElement>(null);
  const cursor = d.active && browsing ? browsing : d.task;
  const path = tree.path(book, cursor);
  const columns = path.filter((x) => tree.children.has(x.id));

  useLayoutEffect(() => {
    // During a session, adding a task only opens its branch.
    if (!d.active) browse("");
    else if (d.items.length === previous.current.length + 1)
      browse(d.items.at(-1)!.id);
    previous.current = d.items;
  }, [d.items, d.active]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.querySelectorAll(".pb-path").forEach((row) => {
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    el.scrollLeft = el.scrollWidth;
  }, [cursor, book.id, columns.length]);

  function select(id: string) {
    if (d.active) browse(id);
    else if (id !== d.task) patch({ task: id, title: "" });
  }

  function switchBook(id: string) {
    browse("");
    patch(d.active ? { book: id } : { book: id, task: id, title: "" });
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
      <div className="pb-summary">
        <div className="pb-meter" title="整本进度只统计没有子任务的任务">
          <span>
            任务进度
            <b>
              {done} / {count}
            </b>
          </span>
          <b>{percent}%</b>
          <progress aria-label="整本任务进度" value={done} max={count || 1} />
        </div>
        <div className="pb-stats">
          <Duration ms={total(book.id)} target={book.target} />
          <Deadline due={book.due} today={today} />
        </div>
      </div>

      {count ? (
        <div className="pb-scroll" ref={scroller}>
          {columns.map((parent, depth) => {
            const list = tree.children.get(parent.id)!;
            const finished = list.filter(tree.complete).length;
            const label = depth ? parent.name : "一级任务";
            return (
              <div className="pb-column" key={parent.id}>
                <div className="pb-label">
                  <b title={label}>{label}</b>
                  <span title="本层已完成数 / 本层总数">
                    {finished} / {list.length}
                  </span>
                </div>
                <div className="pb-list">
                  {list.map((x) => {
                    const group = tree.children.has(x.id);
                    const complete = tree.complete(x);
                    const chosen = x.id === path[depth + 1]?.id;
                    const timed = x.id === (d.active?.task ?? d.task);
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
                          title={
                            title +
                            (d.active ? " · 浏览任务" : " · 选为计时任务")
                          }
                          onClick={() => select(x.id)}
                        >
                          <strong>{x.name}</strong>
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
          <small title={d.active.title}>
            <Timer />
            {d.active.since
              ? d.active.phase === "rest"
                ? "休息中"
                : "计时中"
              : "已暂停"}{" "}
            · {d.active.title}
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
