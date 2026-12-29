import { useLayoutEffect, useRef, useState } from "react";
import {
  Bell,
  ChartColumn,
  Check,
  CalendarCheck,
  Target,
  Trash2,
  X,
  NotebookPen,
} from "lucide-react";
import { brief, uid, type Entry, type Data, type Log } from "./model";
import { progress, type StudyPrefs } from "./learning";
import {
  calendarLogs,
  periodRange,
  rangeIssue,
  summarize,
  type Range,
} from "./review";
import { planReport } from "./planReport";
import { Dictation } from "./Dictation";
import { ask } from "./PromptHost";
import "./study.css";

const kinds = ["每日总结", "每周总结", "随手记", "知识笔记"];
export function studySummary(
  d: Data,
  logs: Log[],
  range: Range,
  now: number,
  forChat: boolean,
) {
  const stats = summarize(calendarLogs(logs), d.notes, range);
  const report = planReport(d.schedule ?? [], d.items, logs, range, now);
  const period =
    range.from === range.to ? range.from : range.from + " 至 " + range.to;
  const lines = [
    period +
      " · 专注 " +
      brief(stats.total) +
      "，共 " +
      stats.parts +
      " 个时段。",
    ...(stats.count > 1
      ? [
          "专注 " +
            stats.active +
            " / " +
            stats.count +
            " 天，日均 " +
            brief(stats.mean) +
            "（含未计时日期）。",
        ]
      : []),
  ];
  if (report.slotCount) {
    lines.push(
      "计划 " +
        brief(report.plannedMs) +
        "，已过 " +
        brief(report.elapsedMs) +
        "。",
    );
    if (report.elapsedMs)
      lines.push(
        "其中按计划 " +
          brief(report.matchedMs) +
          "，做了其他任务 " +
          brief(report.otherMs) +
          "，没有计时 " +
          brief(report.gapMs) +
          "。",
      );
    if (report.missedCount)
      lines.push("已结束且无匹配计时的安排有 " + report.missedCount + " 项。");
    if (report.extraMs)
      lines.push("另有计划外专注 " + brief(report.extraMs) + "。");
  } else lines.push("这段时间未排周历。");
  if (forChat) {
    return [
      "请根据下面的实际记录为我复盘。区分按计划完成、临时调整和未记录，别把缺少计时当作没有学习。找出一处值得延续的做法、一处需要核实的偏差，并给出下一步可以马上做的事。没有数据支持的地方请先问我。",
      "",
      ...lines,
    ].join("\n");
  }
  if (stats.tasks.length)
    lines.push(
      "",
      "用时较多的任务",
      ...stats.tasks
        .slice(0, 5)
        .map(
          ({ log, ms }) =>
            "- " + log.title.replace(/\s+/g, " ") + " · " + brief(ms),
        ),
    );
  return [...lines, "", "完成与收获", "", "遇到的困难", "", "下一步", ""].join(
    "\n",
  );
}

export function StudySettings({
  prefs = {},
  update,
}: {
  prefs?: StudyPrefs;
  update: (change: StudyPrefs) => void;
}) {
  const [minutes, setMinutes] = useState(String(prefs.minutes || ""));
  const [time, setTime] = useState(prefs.at ?? "");

  const goal = Number(minutes);
  const bad =
    minutes !== "" && (!Number.isInteger(goal) || goal < 1 || goal > 1440);
  const changed = goal !== (prefs.minutes || 0) || time !== (prefs.at ?? "");
  return (
    <section className="study-settings">
      <header>
        <h2>
          <Target />
          每日目标与提醒
        </h2>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (bad || !changed) return;
          update({
            minutes: goal || undefined,
            at: time || undefined,
            ...(time !== prefs.at
              ? { skipped: undefined, later: undefined }
              : {}),
          });
        }}
      >
        <div className="study-controls">
          <label>
            每日专注目标
            <span>
              <input
                type="number"
                aria-label="每日专注目标"
                inputMode="numeric"
                min={1}
                max={1440}
                value={minutes}
                placeholder="不限"
                onChange={(e) => setMinutes(e.currentTarget.value)}
              />
              分钟
            </span>
          </label>
          <label className="study-switch">
            <input
              type="checkbox"
              checked={!!time}
              onChange={(e) =>
                setTime(e.currentTarget.checked ? prefs.at || "21:30" : "")
              }
            />
            提醒写每日总结
          </label>
          {time && (
            <input
              aria-label="每日总结提醒时间"
              required
              type="time"
              value={time}
              onChange={(e) => setTime(e.currentTarget.value)}
            />
          )}
          <span className="spacer" />
          <button
            type="submit"
            className={changed ? "primary" : "study-saved"}
            disabled={!changed || bad}
          >
            {changed ? (
              "保存设置"
            ) : (
              <>
                <Check />
                已保存
              </>
            )}
          </button>
        </div>
        {bad ? (
          <p className="danger">请填写 1 至 1440 的整数，留空即可关闭目标。</p>
        ) : (
          <p>
            目标留空即关闭。
            {time
              ? "到点后仅在知时窗口内提醒，计时或休息时顺延，已写当天总结则跳过。"
              : "开启提醒后，仅在知时运行时提示你写总结。"}
            不会自动调用 AI。
          </p>
        )}
      </form>
    </section>
  );
}
export function TodayGoal({ ms, minutes }: { ms: number; minutes: number }) {
  const { percent, remaining } = progress(ms, minutes);
  return (
    <div className="study-goal">
      <div>
        <span>
          <Target />
          目标 {brief(minutes * 60000)}
        </span>
        <span>
          {remaining
            ? "还差 " + (remaining < 1000 ? "不足1秒" : brief(remaining))
            : "今天的目标已达成"}
        </span>
      </div>
      <div
        className="goal-track"
        role="progressbar"
        aria-label="今日专注目标"
        aria-valuenow={percent}
        aria-valuemax={100}
        aria-valuemin={0}
      >
        <div style={{ width: percent + "%" }} />
      </div>
    </div>
  );
}

export function CheckIn({
  total,
  write,
  pause,
  skip,
}: {
  total: number;
  write: () => void;
  pause: () => void;
  skip: () => void;
}) {
  return (
    <div role="status" className="notice check-in">
      <Bell />
      <span>
        {total
          ? "今天已专注 " + brief(total) + "，记录一下收获吧。"
          : "今天有什么想记下来的？"}
      </span>
      <button onClick={write}>
        <NotebookPen />
        写每日总结
      </button>
      <button onClick={pause}>15 分钟后</button>
      <button onClick={skip}>今天跳过</button>
    </div>
  );
}

export function JournalDialog({
  note,
  today,
  day,
  save,
  remove,
  close,
  summary,
}: {
  note?: Entry;
  today: string;
  day: string;
  save: (note: Entry) => void;
  remove: (note: Entry) => void;
  close: () => void;
  summary: (range: Range) => string;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    area = useRef<HTMLTextAreaElement>(null);
  const [kind, select] = useState(note?.kind ?? kinds[0]);
  const [when, view] = useState(note?.day ?? day);
  const [question, questionEdit] = useState(note?.question ?? "");
  const [error, warn] = useState("");
  const [inserted, mark] = useState("");
  const isCard = kind === "知识笔记";
  const invalidDate = rangeIssue({ from: when, to: when }, today);
  const range = periodRange(
    kind === "每周总结" ? "week" : "today",
    invalidDate ? today : when,
  );
  const stamp = range.from + "-" + range.to;
  useLayoutEffect(() => {
    const dlg = ref.current!;
    dlg.showModal();
    area.current?.focus();
    return () => dlg.close();
  }, []);
  async function cancel() {
    const dirty =
      area.current?.value !== (note?.text ?? "") ||
      question !== (note?.question ?? "") ||
      kind !== (note?.kind ?? kinds[0]) ||
      when !== (note?.day ?? day);
    if (
      !dirty ||
      (await ask({
        title: "放弃本次修改？",
        message: "尚未保存的文字会丢失。",
        action: "放弃修改",
        danger: true,
      }))
    )
      close();
  }
  return (
    <dialog
      className="journal-dialog"
      aria-label="总结与笔记"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        void cancel();
      }}
      onClick={(e) => {
        if (e.currentTarget === e.target) void cancel();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (invalidDate) {
            warn(invalidDate);
            return;
          }
          const text = area.current!.value.trim();
          if (!text) {
            warn("请先写下内容。");
            area.current?.focus();
            return;
          }
          save({
            id: note?.id || uid(),
            day: when,
            kind,
            text,
            ...(question.trim() ? { question: question.trim() } : {}),
            ...(note?.source ? { source: note.source } : {}),
          });
        }}
      >
        <header>
          <h2>
            <NotebookPen />
            {isCard ? "知识笔记" : "总结与笔记"}
          </h2>
          <button type="button" aria-label="关闭" onClick={cancel}>
            <X />
          </button>
        </header>
        <div className="row">
          <select
            name="kind"
            aria-label="记录类型"
            value={kind}
            onChange={(e) => select(e.target.value)}
          >
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <input
            aria-label="记录日期"
            required
            type="date"
            name="day"
            max={today}
            min="0001-01-01"
            value={when}
            onChange={(e) => view(e.currentTarget.value)}
          />
        </div>
        {(isCard || note?.question || question) && (
          <label>
            自测问题
            <small>
              {isCard
                ? "选填，复习时先显示这个问题"
                : "问题会保留，改回知识笔记后可自测"}
            </small>
            <textarea
              rows={2}
              name="question"
              aria-label="自测问题"
              value={question}
              placeholder="用自己的话写一个可以检验理解的问题"
              onChange={(e) => questionEdit(e.target.value)}
            />
          </label>
        )}
        {kind.endsWith("总结") && (
          <div className="journal-tools">
            <small>
              {kind === "每周总结" ? "本周一至所选日期" : "所选日期"} ·
              仅在本机整理
            </small>
            <button
              type="button"
              disabled={!!invalidDate || inserted === stamp}
              onClick={() => {
                const el = area.current!;
                const addition = summary(range);
                el.setRangeText(
                  (el.value.trim() ? "\n\n" : "") + addition,
                  el.value.length,
                  el.value.length,
                  "end",
                );
                el.focus();
                el.scrollTop = el.scrollHeight;
                mark(stamp);
                warn("");
              }}
            >
              <ChartColumn />
              {inserted === stamp ? "已带入统计" : "带入统计"}
            </button>
          </div>
        )}
        <label className="journal-body">
          {isCard ? "答案与理解" : "内容"}
          <textarea
            ref={area}
            name="note"
            aria-label="记录正文"
            required
            defaultValue={note?.text}
            placeholder={
              isCard
                ? "记录答案、易错点和自己的理解"
                : "完成了什么？遇到了什么困难？下一步准备怎么做？"
            }
            onInput={(e) => {
              warn("");
              if (!e.currentTarget.value) mark("");
            }}
          />
        </label>
        {error && (
          <div role="alert" className="danger">
            {error}
          </div>
        )}
        <div className="journal-bottom">
          <Dictation target={area} />
          {note?.source && (
            <small>
              <CalendarCheck />
              已关联原回答
            </small>
          )}
        </div>
        <footer>
          {note?.id && (
            <button
              type="button"
              className="danger"
              onClick={() => remove(note)}
            >
              <Trash2 />
              删除
            </button>
          )}
          <div className="spacer" />
          <button type="button" onClick={cancel}>
            取消
          </button>
          <button className="primary">保存记录</button>
        </footer>
      </form>
    </dialog>
  );
}
