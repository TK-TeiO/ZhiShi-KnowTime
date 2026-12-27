import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { ChatBook } from "./conversations";
import { date, native, shift, type Log } from "./model";
import { ask, inform } from "./PromptHost";
import { snapshotQueue } from "./snapshotQueue";
import { loadTraits, saveTraits } from "./traitStore";
import {
  appendQuestion,
  clearScope,
  confirmFact,
  correctObservation,
  emptyTraits,
  fields,
  ignoreField,
  matches,
  observations,
  options,
  periods,
  profileFields,
  readTraits,
  removeFacts,
  retainSources,
  scopeOf,
  scopes,
  syncFocus,
  type Confirmed,
  type Field,
  type Scope,
  type Traits,
} from "./traits";
import "./traits.css";

// 只有主窗口拥有此队列。主窗口关闭前等两套存储各自写完。
let revision = 0;
let report = (_state: "saved" | "failed") => {};
export const traitWrites = snapshotQueue<Traits>(
  async (data) => {
    revision = await saveTraits(revision, data.allowed.length ? data : null);
  },
  () => report("saved"),
  () => {
    report("failed");
    inform(
      "个人特征未能保存",
      "已停止记录。本次修改或删除可能未生效，请重新打开知时核对。普通学习记录仍可单独保存。",
    );
  },
);

export function usePrivateTraits(book: ChatBook, logs?: Log[]) {
  const [state, setState] = useState<
    "loading" | "unavailable" | "saving" | "saved" | "failed"
  >("loading");
  const [data, setData] = useState(emptyTraits);
  const current = useRef(data);
  const today = date();
  const ready = state === "saved" || state === "saving";
  const enabled =
    ready && !data.paused && data.allowed.some((s) => s !== "focus");
  const enabledAt = useRef(0);
  const logCount = useRef(logs?.length ?? 0);
  // 在途回答只能使用发问时的授权。即使暂停后立即恢复，旧授权也已经失效。
  const permissions = useRef(new Map<string, number>());

  useEffect(() => {
    let active = true;
    report = setState;
    loadTraits()
      .then((saved) => {
        if (!active) return;
        current.current = readTraits(saved.body);
        enabledAt.current = Date.now();
        revision = saved.revision;
        setData(current.current);
        setState("saved");
      })
      .catch(() => {
        if (active) setState("unavailable");
      });
    return () => {
      active = false;
      report = () => {};
    };
  }, []);

  function change(update: (d: Traits) => Traits, invalidate?: string) {
    if (!ready || traitWrites.blocked) return;
    const next = update(current.current);
    if (next === current.current) return;
    if (invalidate) {
      if (invalidate === "all" || invalidate === "focus")
        enabledAt.current = Date.now();
      const versions = permissions.current;
      versions.set(invalidate, (versions.get(invalidate) ?? 0) + 1);
    }
    if (!next.allowed.some((scope) => scope !== "focus")) {
      // 清空时让在途回调失效，丢弃所有会话键。
      permissions.current = new Map();
    }
    current.current = next;
    setData(next);
    setState("saving");
    traitWrites.push(next);
  }

  useLayoutEffect(() => {
    if (ready && data.allowed.length)
      change((d) => retainSources(d, book, shift(today, -29), today));
  }, [book, data, ready, today]);

  useLayoutEffect(() => {
    if (!logs) return;
    const previous = logCount.current;
    logCount.current = logs.length;
    if (ready && current.current.allowed.includes("focus"))
      change((d) =>
        syncFocus(
          d,
          logs,
          previous,
          enabledAt.current,
          Date.now(),
          shift(today, -29),
          today,
        ),
      );
  }, [logs, ready, today]);

  function paused(id: string) {
    return current.current.excluded.includes(id);
  }
  function toggle(id: string) {
    if (!enabled) return;
    change(
      (d) => ({
        ...d,
        excluded: paused(id)
          ? d.excluded.filter((v) => v !== id)
          : [...d.excluded, id],
      }),
      "chat:" + id,
    );
  }
  function capture(id: string) {
    if (!enabled || paused(id) || traitWrites.blocked) return;
    const versions = permissions.current;
    const allowed = current.current.allowed.filter((s) => s !== "focus");
    const start = new Map(
      [...allowed, "all", "chat:" + id].map((key) => [key, versions.get(key)]),
    );
    const valid = (key: string) =>
      versions === permissions.current && start.get(key) === versions.get(key);
    const day = date();
    return (origin: string, question: string) => {
      if (
        !valid("all") ||
        !valid("chat:" + id) ||
        paused(id) ||
        current.current.paused
      )
        return;
      const scopes = allowed.filter(
        (key) => valid(key) && current.current.allowed.includes(key),
      );
      if (scopes.length)
        change((d) => appendQuestion(d, scopes, id, origin, day, question));
    };
  }
  async function authorize(key: Scope, checked: boolean) {
    if (checked) {
      change((d) => ({ ...d, allowed: [...d.allowed, key] }), key);
    } else if (
      await ask({
        title: "撤回此项授权？",
        action: "撤回并清除",
        danger: true,
        message:
          "将清除此类观察、待确认项和已确认内容。重新开启只处理之后的新记录。",
      })
    ) {
      change((d) => clearScope(d, key, true), key);
    }
  }
  async function clear() {
    if (
      await ask({
        title: "清除全部个人特征？",
        action: "全部清除",
        danger: true,
        message:
          "删除所有观察、待确认项、本人确认内容和授权设置，停止记录。已有对话、笔记及另存的文件仍会保留。",
      })
    ) {
      change(emptyTraits, "all");
    }
  }
  // 展开依据时按当前原对话顺序定位，不保存标题和消息正文。
  function questionNumber(thread: string, origin: string) {
    const messages = book.threads.find((t) => t.id === thread)?.messages;
    let n = 0;
    for (const m of messages ?? []) {
      if (m.role !== "user") continue;
      n++;
      if (m.originId === origin) return n;
    }
  }
  return {
    enabled,
    paused,
    toggle,
    capture,
    data,
    change,
    authorize,
    clear,
    state,
    today,
    questionNumber,
  };
}

type Controller = ReturnType<typeof usePrivateTraits>;

const scopeKeys = Object.keys(scopes) as Scope[];
function ScopeControls({ traits }: { traits: Controller }) {
  const { data, change, authorize } = traits;
  async function clearCategory(key: Scope) {
    if (
      await ask({
        title: "清除「" + scopes[key] + "」？",
        action: "清除此类",
        danger: true,
        message:
          "删除此类观察、待确认项和本人确认内容，保留授权。之后的新记录仍会计入。",
      })
    )
      change((d) => clearScope(d, key, false), key);
  }
  return (
    <div className="zs-trait-group">
      {scopeKeys.map((key) => {
        const on = data.allowed.includes(key);
        const hasData =
          (key === "focus" && data.focus.length > 0) ||
          data.events.some((e) =>
            e.items.some((v) => scopeOf[v.field] === key),
          ) ||
          data.confirmed.some((v) => scopeOf[v.field] === key);
        return (
          <div key={key} className="zs-trait-line">
            <label className="autoPet">
              <input
                type="checkbox"
                checked={on}
                onChange={(e) => void authorize(key, e.target.checked)}
              />
              {scopes[key]}
            </label>
            {on && hasData && (
              <button
                className="danger"
                aria-label={"清除" + scopes[key]}
                onClick={() => void clearCategory(key)}
              >
                清除此类
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ValuePicker({
  field,
  label,
  value,
  onChange,
}: {
  field: Field;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {!value && <option value="">请选择</option>}
      {options[field].map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );
}

async function confirm(traits: Controller, next: Confirmed) {
  const previous = traits.data.confirmed.find((f) =>
    scopeOf[next.field] === "profile"
      ? f.field === next.field
      : matches(f, next),
  );
  if (
    previous &&
    (previous.value !== next.value || previous.status !== next.status) &&
    !(await ask({
      title: "替换已确认的" + fields[next.field] + "？",
      subject:
        (previous.status || previous.value) +
        " → " +
        (next.status || next.value),
      message: "保存后以这次确认为准。原始问答不会改动。",
      action: "确认替换",
    }))
  )
    return;
  traits.change((d) => confirmFact(d, next));
}

function ObservationRow({
  item,
  traits,
}: {
  item: ReturnType<typeof observations>[number];
  traits: Controller;
}) {
  const { data, change, today } = traits;
  const { value, field, sources } = item;
  const [correction, setCorrection] = useState(value);
  const [open, setOpen] = useState(false);
  const personal = scopeOf[field] === "profile";
  const stored = data.confirmed.find((f) => matches(f, item));
  const dayCount = new Set(sources.map((s) => s.day)).size;
  const latest = sources.reduce((d, s) => (d > s.day ? d : s.day), "");
  const save = (status?: Confirmed["status"]) =>
    void confirm(traits, {
      field,
      value,
      day: today,
      source: "本人确认",
      status,
    });
  return (
    <div className="zs-trait-line">
      <div>
        <span className="zs-trait-kicker">{fields[field]}</span>
        <b>{value}</b>
        <small>
          {sources.length} 次提问 · {dayCount} 天 · 最近 {latest}
        </small>
      </div>
      <div className="zs-trait-actions">
        {personal && (
          <button className="secondary" onClick={() => save()}>
            确认保存
          </button>
        )}
        {field === "goal" && !stored && (
          <button className="secondary" onClick={() => save()}>
            确认为当前目标
          </button>
        )}
        {field === "game" &&
          (["在玩", "只看攻略"] as const).map(
            (mark) =>
              stored?.status !== mark && (
                <button
                  className="secondary"
                  key={mark}
                  onClick={() => save(mark)}
                >
                  {mark}
                </button>
              ),
          )}
        <button
          aria-label={"忽略" + value}
          onClick={() =>
            change(
              (d) => removeFacts(d, (f) => matches(f, item)),
              scopeOf[field],
            )
          }
        >
          {personal ? "忽略" : "移除此项"}
        </button>
      </div>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>查看依据{!personal && "与纠正"}</summary>
        <div className="zs-trait-sources">
          {open &&
            sources
              .slice()
              .reverse()
              .map((s) => (
                <div className="zs-trait-line" key={s.origin}>
                  <small>
                    {s.day} · 对话 {s.thread.slice(0, 6)} 第{" "}
                    {traits.questionNumber(s.thread, s.origin)} 问 ·{" "}
                    {s.origin.slice(0, 8)}
                  </small>
                  <button
                    onClick={() =>
                      change(
                        (d) =>
                          removeFacts(
                            d,
                            (f, e) => e.origin === s.origin && matches(f, item),
                          ),
                        scopeOf[field],
                      )
                    }
                  >
                    移除这条依据
                  </button>
                </div>
              ))}
        </div>
        {!personal && (
          <div className="zs-trait-line">
            <small>纠正此项全部依据，保留原问题</small>
            <div className="zs-trait-actions">
              <ValuePicker
                field={field}
                label={"纠正" + value}
                value={correction}
                onChange={setCorrection}
              />
              <button
                disabled={value === correction}
                onClick={() =>
                  change((d) => correctObservation(d, item, correction))
                }
              >
                应用纠正
              </button>
            </div>
          </div>
        )}
      </details>
    </div>
  );
}

function ProfileField({ field, traits }: { field: Field; traits: Controller }) {
  const { data, today, change } = traits;
  const existing = data.confirmed.find((v) => v.field === field);
  const [value, setValue] = useState(existing?.value || "");
  const ignored = data.ignored.includes(field);
  async function ignore() {
    if (
      !ignored &&
      !(await ask({
        title: "不再记录" + fields[field] + "？",
        action: "清除并停用",
        danger: true,
        message: "这项资料及其待确认内容会被删除。恢复记录后只接收新的自述。",
      }))
    )
      return;
    setValue("");
    change((d) => ignoreField(d, field), "profile");
  }
  return (
    <div className="zs-trait-line">
      <b>{fields[field]}</b>
      <div className="zs-trait-actions">
        {!ignored && (
          <>
            <ValuePicker
              field={field}
              label={fields[field]}
              value={value}
              onChange={setValue}
            />
            <button
              disabled={!value || existing?.value === value}
              onClick={() =>
                void confirm(traits, {
                  field,
                  value,
                  day: today,
                  source: "本人填写",
                })
              }
            >
              {existing ? "更新" : "保存"}
            </button>
          </>
        )}
        <button onClick={() => void ignore()}>
          {ignored ? "恢复记录" : "不想记录此项"}
        </button>
      </div>
    </div>
  );
}

function FocusPeriods({ traits }: { traits: Controller }) {
  const { data, change } = traits;
  return (
    <>
      <h4>专注时段</h4>
      <small>
        只计入开启或恢复后完整开始并结束的专注片段。跨时段分别统计，空白时段只表示没有记录。
      </small>
      {!data.focus.length ? (
        <small>暂无符合条件的专注记录</small>
      ) : (
        <div className="zs-trait-group">
          {periods.map((band) => {
            const sources = data.focus.filter((record) =>
              record.periods.includes(band),
            );
            if (!sources.length) return null;
            const days = new Set(sources.map((s) => s.day));
            return (
              <div className="zs-trait-line" key={band}>
                <b>{band}</b>
                <small>
                  {days.size} 天 · {sources.length} 个片段 · 最近{" "}
                  {Array.from(days).sort().at(-1)}
                </small>
                <details>
                  <summary>查看计时依据</summary>
                  <div className="zs-trait-sources">
                    {sources
                      .slice()
                      .reverse()
                      .map((s) => (
                        <div className="zs-trait-line" key={s.origin}>
                          <small>
                            {s.day} · 已完成专注 · {s.origin.slice(0, 8)}
                          </small>
                          <button
                            onClick={() =>
                              change((d) => ({
                                ...d,
                                focus: d.focus.filter(
                                  (v) => v.origin !== s.origin,
                                ),
                              }))
                            }
                          >
                            移除整个片段
                          </button>
                        </div>
                      ))}
                  </div>
                </details>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function Records({ traits }: { traits: Controller }) {
  const { data, today, change } = traits;
  const since = shift(today, -29);
  const items = observations(data.events);
  const profile = data.allowed.includes("profile");
  const questions = data.allowed.some((k) => k !== "focus");
  function rows(personal: boolean) {
    const visible = items.filter(
      (f) => (scopeOf[f.field] === "profile") === personal,
    );
    if (!visible.length)
      return <small>{personal ? "暂无待确认项" : "暂无符合条件的提问"}</small>;
    return (
      <div className="zs-trait-group">
        {visible.map((item) => (
          <ObservationRow
            key={item.field + item.value}
            item={item}
            traits={traits}
          />
        ))}
      </div>
    );
  }
  return (
    <>
      <div className="zs-trait-box">
        <h3>
          近 30 天 · {since} 至 {today}
        </h3>
        {questions && (
          <small>每个本人提问只计一次，删除原问题后扣除对应记录。</small>
        )}
        {data.allowed.some((k) => k !== "profile" && k !== "focus") && (
          <>
            <h4>近期关注</h4>
            <small>次数只表示问过相关话题。关注地区与常住城市分别记录。</small>
            {rows(false)}
          </>
        )}
        {data.allowed.includes("focus") && <FocusPeriods traits={traits} />}
        {profile && (
          <>
            <h4>自述待确认</h4>
            <small>
              本机只识别部分明确自述。确认后独立保留，也可在下方手动填写。
            </small>
            {rows(true)}
          </>
        )}
      </div>
      {!!data.confirmed.length && (
        <div className="zs-trait-box">
          <h3>本人已确认</h3>
          <small>删除原问题后仍保留，满 30 天提醒核对。可随时删除。</small>
          <div className="zs-trait-group">
            {data.confirmed.map((v) => (
              <div className="zs-trait-line" key={v.field + v.value}>
                <div>
                  <span className="zs-trait-kicker">
                    {v.field === "goal" ? "当前目标" : fields[v.field]}
                  </span>
                  <b>
                    {v.value}
                    {v.status && " · " + v.status}
                  </b>
                  <small>
                    {v.source} · {v.day}
                    {v.day < since && " · 需要更新"}
                  </small>
                </div>
                <div className="zs-trait-actions">
                  {v.day < since && (
                    <button
                      onClick={() =>
                        change((d) => ({
                          ...d,
                          confirmed: d.confirmed.map((f) =>
                            matches(f, v)
                              ? { ...f, day: today, source: "本人确认" }
                              : f,
                          ),
                        }))
                      }
                    >
                      仍然有效
                    </button>
                  )}
                  <button
                    className="danger"
                    aria-label={"删除已确认的" + v.value}
                    onClick={() =>
                      change(
                        (d) => ({
                          ...d,
                          confirmed: d.confirmed.filter((f) => !matches(f, v)),
                        }),
                        scopeOf[v.field],
                      )
                    }
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {profile && (
        <div className="zs-trait-box">
          <h3>填写或修改本人资料</h3>
          <small>仅保存所选项目。没有合适选项时可留空。</small>
          <div className="zs-trait-group">
            {profileFields.map((field) => (
              <ProfileField
                key={
                  field +
                  (data.confirmed.find((f) => f.field === field)?.value || "")
                }
                traits={traits}
                field={field}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export function TraitsSettings({ traits }: { traits: Controller }) {
  const { data, state, change, clear } = traits;
  const active = !!data.allowed.length;
  const ready = state === "saving" || state === "saved";
  return (
    <section className="zs-traits">
      <header>
        <h2>
          <ShieldCheck />
          隐私与个人特征
        </h2>
        {ready && (
          <span className="zs-trait-state" role="status">
            {state === "saving"
              ? "保存中"
              : !active
                ? "已关闭"
                : data.paused
                  ? "已暂停"
                  : "已开启"}
          </span>
        )}
        {active && ready && (
          <button
            className="secondary"
            onClick={() => change((d) => ({ ...d, paused: !d.paused }), "all")}
          >
            {data.paused ? "恢复记录" : "暂停记录"}
          </button>
        )}
      </header>
      <p>
        按所选类别在本机统计新提问或专注片段，不回扫历史。个人特征只在此处展示，不进入学习库备份、模型请求或桌宠。
      </p>
      {!native && <small>浏览器预览仅保留在当前标签页，关闭后清除。</small>}
      {state === "loading" && <small>正在读取本机设置…</small>}
      {state === "unavailable" && (
        <p className="settingError" role="alert">
          无法读取私有记录，个人特征已停用。请重新打开知时后核对。
        </p>
      )}
      {state === "failed" && (
        <p className="settingError" role="alert">
          私有记录写入失败，已停止记录。修改和删除可能未生效，请重新打开知时核对。
        </p>
      )}
      {ready && (
        <>
          <ScopeControls traits={traits} />
          <small className="zs-trait-help">
            关闭一项将撤回授权并清除该类记录。统计使用本机有限词表，可能漏记或误判。粘贴的文字和助手回答不参与统计。
          </small>
          {active && (
            <>
              {data.allowed.some((s) => s !== "focus") && (
                <small>
                  可在问答顶部排除整个对话，或在发送范围里排除本次问题。暂停不删除已有记录。
                </small>
              )}
              <Records traits={traits} />
              <div className="zs-trait-line zs-trait-box">
                <small>
                  原始提问仍会发送给所选问答服务，并可能随对话备份。
                </small>
                <button className="danger" onClick={() => void clear()}>
                  清除全部个人特征
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
