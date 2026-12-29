import {
  createContext, useContext, useEffect, useRef, useState,
  type ComponentType, type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, MessageCircleQuestion, SlidersHorizontal } from "lucide-react";
import {
  faultRate, initialView, pageEvent, pageLimits, pageReason, pageSummary, parseReferences,
  simulatePages, validFrames, type PageSpec, type PageView, type Policy, type PageStep,
} from "./pageReplacement";
import "./pageReplacement.css";

type Session = {
  read: (key: string) => PageView | undefined;
  change: (key: string, view: PageView) => void;
  ask?: (info: string, label: string) => void;
};
export const PageSession = createContext<Session | null>(null);

function Lane({ policy, row }: { policy: Policy; row: PageStep }) {
  const fifo = policy === "FIFO";
  const full = row.order.length === row.slots.length;
  return (
    <div className="pr-lane" data-policy={policy}>
      <div className="pr-title">
        <strong>{policy}</strong>
        <span>{fifo ? "先进先出" : "最近最少使用"}</span>
        <span className="pr-count">缺页 <b>{row.faults}</b>　命中 <b>{row.hits}</b></span>
      </div>
      <div className="pr-caption">物理页框</div>
      <div className="pr-slots">
        {row.slots.map((page, i) =>
          <span key={i} aria-label={"页框 " + (i + 1) + "，" + (page ?? "空")}
            data-current={page !== null && page === row.page}>{page ?? "–"}</span>)}
      </div>
      <div className="pr-caption">{fifo ? "先装入 → 后装入" : "最久未用 → 最近使用"}</div>
      <div className="pr-order">
        {row.order.map((page, i) =>
          <span key={page} data-old={full && !i}>{page}</span>)}
        <small>{full ? "当前换出候选 " + row.order[0] : "剩 " + (row.slots.length - row.order.length) + " 个空位"}</small>
      </div>
      <div className="pr-reason">
        <strong data-fault={row.page !== null && !row.hit}>{pageEvent(row)}</strong>
        <div>{pageReason(policy, row)}</div>
      </div>
    </div>
  );
}

function Visits({ view, jump }: { view: PageView; jump: (n: number) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current!, item = el.children[view.step - 1] as HTMLElement | undefined;
    if (!item) el.scrollLeft = 0;
    else if (item.offsetLeft < el.scrollLeft || item.offsetLeft + item.offsetWidth > el.scrollLeft + el.clientWidth)
      el.scrollLeft = item.offsetLeft - el.clientWidth / 2 + item.offsetWidth / 2;
  }, [view]);
  return <div className="pr-visits" ref={list} role="group" aria-label="访问串，点击可跳步">
    {view.references.map((page, i) =>
      <button key={i} type="button" aria-label={"第 " + (i+1) + " 步，访问 " + page}
        aria-current={view.step === i+1 ? "step" : undefined}
        data-past={view.step > i+1} onClick={() => jump(i+1)}>{page}</button>)}
  </div>;
}

export function PageReplacement({ spec, Frame }: {
  spec: PageSpec;
  Frame: ComponentType<{ title: string; summary: string; children: (collapse: () => void) => ReactNode }>;
}) {
  const session = useContext(PageSession);
  const key = JSON.stringify(spec);
  const [view, setView] = useState(() => session?.read(key) ?? initialView(spec));
  const [playing, play] = useState(false);
  const [editing, edit] = useState(!view);
  const [frames, setFrames] = useState(String(view?.frames ?? spec.frames ?? ""));
  const [refs, setRefs] = useState((view?.references ?? spec.references)?.join(" ") ?? "");
  const count = /^\d+$/.test(frames.trim()) ? Number(frames) : 0;
  const sequence = parseReferences(refs);
  const step = view?.step ?? 0;
  const length = view?.references.length ?? 0;
  const canRestore = spec.frames && spec.references && !spec.confirm?.length;
  const changed = view && (view.frames !== spec.frames || String(view.references) !== String(spec.references));

  function commit(next: PageView) {
    setView(next);
    session?.change(key, next);
  }
  function jump(n: number) {
    play(false);
    if (view) commit({ ...view, step: n });
  }
  function apply(n: number, values: number[]) {
    play(false);
    edit(false);
    commit({ frames: n, references: values, step: Math.min(step, values.length) });
  }
  useEffect(() => {
    if (!playing || !view) return;
    if (view.step >= view.references.length) { play(false); return; }
    const id = window.setTimeout(() => commit({ ...view, step: view.step + 1 }), 1400);
    return () => window.clearTimeout(id);
  }, [playing, view]);

  if (spec.unsupported) return <div className="ks-scope">
    这组条件暂不支持本机演算。仅支持 FIFO 或 LRU、初始页框为空、首次装入计缺页，请核对题目的算法与口径。
  </div>;
  const runs = view ? spec.algorithms.map(policy => ({ policy, rows: simulatePages(view, policy) })) : [];
  const summary = view ? pageSummary(spec, view) : "请核对页框数与访问串。";
  const label = view?.frames + " 个页框 · 第 " + step + " 步";
  return <Frame title={spec.title} summary={summary}>{collapse =>
    <div className="pr-lab">
      <div className="pr-bar">
        <span>{view ? view.frames + " 个页框" : "核对题目"} · 初始为空 · 首次装入计缺页</span>
        {view && !editing && <button type="button" onClick={() => {
          play(false); setFrames(String(view.frames)); setRefs(view.references.join(" ")); edit(true);
        }}><SlidersHorizontal />改条件</button>}
        {canRestore && changed && <button type="button" onClick={() => apply(spec.frames!, spec.references!)}>恢复原题</button>}
        {!canRestore && view && !editing && <button type="button" onClick={() => {
          play(false); setFrames(String(spec.frames ?? "")); setRefs(spec.references?.join(" ") ?? ""); edit(true);
        }}>重新核对原题</button>}
      </div>
      {editing && <div className="pr-editor">
        {!view && <div role="status">{spec.confirm?.length
          ? "提取结果有疑问，请核对" + spec.confirm.map(k => k === "frames" ? "页框数" : "访问串").join("和") + "。"
          : "条件缺失或超出范围，请补齐后演算。"}</div>}
        <div>
          <label>页框数<input aria-label="页框数" inputMode="numeric" value={frames}
            aria-invalid={!validFrames(count)} onChange={e => setFrames(e.target.value)} maxLength={3} /></label>
          <label>访问串<input aria-label="访问串" value={refs} placeholder="用空格或逗号分隔，保留重复页"
            aria-invalid={!sequence} onChange={e => setRefs(e.target.value)} /></label>
          <button className="pr-primary" type="button" disabled={!validFrames(count) || !sequence}
            onClick={() => sequence && validFrames(count) && apply(count, sequence)}>本机重算</button>
          {view && <button type="button" onClick={() => edit(false)}>取消</button>}
        </div>
        {!validFrames(count) && <small>页框数须为 1 至 {pageLimits.frames} 的整数。</small>}
        {!sequence && <small>输入 1 至 {pageLimits.length} 个页号，每个为 0 至 {pageLimits.page} 的整数。</small>}
      </div>}
      {view && <>
        <Visits view={view} jump={jump} />
        <div className="pr-controls">
          <strong aria-live="polite">{step ? "访问 " + view.references[step-1] : "初始状态"}
            <small>第 {step} / {length} 步</small></strong>
          <button type="button" disabled={!step} onClick={() => jump(step-1)}><ChevronLeft />上一步</button>
          <button type="button" className="pr-primary" disabled={step === length} onClick={() => jump(step+1)}>下一步<ChevronRight /></button>
          <button type="button" onClick={() => {
            if (step === length) jump(0);
            play(!playing);
          }}>{playing ? <Pause /> : <Play />}{playing ? "暂停" : "播放"}</button>
          <button type="button" onClick={() => jump(0)}><RotateCcw />重置</button>
        </div>
        <div className="pr-lanes">
          {runs.map(({policy, rows}) => <Lane key={policy} policy={policy} row={rows[step]} />)}
        </div>
        <div className="pr-footer">
          <span>本机演算{changed ? " · 已改条件" : ""} · 点页号跳到对应步骤</span>
          {session?.ask && <button type="button" onClick={() => {
            play(false);
            collapse();
            session.ask?.(pageSummary(spec, view, false), label);
          }}><MessageCircleQuestion />追问这一步</button>}
        </div>
        <details className="pr-record">
          <summary>全程结果与逐步表{step === length ? " · " + runs.map(({policy,rows}) =>
            policy + " 缺页 " + rows[length].faults + " 次").join("，") : ""}</summary>
          {runs.map(({policy,rows}) => {
            const end = rows[length];
            return <div key={policy}>
              <strong>{policy}　缺页 {end.faults} 次 · 命中 {end.hits} 次 · 缺页率 {faultRate(end)}</strong>
              <div><table>
                <thead><tr>{["步骤","访问","物理页框","置换顺序","结果","累计缺页","累计命中"].map(h => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>{rows.slice(1).map((row, i) => <tr key={i} data-current={step === i+1}>
                  <td>{i+1}</td><td>{row.page}</td><td>{row.slots.map(n => n ?? "–").join(" ")}</td>
                  <td>{row.order.join(" ")}</td><td>{pageEvent(row)}</td><td>{row.faults}</td><td>{row.hits}</td>
                </tr>)}</tbody>
              </table></div>
            </div>;
          })}
        </details>
      </>}
    </div>
  }</Frame>;
}
