import { clock, pad, brief } from "./model";
import { slotTime, type compareWeek } from "./schedule";
import { START, FINISH } from "./weekAxis";
import { arrange } from "./intervalLayout";

type Comparison = ReturnType<typeof compareWeek>;
const kinds = { match: "按计划", other: "任务不同", extra: "计划外" };
type Props = {
  day: string;
  parts: Comparison["parts"];
  hour: number;
  name: (id: string) => string;
  inspect: (label: string) => void;
};

export function CompareBar({
  comparison,
  detail,
  planned,
}: {
  comparison: Comparison;
  detail: string;
  planned: number;
}) {
  return (
    <div className="wk-summary">
      <div className="wk-keys">
        {Object.entries(kinds).map(([kind, label]) => (
          <span key={kind} className={"wk-" + kind}>
            <i />
            {label}
          </span>
        ))}
      </div>
      <span className="wk-inspect">
        {detail ||
          (!comparison.parts.length
            ? "本周还没有实际计时"
            : planned
              ? "指向实际记录，查看对应安排"
              : "本周暂无安排")}
      </span>
      {planned > 0 && (
        <span
          className="wk-ratio"
          title="安排时段内，本任务或子任务的有效计时占计划时长的比例"
        >
          按计划专注 <b>{brief(comparison.total)}</b> / {brief(planned)}{" "}
          <strong>
            {comparison.total >= planned
              ? 100
              : Math.min(99, Math.round((comparison.total * 100) / planned))}
            %
          </strong>
        </span>
      )}
    </div>
  );
}

// 周历按 04:00 划分，把跨界记录投影到各自的日期列。独立排布短记录，避免相互盖住。
export function ActualLane({ day, parts, hour, name, inspect }: Props) {
  const left = slotTime(day, START),
    right = slotTime(day, FINISH);
  function position(t: number) {
    if (t === right) return 24;
    const d = new Date(t);
    const h =
      d.getHours() +
      (d.getMinutes() + (d.getSeconds() + d.getMilliseconds() / 1000) / 60) /
        60;
    return (h < START / 60 ? h + 24 : h) - START / 60;
  }
  const blocks = parts
    .filter((p) => p.start < right && p.end > left)
    .map((p) => {
      const a = Math.max(left, p.start),
        b = Math.min(right, p.end);
      const start = position(a),
        end = position(b);
      return {
        p,
        a,
        b,
        start,
        end: end > start ? end : Math.min(24, start + (b - a) / 3600000),
      };
    });
  return (
    <div className="wk-actual" role="group" aria-label={day + " 实际计时"}>
      {arrange(blocks, 0, 24, hour).map(
        ({ b: block, top, hit, offset, size, lane, count }, index) => {
          const { a, b, p } = block;
          const stamp = (t: number) =>
            clock(t) +
            (b - a < 60000 ? ":" + pad(new Date(t).getSeconds()) : "");
          const title = p.log.title?.trim() || name(p.log.task);
          const when = stamp(a) + "–" + stamp(b);
          const duration = b - a < 1000 ? "不足 1 秒" : brief(b - a);
          const info =
            (new Date(a).getHours() < START / 60 ? "次日 " : "") +
            when +
            " · " +
            title +
            " · " +
            duration +
            " · " +
            kinds[p.kind] +
            (p.slot ? "（计划：" + name(p.slot.task) + "）" : "");
          return (
            <div
              className={
                "wk-record wk-" + p.kind + (size < 70 ? " wk-short" : "")
              }
              key={index}
              role="img"
              tabIndex={0}
              aria-label={info}
              title={info}
              style={{
                top,
                height: hit,
                left: (100 * lane) / count + "%",
                width: 100 / count + "%",
              }}
              onMouseEnter={() => inspect(info)}
              onMouseLeave={() => inspect("")}
              onFocus={() => inspect(info)}
              onBlur={() => inspect("")}
            >
              <div
                className={
                  "wk-paint" +
                  (size < 16 ? " wk-mark" : size < 38 ? " wk-brief" : "")
                }
                style={{
                  top: Math.min(offset, hit - 3),
                  height: Math.max(size, 3),
                }}
              >
                {size >= 16 && <b>{title}</b>}
                {size >= 38 && (
                  <span className="wk-range">
                    {stamp(a)}–<wbr />
                    {stamp(b)}
                  </span>
                )}
                {size >= 38 && (
                  <span className="wk-compact-duration">
                    {Math.floor((b - a) / 60000)}分钟
                  </span>
                )}
                {size >= 58 && <span className="wk-duration">{duration}</span>}
                {size >= 76 && <small>{kinds[p.kind]}</small>}
              </div>
            </div>
          );
        },
      )}
    </div>
  );
}
