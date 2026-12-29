import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BrainCircuit, LockKeyhole, ShieldCheck, Trash2 } from "lucide-react";
import type { ChatBook } from "./conversations";
import { date, native, shift, type Log } from "./model";
import { ask, inform } from "./PromptHost";
import { snapshotQueue } from "./snapshotQueue";
import { loadTraits, saveTraits } from "./traitStore";
import {
  appendQuestion,
  emptyTraits,
  initialTraits,
  retainSources,
  syncFocus,
  type Traits,
} from "./traits";
import {
  defaults,
  extractSignals,
  memoryEligible,
  memoryGuide,
  unified,
} from "./memory";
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
        current.current = initialTraits(saved.body, saved.revision);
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
    return (
      origin: string,
      question: string,
      memory: unknown,
      tags: string[],
    ) => {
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
      if (scopes.length && memoryEligible(question))
        change((d) =>
          appendQuestion(
            d,
            scopes,
            id,
            origin,
            day,
            question,
            extractSignals(question, memory, tags),
          ),
        );
    };
  }
  function guide(question: string) {
    const d = current.current;
    if (
      !enabled ||
      d.paused ||
      traitWrites.blocked ||
      !unified(d.allowed) ||
      !memoryEligible(question)
    )
      return;
    return memoryGuide(d.events, question);
  }
  function switchMemory() {
    change(
      (d) =>
        d.allowed.length
          ? { ...d, paused: !d.paused }
          : { ...emptyTraits(), allowed: [...defaults] },
      "all",
    );
  }
  async function clear() {
    if (
      await ask({
        title: "清除问答和学习记忆？",
        action: "清除并关闭",
        danger: true,
        message:
          "将清除问答和学习记忆、旧版个人资料和相关设置，并关闭学习记忆。桌宠记忆在「桌宠与陪伴」中单独管理。原有对话、笔记和计时记录都会保留。",
      })
    )
      change(emptyTraits, "all");
  }
  return {
    enabled,
    paused,
    toggle,
    capture,
    guide,
    state,
    clear,
    switchMemory,
    available: ready,
    syncData: data,
    readSync: () => current.current,
    applySync: (next: Traits) => change(() => next, "all"),
    active: ready && !data.paused && !!data.allowed.length,
    configured: !!data.allowed.length,
    limited: !!data.allowed.length && !unified(data.allowed),
    focus: data.allowed.includes("focus"),
    full: () =>
      change(
        (d) => ({
          ...d,
          paused: false,
          allowed: [...new Set([...d.allowed, ...defaults])],
        }),
        "all",
      ),
  };
}

export function TraitsSettings({
  traits: t,
}: {
  traits: ReturnType<typeof usePrivateTraits>;
}) {
  const error = t.state === "unavailable" || t.state === "failed";
  return (
    <section className="zs-traits privacy-card" aria-label="AI 记忆管理">
      <header>
        <span className="privacy-emblem">
          <BrainCircuit />
        </span>
        <div>
          <h2>AI 记忆</h2>
          <small role="status">
            {t.state === "loading"
              ? "正在读取…"
              : error
                ? "不可用"
                : t.state === "saving"
                  ? "保存中…"
                  : t.active
                    ? "已开启"
                    : t.configured
                      ? "已暂停"
                      : "已关闭"}
          </small>
        </div>
        <button
          type="button"
          role="switch"
          aria-label="AI 记忆"
          aria-checked={t.active}
          disabled={!t.available}
          onClick={t.switchMemory}
        >
          <i />
        </button>
      </header>
      {error ? (
        <p role="alert" className="settingError">
          本机记忆读写失败，已停止使用。请重启知时核对，普通问答仍可使用。
        </p>
      ) : (
        <>
          <p>
            知时从新的提问中自动整理近期关注的主题、目标和讲解偏好。下次提问时，会根据需要给所选模型增加简短的回答建议。
          </p>
          <div className="privacy-details">
            <div>
              <LockKeyhole />
              <div>
                <b>{native ? "本机加密保存" : "仅在当前预览会话中保存"}</b>
                <small>
                  近期记录最多保留 30
                  天。不会把整份资料或其他对话原文加入请求，也不随学习备份导出。开启多设备同步后会加密同步学习记忆。
                </small>
              </div>
            </div>
            <div>
              <ShieldCheck />
              <div>
                <b>可以随时暂停</b>
                <small>
                  暂停后停止记录和使用。问答顶部可单独关闭当前对话的记忆，发送范围里也能跳过本次。截图和粘贴内容不用于更新记忆。
                </small>
              </div>
            </div>
          </div>
          {t.limited && (
            <div className="privacy-legacy">
              <small>
                沿用旧版所选范围。启用统一记忆后，AI
                可从新提问中提取主题、目标与讲解偏好。
              </small>
              <button className="secondary" onClick={t.full}>
                启用统一记忆
              </button>
            </div>
          )}
          {t.focus && (
            <small>按旧版设置，记忆开启时仍会在本机记录专注时段。</small>
          )}
        </>
      )}
      <footer>
        <div>
          <b>清除全部记忆</b>
          <small>也会移除旧版个人资料。已有对话和笔记不受影响。</small>
        </div>
        <button
          className="danger"
          onClick={() => void t.clear()}
          disabled={!t.available || !t.configured}
        >
          <Trash2 />
          清除记忆
        </button>
      </footer>
    </section>
  );
}
