import {
  useState,
  useMemo,
  useRef,
  useEffect,
  type CSSProperties,
} from "react";
import {
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  GripVertical,
  Play,
  Trash2,
  X,
  Columns2,
  CalendarMinus,
  CalendarDays,
  Clock3,
  CopyPlus,
  Repeat2,
} from "lucide-react";
import {
  brief,
  date,
  pad,
  shift,
  type Data,
  type Item,
  type Log,
} from "./model";
import { ActualLane, CompareBar } from "./ActualLane";
import { conflict, compareWeek, slotTime, type Slot } from "./schedule";
import {
  START,
  FINISH,
  axisDay,
  onAxis,
  visiblePart,
  newSlot,
  STEPS,
  HOUR_HEIGHT,
  type Step,
} from "./weekAxis";
import { useScheduleDrag } from "./useScheduleDrag";
import "./week.css";
import { dragTime, instances, recurring, revise, type Scope } from "./weekly";
import { WeekTemplates, ScopePicker, scopeText } from "./WeekTemplates";
import { ask } from "./PromptHost";
import {reviewLinks} from "./practicePlan";
import {studyingBook} from "./growth";

type Props = {
  d: Data;
  patch: (u: Partial<Data>) => void;
  now: number;
  all: Log[];
  startTask: (task: string) => void;
  jump?:Slot;
  practice:(ids:string[])=>void;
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

const foldKey = "zhishi.week.foldedTasks.v1";
function readFolds() {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(foldKey) || "[]");
    if (Array.isArray(ids)) return new Set<string>(ids.filter(id => typeof id === "string"));
  } catch { /* The calendar still works without browser storage. */ }
  return new Set<string>();
}

function choices(items: Item[]) {
  const children = new Map<string,Item[]>();
  for (const item of items) {
    const group = children.get(item.parent);
    if (group) group.push(item);
    else children.set(item.parent, [item]);
  }
  const result: { item: Item; depth: number; path: string; branch: boolean }[] = [];
  function visit(parent: string, depth: number, prefix: string) {
    for (const item of children.get(parent) ?? []) {
      const path = prefix + item.name;
      result.push({ item, depth, path, branch: children.has(item.id) });
      visit(item.id, depth + 1, path + " / ");
    }
  }
  visit("", 0, "");
  return result;
}

// Only the sidebar folds. Calendar labels and the schedule editor need every task.
function visibleTasks(tasks: ReturnType<typeof choices>, folded: Set<string>) {
  let hiddenBelow = Infinity;
  return tasks.filter(({item, depth, branch}) => {
    if (depth > hiddenBelow) return false;
    hiddenBelow = branch && folded.has(item.id) ? depth : Infinity;
    return true;
  });
}

export function Week({ d, patch, now, all, startTask, jump, practice }: Props) {
  const local = new Date(now);
  const minute = local.getHours() * 60 + local.getMinutes();
  const today = axisDay(date(local), minute);
  const [anchor, setAnchor] = useState(jump?axisDay(jump.day,jump.start):"");
  const focusCard=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!jump)return;
    const id=requestAnimationFrame(()=>focusCard.current?.scrollIntoView({block:"center",inline:"nearest"}));
    return ()=>cancelAnimationFrame(id);
  },[jump]);
  const [compare, setCompare] = useState(false);
  const [detail, inspect] = useState("");
  const [planClosed, closePlan] = useState(false);
  const [compareClosed, closeCompare] = useState(true);
  const closed = compare ? compareClosed : planClosed;
  const setClosed = compare ? closeCompare : closePlan;
  const [selected, select] = useState("");
  const [editing, edit] = useState<Slot | null>(null);
  const currentBook=studyingBook(d);
  const linked=useMemo(()=>editing?.id?reviewLinks(d,currentBook,editing.day).find(r=>r.slot.id===editing.id)?.ids:undefined,
    [editing,currentBook,d.items,d.notes,d.questionBanks,d.bookPractice,d.schedule]);
  const tasks = useMemo(() => choices(d.items), [d.items]);
  const [folded, setFolded] = useState(readFolds);
  const branches = useMemo(() => tasks.filter(t => t.branch).map(t => t.item.id), [tasks]);
  const visible = useMemo(() => visibleTasks(tasks, folded), [tasks, folded]);
  const allClosed = visible.every(t => !t.branch || folded.has(t.item.id));
  function toggleFold(id?: string) {
    const next = new Set(branches.filter(key => folded.has(key)));
    if (id) {
      if (next.has(id)) next.delete(id);
      else next.add(id);
    } else if (allClosed) next.clear();
    else branches.forEach(key => next.add(key));
    if (selected && !visibleTasks(tasks, next).some(t => t.item.id === selected)) select("");
    setFolded(next);
    try { localStorage.setItem(foldKey, JSON.stringify([...next])); }
    catch { /* Keep the current session's selection. */ }
  }
  const name = (id: string) =>
    tasks.find((t) => t.item.id === id)?.item.name ?? "已删除任务";
  const [templates,showTemplates]=useState(false);
  const [notice,tell]=useState("");
  useEffect(()=>{if(!notice)return;const h=setTimeout(()=>tell(""),3200);return ()=>clearTimeout(h)},[notice]);
  const step = STEPS.find((value) => value === d.scheduleStep) ?? 15;
  const hour = HOUR_HEIGHT[step];
  const px = (m: number) => (m * hour) / 60;
  const at = (m: number) => px(m - START);
  const first = monday(anchor || today);
  const slots=useMemo(()=>instances(d.schedule??[],shift(first,-1),shift(first,8)),[d.schedule,first]);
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
  const comparison = useMemo(
    () => (compare ? compareWeek(planned, d.items, all, left, right) : null),
    [compare, planned, d.items, all, left, right],
  );
  const original=editing?.id?slots.find(s=>s.id===editing.id):undefined;
  function save(s:Slot,scope:Scope){
    const result=revise(d.schedule??[],original,s,scope);
    if(result.error)return result.error;
    patch({schedule:result.rows});
    if (editing) {
      const startDay = axisDay(s.day, s.start);
      // 周一顶部可能是周日一项安排的后半段，保存后保留当前可见的片段。
      const column =
        !days.includes(startDay) && visiblePart(s, first) ? first : startDay;
      if (!days.includes(column)) setAnchor(column);
      requestAnimationFrame(() => {
        const v = drag.viewport.current;
        const y = at(Math.max(START, onAxis(s, column).start));
        if (v && (y < v.scrollTop || y + 100 > v.scrollTop + v.clientHeight))
          v.scrollTop = Math.max(0, y - v.clientHeight / 3);
      });
    }
    edit(null);
    select("");
  }
  const drag = useScheduleDrag(step, slots, s=>{
    const rows=d.schedule??[];
    const result=dragTime(rows,slots.find(old=>old.id===s.id),s);
    if(result.error){tell(result.error);return}
    if(result.rows!==rows)patch({schedule:result.rows});
    select("");
  });
  const preview = drag.preview;
  const nowY = at(minute < START ? minute + 1440 : minute);
  function zoom(next: Step) {
    if (next === step) return;
    const v = drag.viewport.current!;
    const offset =
      v.scrollTop === 0
        ? 0
        : (v.clientHeight - v.firstElementChild!.clientHeight) / 2;
    const target = ((v.scrollTop + offset) / hour) * HOUR_HEIGHT[next] - offset;
    patch({ scheduleStep: next });
    requestAnimationFrame(() => {
      v.scrollTop = target;
    });
  }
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
    const from = slotTime(s.day, s.start),
      to = slotTime(s.day, s.end);
    const current = now >= from && now < to;
    const duration = brief(to - from);
    const matched = comparison?.matched.get(s.id) ?? 0;
    const plannedInWeek = Math.max(
      1,
      Math.min(right, to) - Math.max(left, from),
    );
    const desc =
      title +
      " · " +
      range(s) +
      " · 计划 " +
      duration +
      (comparison ? " · 按计划专注 " + brief(matched) : "");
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
        ref={s.id===jump?.id&&part.head?focusCard:undefined}
        style={style}
        className={
          "wk-card" +
          (current ? " wk-now" : "") +
          (height < 70 ? " wk-short" : "") +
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
            {recurring(s)&&height>=24&&<Repeat2 className="wk-cycle"/>}
            {!part.head && "↳ "}
            {title}
            {!part.tail && " ↘"}
          </b>
          {height >= 39 && (
            <span className="wk-range">
              {time(s.start)}–<wbr />
              {time(s.end)}
            </span>
          )}
          {height >= 62 && <small className="wk-duration">{duration}</small>}
          {compare && height >= 39 && (
            <span className="wk-compact-duration">
              {Math.round((to - from) / 60000)}分钟
            </span>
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
        {comparison && height >= 39 && matched > 0 && (
          <span
            className="wk-progress"
            style={{
              width: Math.min(100, (matched / plannedInWeek) * 100) + "%",
            }}
          />
        )}
        {part.head && grip("start")}
        {part.tail && grip("end")}
      </div>
    );
  }
  return (
    <div
      className={
        "wk" +
        (compare ? " wk-comparing" : "") +
        (preview ? " wk-dragging" : "")
      }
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
        <button title="保存或套用周计划模板" onClick={()=>showTemplates(true)}><CopyPlus/>周模板</button>
        <div className="wk-step" role="group" aria-label="时间刻度">
          {STEPS.map((n) => (
            <button key={n} onClick={() => zoom(n)} aria-pressed={step === n}>
              {n === 60 ? "1 小时" : n + " 分钟"}
            </button>
          ))}
        </div>
        <button
          className="wk-toggle"
          aria-pressed={compare}
          onClick={() => {
            inspect("");
            setCompare(!compare);
          }}
          title={
            compare ? "关闭对照，只显示计划" : "按时间并排对照计划和实际记录"
          }
        >
          <Columns2 /> {compare ? "仅看计划" : "对照实际"}
        </button>
      </div>
      {comparison && (
        <CompareBar comparison={comparison} planned={full} detail={detail} />
      )}
      <div className="wk-body">
        {!closed && (
          <section className="wk-tasks">
            <header className="wk-tree-head">
              <h2>计划任务</h2>
              {!!branches.length && <button onClick={() => toggleFold()}>
                {allClosed ? "全部展开" : "全部收起"}
              </button>}
            </header>
            <small>
              {selected ? "在右侧拖出起止时间" : "点箭头收放，拖入周历排课"}
            </small>
            <div>
              {visible.map(({ item, depth, path, branch }) => {
                const expanded = !folded.has(item.id);
                const choose = () => select(selected === item.id ? "" : item.id);
                const Arrow = expanded ? ChevronDown : ChevronRight;
                return <div key={item.id} className={"wk-task-row" + (!depth ? " wk-book" : "")}
                  data-selected={selected === item.id} style={{ paddingLeft: Math.min(depth, 4) * 7 }}>
                  <button
                    onPointerDown={e => drag.begin(e, "new", item.id)}
                    aria-expanded={branch ? expanded : undefined}
                    aria-pressed={branch ? undefined : selected === item.id}
                    title={branch ? path + (expanded ? " · 收起" : " · 展开") : path}
                    onClick={branch ? () => toggleFold(item.id) : choose}
                  >
                    {branch ? <Arrow aria-hidden/> : <GripVertical aria-hidden/>}
                    <span>{item.name}{item.done && " ✓"}</span>
                  </button>
                  {branch && <button className="wk-task-grip" aria-label={"选中排课 " + item.name}
                    aria-pressed={selected === item.id} title="点选或拖动整项排课"
                    onPointerDown={e => drag.begin(e, "new", item.id)} onClick={choose}>
                    <GripVertical aria-hidden/>
                  </button>}
                </div>;
              })}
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
                <span className="wk-weekday">
                  周{"一二三四五六日"[i]}
                  <b>{Number(day.slice(8))}</b>
                </span>
                {compare && (
                  <div className="wk-subhead">
                    <span>计划</span>
                    <span>实际</span>
                  </div>
                )}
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
                <div className="wk-plan">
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
                  {preview && card(preview.slot, day, true)}
                </div>
                {comparison && (
                  <ActualLane
                    day={day}
                    parts={comparison.parts}
                    hour={hour}
                    name={name}
                    inspect={inspect}
                  />
                )}
                {day === today && (
                  <div className="wk-nowline" style={{ top: nowY }} />
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="wk-help">
        <small>
          {compare
            ? "左侧计划可以调整，右侧实际计时只读。按计划专注包含相应时段内本任务及子任务的计时。"
            : "新安排每周沿用。拖动卡片或上下边缘，松手即保存，本周及以后生效。单击可编辑或删除。每天 04:00 至次日 04:00。"}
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
          {preview.dateOnly && !preview.blocked && (
            <small>仅换日期 · 起止时刻不变</small>
          )}
          {preview.blocked && <strong>时间冲突，松开将取消</strong>}
        </div>
      )}
      {templates&&<WeekTemplates d={d} patch={patch} first={first} planned={planned} done={tell} close={()=>showTemplates(false)}/>}
      {(drag.message||notice) && (
        <div role="status" className="wk-toast">
          {drag.message||notice}
        </div>
      )}
      {editing && (
        <Editor
          initial={editing}
          practice={linked&&<button type="button" onClick={()=>practice(linked)}>打开关联练习 · {linked.length} 题</button>}
          original={original}
          tasks={tasks}
          slots={slots}
          save={save}
          close={() => edit(null)}
          remove={scope => {
            patch({ schedule: revise(d.schedule??[],original,null,scope).rows });
            edit(null);
          }}
        />
      )}
    </div>
  );
}

function Editor({
  practice,
  original,
  initial,
  tasks,
  slots,
  save,
  close,
  remove,
}: {
  initial: Slot;
  practice?:React.ReactNode;
  original?: Slot;
  tasks: ReturnType<typeof choices>;
  slots: Slot[];
  save: (s: Slot,scope:Scope) => string|undefined;
  close: () => void;
  remove: (scope:Scope) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [scope,choose]=useState<Scope>(original?.id.includes("@")?"future":"one");
  const [error,warn]=useState("");
  const cycle=!!original&&recurring(original);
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
      <form onChange={()=>warn("")}
        onSubmit={(e) => {
          e.preventDefault();
          if (!warning) warn(save(s,scope)??"");
        }}
      >
        <header>
          <h2>{initial.id ? "编辑安排" : "添加安排"}</h2>
          <button type="button" title="关闭" onClick={close}>
            <X />
          </button>
        </header>
        {practice}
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
        {cycle&&<ScopePicker value={scope} choose={v=>{choose(v);warn("")}}/>}
        <small className={warning||error ? "danger" : ""} aria-live="polite">
          {warning || error ||
            "共 " +
              brief((s.end - s.start) * 60000) +
              (nextDay ? " · 次日 " + end + " 结束" : "")}
        </small>
        <footer>
          {initial.id && (
            <button
              type="button"
              className="danger"
              onClick={async () => {
                const item = tasks.find((t) => t.item.id === initial.task);
                const when = new Date((original??initial).day + "T12:00:00");
                const accepted = await ask({
                  title: cycle?"删除重复安排 · "+scopeText[scope]+"？":"删除这项安排？",
                  icon: CalendarMinus,
                  subject: item?.item.name ?? "已删除任务",
                  detail: (
                    <div className="zs-date">
                      <span>
                        <CalendarDays />
                        {when.getFullYear() +
                          "年" +
                          monthDay((original??initial).day) +
                          " 周" +
                          "日一二三四五六"[when.getDay()]}
                      </span>
                      <span>
                        <Clock3 />
                        {range(original??initial)}
                      </span>
                    </div>
                  ),
                  message: "计划任务和实际计时都会保留。",
                  action: "删除安排",
                  danger: true,
                });
                if (accepted) remove(scope);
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
