import {
  useState,
  useMemo,
  useRef,
  useEffect,
  type CSSProperties,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  GripVertical,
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
import { conflict, scheduledMs, slotTime, type Slot } from "./schedule";
import {
  START,
  FINISH,
  axisDay,
  onAxis,
  visiblePart,
  newSlot,
  type Step,
} from "./weekAxis";
import { useScheduleDrag } from "./useScheduleDrag";
import "./week.css";

type Props = {
  d: Data;
  patch: (u: Partial<Data>) => void;
  now: number;
  all: Log[];
  startTask: (task: string) => void;
};

const time = (m: number) => pad(Math.floor(m / 60) % 24) + ":" + pad(m % 60);
const minutes = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return 60 * h + m;
};
const monday = (day: string) =>
  shift(day, -(new Date(day + "T12:00").getDay() + 6) % 7);
const range = (x: Slot) =>
  time(x.start) + "–" + (x.end >= 1440 ? "次日 " : "") + time(x.end);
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

export function Week({ d, patch, now, all, startTask }: Props) {
  const local = new Date(now);
  const minute = local.getHours() * 60 + local.getMinutes();
  const today = axisDay(date(local), minute);
  const [anchor, setAnchor] = useState("");
  const [closed, setClosed] = useState(false);
  const [selected, select] = useState("");
  const [actual, setActual] = useState(true);
  const [editing, edit] = useState<Slot | null>(null);
  const tasks = useMemo(() => choices(d.items), [d.items]);
  const name = (id: string) =>
    tasks.find((t) => t.item.id === id)?.item.name ?? "已删除任务";
  const slots = d.schedule ?? [];
  const step = d.scheduleStep === 5 ? 5 : 15;
  const hour = step === 15 ? 80 : 192;
  const px = (m: number) => (m * hour) / 60;
  const at = (m: number) => px(m - START);
  const first = monday(anchor || today);
  const days = Array.from({ length: 7 }, (_, i) => shift(first, i));
  const left = slotTime(first, START),
    right = slotTime(days[6], FINISH);
  const planned = useMemo(
    () =>
      slots
        .filter(
          (s) =>
            slotTime(s.day, s.start) < right && slotTime(s.day, s.end) > left,
        )
        .sort((a, b) => slotTime(a.day, a.start) - slotTime(b.day, b.start)),
    [slots, left, right],
  );
  const full = planned.reduce(
    (n, s) =>
      n +
      Math.min(right, slotTime(s.day, s.end)) -
      Math.max(left, slotTime(s.day, s.start)),
    0,
  );
  const weekLogs = useMemo(
    () => all.filter((l) => l.start < right && l.end > left),
    [all, left, right],
  );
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
    if (conflict(s, slots)) return;
    patch({
      schedule: [
        ...slots.filter((x) => x.id !== s.id),
        { ...s, id: s.id || uid() },
      ],
    });
    const column = axisDay(s.day, s.start);
    if (!days.includes(column)) setAnchor(column);
    if (editing) {
      requestAnimationFrame(() => {
        const v = drag.viewport.current;
        const y = at(onAxis(s, column).start);
        if (v && (y < v.scrollTop || y + 100 > v.scrollTop + v.clientHeight))
          v.scrollTop = Math.max(0, y - v.clientHeight / 3);
      });
    }
    edit(null);
    select("");
  }
  const drag = useScheduleDrag(step, slots, save, edit, !selected);
  const preview = drag.preview;
  const nowY = at(minute < START ? minute + 1440 : minute);
  function zoom(next: Step) {
    if (next === step) return;
    const v = drag.viewport.current!;
    const offset =
      v.scrollTop === 0
        ? 0
        : (v.clientHeight - v.firstElementChild!.clientHeight) / 2;
    const target =
      ((v.scrollTop + offset) / hour) * (next === 15 ? 80 : 192) - offset;
    patch({ scheduleStep: next });
    requestAnimationFrame(() => {
      v.scrollTop = target;
    });
  }
  const matched = useMemo(
    () => new Map(planned.map((s) => [s.id, scheduledMs(s, d.items, all)])),
    [planned, d.items, all],
  );
  function card(s: Slot, day: string, ghost = false) {
    const part = visiblePart(s, day);
    if (!part) return null;
    const height = px(part.end - part.start);
    const title = name(s.task);
    const style = { top: at(part.start), height };
    if (ghost)
      return (
        <div
          className={"wk-ghost" + (preview?.blocked ? " wk-invalid" : "")}
          style={style}
        >
          {height >= 26 && title}
        </div>
      );
    const ms = matched.get(s.id) ?? 0;
    const from = slotTime(s.day, s.start),
      to = slotTime(s.day, s.end);
    const current = now >= from && now < to;
    const state =
      ms >= to - from
        ? "已达成"
        : current && matching.has(s.task)
          ? "计时中"
          : current
            ? "到点了"
            : now < from
              ? "待开始"
              : ms
                ? "部分完成"
                : "未计时";
    const desc =
      title + " · " + range(s) + " · " + state + " · 匹配 " + brief(ms);
    const grip = (edge: "start" | "end") => (
      <span
        className={"wk-resize wk-" + edge + "-edge"}
        title={edge === "start" ? "拖动调整开始时间" : "拖动调整结束时间"}
        onPointerDown={(e) => drag.begin(e, edge, s.task, day, s)}
      />
    );
    return (
      <div
        key={s.id}
        style={style}
        className={
          "wk-card" +
          (current ? " wk-now" : "") +
          (ms ? " wk-hit" : "") +
          (height < 39 ? " wk-small" : "") +
          (height < 24 ? " wk-tiny" : "") +
          (height < 15 ? " wk-sliver" : "") +
          (preview?.slot.id === s.id ? " wk-origin" : "")
        }
        data-label={title + " · " + range(s)}
        data-start={s.start}
        data-end={s.end}
      >
        <button
          className="wk-edit"
          title={desc + "，点击编辑"}
          aria-label={desc}
          onClick={() => edit(s)}
          onPointerDown={(e) => drag.begin(e, "move", s.task, day, s)}
        >
          <b>
            {!part.head && "↳ "}
            {title}
            {!part.tail && " ↘"}
          </b>
          {height >= 39 && (
            <span>
              {time(s.start)}–{time(s.end)}
            </span>
          )}
          {height >= 62 && (
            <small>
              {state}
              {ms > 0 && <span>{brief(ms)}</span>}
            </small>
          )}
        </button>
        <button
          className="wk-start"
          onClick={() => startTask(s.task)}
          title={"开始计时 · " + title}
          aria-label={"开始计时 · " + title}
        >
          <Play />
        </button>
        {height >= 39 && ms > 0 && (
          <span
            className="wk-progress"
            style={{
              width: Math.min(100, (ms / Math.max(1, to - from)) * 100) + "%",
            }}
          />
        )}
        {part.head && grip("start")}
        {part.tail && grip("end")}
      </div>
    );
  }
  function traces(day: string) {
    if (!actual) return null;
    const a = slotTime(day, START),
      b = slotTime(day, FINISH);
    const pos = (t: number) => {
      if (t === b) return at(FINISH);
      const local = new Date(t);
      const m =
        local.getHours() * 60 + local.getMinutes() + local.getSeconds() / 60;
      return at(m < START ? m + 1440 : m);
    };
    return weekLogs
      .filter((l) => l.start < b && l.end > a)
      .map((l) => {
        const start = Math.max(a, l.start),
          end = Math.min(b, l.end);
        const top = pos(start),
          height = Math.max(4, pos(end) - top);
        return (
          <div
            key={l.task + "-" + l.start}
            className="wk-trace"
            style={{ top: Math.min(top, at(FINISH) - 4), height }}
            title={
              (l.title || name(l.task)) +
              " · " +
              clock(start) +
              "–" +
              clock(end) +
              " · " +
              brief(end - start)
            }
          />
        );
      });
  }
  return (
    <div
      className={"wk" + (preview ? " wk-dragging" : "")}
      {...drag.handlers}
      style={
        { "--hour": hour + "px", "--tick": px(step) + "px" } as CSSProperties
      }
    >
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
        <button
          className="wk-today"
          title="回到当前周并定位现在"
          onClick={() => {
            setAnchor("");
            const v = drag.viewport.current!;
            v.scrollTop = nowY - v.clientHeight / 3;
          }}
        >
          今天
        </button>
        <span className="spacer" />
        <small>
          {planned.length} 项安排{full > 0 && " · " + brief(full)}
        </small>
        <div className="wk-step" role="group" aria-label="时间刻度">
          {([15, 5] as const).map((n) => (
            <button key={n} onClick={() => zoom(n)} aria-pressed={step === n}>
              {n} 分钟
            </button>
          ))}
        </div>
        <button
          aria-pressed={actual}
          onClick={() => setActual(!actual)}
          title="右侧细条表示实际计时"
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
              {selected ? "在右侧拖出起止时间" : "拖入周历，或点选后划定时段"}
            </small>
            <div>
              {tasks.map(({ item, depth, path }) => (
                <button
                  key={item.id}
                  onPointerDown={(e) => drag.begin(e, "new", item.id)}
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
        <section
          className="wk-calendar"
          ref={drag.viewport}
          aria-label="周时间轴"
        >
          <div className="wk-heads">
            <div className="wk-head">
              <small>时间</small>
            </div>
            {days.map((day, i) => (
              <div
                key={day}
                className={"wk-head" + (day === today ? " wk-current" : "")}
                title={day + " 04:00 至 " + shift(day, 1) + " 04:00"}
              >
                周{"一二三四五六日"[i]}
                <b>{Number(day.slice(8))}</b>
              </div>
            ))}
          </div>
          <div className="wk-tracks" ref={drag.tracks}>
            <div className="wk-axis">
              {Array.from({ length: 25 }, (_, i) => (
                <div className="wk-hour" key={i} style={{ top: px(i * 60) }}>
                  {i >= 20 && <em>次日</em>}
                  {time(START + i * 60)}
                </div>
              ))}
              {step === 5 &&
                Array.from({ length: 24 }, (_, i) => (
                  <span key={i} style={{ top: px(i * 60 + 30) }}>
                    {time(START + i * 60 + 30)}
                  </span>
                ))}
            </div>
            {days.map((day) => (
              <div
                className={"wk-column" + (day === today ? " wk-current" : "")}
                data-day={day}
                key={day}
              >
                <button
                  className="wk-add"
                  aria-label={day + " 添加安排"}
                  onPointerDown={(e) =>
                    drag.begin(e, "draw", selected || d.task, day)
                  }
                  onClick={(e) =>
                    edit(
                      newSlot(
                        day,
                        e.detail ? drag.minute(e.clientY) : 540,
                        selected || d.task,
                        step,
                        slots,
                      ),
                    )
                  }
                  onPointerMove={(e) => {
                    const m = Math.min(
                      FINISH - step,
                      Math.max(
                        START,
                        Math.floor(drag.minute(e.clientY) / step) * step,
                      ),
                    );
                    e.currentTarget.style.setProperty("--pos", at(m) + "px");
                    e.currentTarget.dataset.time =
                      (m >= 1440 ? "次日 " : "") + time(m);
                  }}
                />
                {planned.map((s) => card(s, day))}
                {traces(day)}
                {day === today && (
                  <div className="wk-nowline" style={{ top: nowY }} />
                )}
                {preview && card(preview.slot, day, true)}
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="wk-help">
        <small>
          拖动任务改期，拖动上下边缘调整起止时间。点击可精确编辑，按 Esc
          取消拖动。每天 04:00 至次日 04:00。
        </small>
      </div>
      {preview && (
        <div
          role="status"
          className={"wk-tooltip" + (preview.blocked ? " wk-invalid" : "")}
          style={{
            left: Math.max(6, Math.min(innerWidth - 250, preview.x + 16)),
            top:
              preview.y > innerHeight - 100 ? preview.y - 94 : preview.y + 16,
          }}
        >
          <b>{name(preview.slot.task)}</b>
          <div>
            {monthDay(preview.slot.day)}　{range(preview.slot)} ·{" "}
            {brief((preview.slot.end - preview.slot.start) * 60000)}
          </div>
          {preview.blocked && <strong>时间冲突，松开将取消</strong>}
        </div>
      )}
      {drag.message && (
        <div role="status" className="wk-toast">
          {drag.message}
        </div>
      )}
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
  const [end, setEnd] = useState(time(initial.end));
  const [nextDay, setNextDay] = useState(initial.end >= 1440);
  const s = {
    id: initial.id,
    task,
    day,
    start: minutes(start),
    end: minutes(end) + (nextDay ? 1440 : 0),
  };
  const warning =
    !day || !start || !end || !tasks.some((t) => t.item.id === task)
      ? "请补全安排信息"
      : s.start >= s.end
        ? "结束需晚于开始，跨午夜请勾选「次日结束」"
        : s.end - s.start > 1440
          ? "单次安排不能超过 24 小时"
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
              onChange={(e) => {
                setEnd(e.target.value);
                if (e.target.value === "00:00") setNextDay(true);
              }}
            />
          </label>
        </div>
        <label className="wk-next">
          <input
            type="checkbox"
            checked={nextDay}
            onChange={(e) => setNextDay(e.target.checked)}
          />
          次日结束
        </label>
        <small className={warning ? "danger" : ""} aria-live="polite">
          {warning ||
            "共 " +
              brief((s.end - s.start) * 60000) +
              (nextDay ? " · 次日 " + end + " 结束" : "")}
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
