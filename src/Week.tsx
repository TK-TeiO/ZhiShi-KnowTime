import { useState, useMemo, useRef, useEffect, type DragEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  GripVertical,
  Moon,
  Sunrise,
  Sun,
  Sunset,
  Plus,
  Play,
  Trash2,
  X,
  Timer,
} from "lucide-react";
import {
  brief,
  clock,
  date,
  pad,
  shift,
  uid,
  type Data,
  type Item,
  type Log,
} from "./model";
import { scheduledMs, slotTime, type Slot } from "./schedule";
import "./week.css";

type Props = {
  d: Data;
  patch: (u: Partial<Data>) => void;
  now: number;
  all: Log[];
  startTask: (task: string) => void;
};

const bands = [
  { label: "上午", from: 0, to: 720, at: 540, Icon: Sunrise },
  { label: "中午", from: 720, to: 840, at: 720, Icon: Sun },
  { label: "下午", from: 840, to: 1080, at: 840, Icon: Sunset },
  { label: "晚上", from: 1080, to: 1440, at: 1140, Icon: Moon },
];
const time = (m: number) => pad(Math.floor(m / 60)) + ":" + pad(m % 60);
const minutes = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return 60 * h + m;
};
const monday = (day: string) =>
  shift(day, -(new Date(day + "T12:00").getDay() + 6) % 7);
const range = (x: Slot) => time(x.start) + "–" + time(x.end);
const monthDay = (day: string) =>
  Number(day.slice(5, 7)) + "月" + Number(day.slice(8)) + "日";

function choices(items: Item[]) {
  const result: { item: Item; depth: number; path: string }[] = [];
  function visit(parent: string, depth: number, prefix: string) {
    for (const item of items.filter((x) => x.parent === parent)) {
      const path = prefix + item.name;
      result.push({ item, depth, path });
      visit(item.id, depth + 1, path + " / ");
    }
  }
  visit("", 0, "");
  return result;
}

function conflict(x: Slot, slots: Slot[]) {
  return slots.some(
    (s) =>
      s.id !== x.id && s.day === x.day && x.start < s.end && x.end > s.start,
  );
}

export function Week({ d, patch, now, all, startTask }: Props) {
  const today = date(new Date(now));
  const [anchor, setAnchor] = useState("");
  const [closed, setClosed] = useState(false);
  const [selected, select] = useState("");
  const [actual, setActual] = useState(true);
  const [editing, edit] = useState<Slot | null>(null);
  const [over, setOver] = useState("");
  const drag = useRef<{ task: string; slot?: Slot } | null>(null);
  const tasks = useMemo(() => choices(d.items), [d.items]);
  const name = (id: string) =>
    tasks.find((t) => t.item.id === id)?.item.name ?? "已删除任务";
  const slots = d.schedule ?? [];
  const first = monday(anchor || today);
  const days = Array.from({ length: 7 }, (_, i) => shift(first, i));
  const planned = slots
    .filter((s) => days.includes(s.day))
    .sort((a, b) => a.start - b.start);
  const left = slotTime(first, 0),
    right = slotTime(days[6], 1440);
  const weekLogs = all
    .filter((l) => l.start < right && l.end > left)
    .sort((a, b) => a.start - b.start);
  const full = planned.reduce((n, s) => n + s.end - s.start, 0);
  const live =
    d.active?.since && d.active.phase !== "rest" ? d.active.task : "";
  const matching = useMemo(() => {
    const ids = new Set<string>();
    let id = live;
    while (id && !ids.has(id)) {
      ids.add(id);
      id = d.items.find((i) => i.id === id)?.parent || "";
    }
    return ids;
  }, [live, d.items]);

  function save(s: Slot) {
    patch({
      schedule: [
        ...slots.filter((x) => x.id !== s.id),
        { ...s, id: s.id || uid() },
      ],
    });
    if (!days.includes(s.day)) setAnchor(s.day);
    edit(null);
    select("");
  }
  function begin(e: DragEvent, task: string, slot?: Slot) {
    drag.current = { task, slot };
    e.dataTransfer.setData("text/plain", name(task));
    e.dataTransfer.effectAllowed = slot ? "move" : "copy";
  }
  function clearDrag() {
    drag.current = null;
    setOver("");
  }
  function place(day: string, band: (typeof bands)[number], drop = false) {
    const old = drop ? drag.current?.slot : undefined;
    const task = (drop && drag.current?.task) || selected || d.task;
    const length = old ? old.end - old.start : 60;
    // 同时段横向改期保留准确钟点。新安排优先占用该格的下一个空档。
    let start =
      old && old.start >= band.from && old.start < band.to
        ? old.start
        : band.at;
    if (!old) {
      for (const s of planned) {
        if (s.day === day && s.start < start + length && s.end > start)
          start = s.end;
      }
      if (start + length > band.to) start = band.at;
    }
    const s = { id: old?.id ?? "", day, task, start, end: start + length };
    if (drop && s.end <= 1440 && !conflict(s, slots)) save(s);
    else edit(s);
  }
  function card(s: Slot) {
    const ms = scheduledMs(s, d.items, weekLogs);
    const from = slotTime(s.day, s.start),
      to = slotTime(s.day, s.end);
    const ratio = Math.min(1, ms / Math.max(1, to - from));
    const inSlot = now >= from && now < to;
    const state =
      ratio >= 1
        ? "已达成"
        : inSlot && matching.has(s.task)
          ? "计时中"
          : inSlot
            ? "到点了"
            : now < from
              ? "待开始"
              : ms
                ? "部分完成"
                : "未计时";
    const title = name(s.task);
    return (
      <div
        key={s.id}
        className={
          "wk-card" + (inSlot ? " wk-now" : "") + (ms ? " wk-hit" : "")
        }
        draggable
        onDragStart={(e) => begin(e, s.task, s)}
        onDragEnd={clearDrag}
      >
        <button
          className="wk-edit"
          onClick={() => edit(s)}
          title={
            title + " · " + range(s) + " · 匹配 " + brief(ms) + "，点击编辑"
          }
        >
          <span>
            {time(s.start)}–<wbr />
            {time(s.end)}
          </span>
          <b>{title}</b>
          <span>{state}</span>
          <strong>{brief(ms)}</strong>
          <span className="wk-progress">
            <span style={{ width: ratio * 100 + "%" }} />
          </span>
        </button>
        <button
          className="wk-start"
          onClick={() => startTask(s.task)}
          title={"开始计时 · " + title}
          aria-label={"开始计时 · " + title}
        >
          <Play />
        </button>
      </div>
    );
  }
  return (
    <div className="wk">
      <div className="wk-bar">
        <button
          aria-expanded={!closed}
          onClick={() => setClosed(!closed)}
          title={closed ? "展开任务" : "收起任务"}
        >
          {closed ? <PanelLeftOpen /> : <PanelLeftClose />}任务
        </button>
        <button title="上一周" onClick={() => setAnchor(shift(first, -7))}>
          <ChevronLeft />
        </button>
        <b>
          {first.slice(0, 4)}年{monthDay(first)} –{" "}
          {days[6].slice(0, 4) !== first.slice(0, 4) &&
            days[6].slice(0, 4) + "年"}
          {monthDay(days[6])}
        </b>
        <button title="下一周" onClick={() => setAnchor(shift(first, 7))}>
          <ChevronRight />
        </button>
        <button className="wk-today" onClick={() => setAnchor("")}>
          今天
        </button>
        <span className="spacer" />
        <small>
          {planned.length} 项安排{full > 0 && " · " + brief(full * 60000)}
        </small>
        <button
          aria-pressed={actual}
          onClick={() => setActual(!actual)}
          title="显示或隐藏实际计时"
        >
          <Timer />
          实际计时
        </button>
      </div>
      <div className="wk-body">
        {!closed && (
          <section className="wk-tasks">
            <h2>计划任务</h2>
            <small>
              {selected
                ? "已选中，请点击时间格"
                : "拖入右侧，或点选后再点时间格"}
            </small>
            <div>
              {tasks.map(({ item, depth, path }) => (
                <button
                  key={item.id}
                  draggable
                  onDragStart={(e) => begin(e, item.id)}
                  onDragEnd={clearDrag}
                  className={!depth ? "wk-book" : ""}
                  aria-pressed={selected === item.id}
                  style={{ paddingLeft: 4 + Math.min(depth, 4) * 7 }}
                  title={path}
                  onClick={() => select(selected === item.id ? "" : item.id)}
                >
                  <GripVertical />
                  <span>
                    {item.name}
                    {item.done && " ✓"}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
        <section className="wk-calendar">
          <div className="wk-grid">
            <div className="wk-head">
              <small>时段</small>
            </div>
            {days.map((day, i) => (
              <div
                key={day}
                className={"wk-head" + (day === today ? " wk-current" : "")}
              >
                周{"一二三四五六日"[i]}
                <b>{Number(day.slice(8))}</b>
              </div>
            ))}
            {bands.flatMap((band) => [
              <div key={band.label} className="wk-band">
                <band.Icon />
                <b>{band.label}</b>
                <small>
                  {time(band.from)}
                  <br />
                  {time(band.to)}
                </small>
              </div>,
              ...days.map((day) => {
                const key = day + band.label;
                const list = planned.filter(
                  (s) =>
                    s.day === day && s.start >= band.from && s.start < band.to,
                );
                const a = slotTime(day, band.from),
                  b = slotTime(day, band.to);
                const traces = actual
                  ? weekLogs.filter((l) => l.start < b && l.end > a)
                  : [];
                return (
                  <div
                    key={key}
                    className={
                      "wk-cell" +
                      (day === today ? " wk-current" : "") +
                      (over === key ? " wk-over" : "")
                    }
                    onDragOver={(e) => {
                      if (!drag.current) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = drag.current.slot
                        ? "move"
                        : "copy";
                      setOver(key);
                    }}
                    onDragLeave={(e) => {
                      if (
                        !e.currentTarget.contains(
                          e.relatedTarget as Node | null,
                        )
                      )
                        setOver("");
                    }}
                    onDrop={(e) => {
                      if (!drag.current) return;
                      e.preventDefault();
                      place(day, band, true);
                      clearDrag();
                    }}
                  >
                    {list.map(card)}
                    <button
                      className="wk-add"
                      title={monthDay(day) + band.label + " · 添加安排"}
                      onClick={() => place(day, band)}
                    >
                      <Plus />
                    </button>
                    {traces.map((l) => {
                      const start = Math.max(l.start, a),
                        end = Math.min(l.end, b);
                      const title = l.title || name(l.task);
                      return (
                        <div
                          className="wk-trace"
                          key={l.task + "-" + l.start}
                          title={
                            title +
                            " · " +
                            clock(start) +
                            "–" +
                            (end === slotTime(day, 1440)
                              ? "24:00"
                              : clock(end)) +
                            " · " +
                            brief(end - start)
                          }
                        >
                          <span>{title}</span>
                          <b>{brief(end - start)}</b>
                        </div>
                      );
                    })}
                  </div>
                );
              }),
            ])}
          </div>
        </section>
      </div>
      <div className="wk-help">
        <small>
          拖入默认安排 1
          小时，点卡片可调整或删除。匹配时长只统计安排内本任务和子任务的计时。知时运行时，未开始的安排会在窗口内提醒。
        </small>
      </div>
      {editing && (
        <Editor
          initial={editing}
          tasks={tasks}
          slots={slots}
          save={save}
          close={() => edit(null)}
          remove={() => {
            patch({ schedule: slots.filter((s) => s.id !== editing.id) });
            edit(null);
          }}
        />
      )}
    </div>
  );
}

function Editor({
  initial,
  tasks,
  slots,
  save,
  close,
  remove,
}: {
  initial: Slot;
  tasks: ReturnType<typeof choices>;
  slots: Slot[];
  save: (s: Slot) => void;
  close: () => void;
  remove: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [task, setTask] = useState(initial.task);
  const [day, setDay] = useState(initial.day);
  const [start, setStart] = useState(time(initial.start));
  const [end, setEnd] = useState(
    initial.end >= 1440 ? "00:00" : time(initial.end),
  );
  const s = {
    id: initial.id,
    task,
    day,
    start: minutes(start),
    end: end === "00:00" ? 1440 : minutes(end),
  };
  const warning =
    !day || !start || !end || !tasks.some((t) => t.item.id === task)
      ? "请补全安排信息"
      : s.start >= s.end
        ? "结束时间需晚于开始时间"
        : conflict(s, slots)
          ? "这个时间已有安排，请调整时段"
          : "";
  return (
    <dialog
      ref={dialog}
      className="wk-dialog"
      aria-label="编辑安排"
      onCancel={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!warning) save(s);
        }}
      >
        <header>
          <h2>{initial.id ? "编辑安排" : "添加安排"}</h2>
          <button type="button" title="关闭" onClick={close}>
            <X />
          </button>
        </header>
        <label>
          计划任务
          <select
            required
            value={task}
            onChange={(e) => setTask(e.target.value)}
          >
            {tasks.map((t) => (
              <option key={t.item.id} value={t.item.id}>
                {t.path}
              </option>
            ))}
          </select>
        </label>
        <label>
          安排日期
          <input
            required
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <div className="row">
          <label>
            开始时间
            <input
              type="time"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            结束时间
            <input
              type="time"
              required
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
        <small className={warning ? "danger" : ""} aria-live="polite">
          {warning ||
            "共 " +
              brief((s.end - s.start) * 60000) +
              " · 结束时间 00:00 表示当天结束"}
        </small>
        <footer>
          {initial.id && (
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (confirm("删除这项安排？计划任务和实际计时都会保留。"))
                  remove();
              }}
            >
              <Trash2 />
              删除安排
            </button>
          )}
          <span className="spacer" />
          <button type="button" onClick={close}>
            取消
          </button>
          <button type="submit" className="primary" disabled={!!warning}>
            保存安排
          </button>
        </footer>
      </form>
    </dialog>
  );
}
