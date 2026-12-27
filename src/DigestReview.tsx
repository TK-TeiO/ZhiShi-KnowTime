import { useEffect, useMemo, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { ArrowLeft, Check, FilePenLine, LockKeyhole, Sparkles, Square, X } from "lucide-react";
import { digestIssue, digestPlan, readDigest, type Digest } from "./digest";
import type { Piece } from "./excerpts";
import { call, native } from "./model";
import { replyBuffer, type ProgressEvent } from "./replyStream";
import { serviceName, serviceArgs, type ServiceConfig } from "./serviceConfig";
import { StudyContent } from "./StudyContent";
import "./digest.css";

type Props = {
  items: Piece[];
  title: string;
  target: string;
  service: ServiceConfig;
  token: string;
  saving: boolean;
  warning: string;
  commit: (result: Digest) => Promise<boolean>;
  close: () => void;
};

function destination(service: ServiceConfig) {
  const name = serviceName(service.provider, service);
  if (service.provider === "api") {
    try {
      const url = new URL(service.endpoint);
      if (url.username || url.password || !service.model.trim()) return "";
      if (url.protocol !== "https:" && !(url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) return "";
      return name + " · " + url.origin;
    } catch { return ""; }
  }
  return ["codex", "deepseek"].includes(service.provider) ? name : "";
}

export function DigestReview({ items, title, target, service, token, saving, warning, commit, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const article = useRef<HTMLDivElement>(null);
  const [comments, share] = useState(false);
  const [draft, edit] = useState<Digest>();
  const [editing, mode] = useState(false);
  const [question, confirmDiscard] = useState(false);
  const [failure, fail] = useState("");
  const [progress, update] = useState<string>();
  const stop = useRef<(() => void) | null>(null);
  const sending = progress !== undefined;
  const plan = useMemo(() => digestPlan(items, comments), [items, comments]);
  const label = destination(service);
  const issue = useMemo(() => draft ? digestIssue(draft.text, draft.refs)
    : plan.issue || (!label ? "请在内置问答中配置可用的接收服务。" : ""), [draft, plan, label]);
  const hasComments = items.some(p => p.checked && !p.privateRound && p.excerpt.comment?.trim());

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => { el.close(); stop.current?.(); };
  }, []);

  function back() {
    if (saving) return;
    if (sending) return stop.current?.();
    if (draft) confirmDiscard(true);
    else close();
  }

  async function generate() {
    if (stop.current || draft || saving || !plan.prompt || !label) return;
    fail("");
    update("");
    const channel = native ? new Channel<ProgressEvent>() : undefined;
    const abort = new AbortController();
    const stream = replyBuffer();
    const cancel = () => {
      abort.abort();
      stream.close();
      stop.current = null;
      update(undefined);
      fail("已停止本次整理。可以重新发送或返回保存原文。");
      if (channel) void call("stop_codex", { requestId: channel.id }).catch(() => {});
    };
    stop.current = cancel;
    stream.subscribe(() => { if (!abort.signal.aborted) update(stream.read().text); });
    const receive = (event: ProgressEvent) => {
      if (!abort.signal.aborted && typeof event !== "string") stream.receive(event);
    };
    if (channel) channel.onmessage = receive;
    try {
      const raw = await call<string>("ask", {
        ...serviceArgs("chat", service, token), prompt: plan.prompt, image: "",
        ...(channel ? { progress: channel } : { signal: abort.signal, receive }),
      });
      if (abort.signal.aborted) return;
      const result = readDigest(raw);
      const refs = plan.rows.map(r => r.id);
      edit({ ...result, title: title.trim() || result.title, refs });
      mode(!!digestIssue(result.text, refs));
      if (article.current) article.current.scrollTop = 0;
    } catch {
      if (!abort.signal.aborted) fail("没能生成完整整理稿。请检查内置问答服务，或返回直接保存原文。");
    } finally {
      stream.close();
      if (channel) channel.onmessage = () => {};
      if (stop.current === cancel) {
        stop.current = null;
        update(undefined);
      }
    }
  }

  const cited = (id: number) => {
    const source = plan.rows.find(row => row.id === id);
    return source ? <button className="dx-ref" title={"定位摘录 " + id}
      onClick={() => dialog.current?.querySelector<HTMLElement>("#dx-" + id)?.focus()}>
      摘录 {id}</button> : <span>【摘录{id}】</span>;
  };
  return <dialog className="dx-dialog" aria-label="AI 整理摘录" ref={dialog}
    onCancel={e => { e.preventDefault(); back(); }}
    onPaste={e => e.stopPropagation()} onDrop={e => {e.preventDefault();e.stopPropagation();}}>
    <div className="dx-wrap">
      <div className="dx-head">
        <Sparkles/><strong>AI 整理摘录</strong>
        <span>{sending ? "正在生成" : draft ? "核对整理稿" : "确认发送范围"}</span>
        <button aria-label="返回摘录篮" disabled={saving} onClick={back}><X/></button>
      </div>
      <div className="dx-main">
        <div className="dx-sources">
          <div className="dx-count">{(sending || draft) ? "本次发送" : "准备发送"} · {plan.rows.length} / {plan.total} 条</div>
          {hasComments && !draft && !sending && <label className="dx-opt">
            <input type="checkbox" checked={comments} onChange={e => share(e.target.checked)}/>一并发送批注
          </label>}
          {plan.total > plan.rows.length && <p>纯图片、空白和查笔记的问答不发送，保存时仍附在原文中。</p>}
          {plan.rows.map(row =>
            <section key={row.id} tabIndex={-1} id={"dx-" + row.id}>
              <b>摘录 {row.id} · {row.role}</b>
              {row.image && <small> · {row.image}</small>}
              {row.question && <p>{row.question}</p>}
              {row.text && <pre>{row.text}</pre>}
              {row.comment && <blockquote>批注 · {row.comment}</blockquote>}
            </section>)}
        </div>
        <div className="dx-paper" ref={article}>
          {draft ? <>
            <div className="dx-edit">
              <strong>整理稿</strong>
              <button onClick={() => mode(!editing)} disabled={saving}>
                <FilePenLine/>{editing ? "预览排版" : "编辑整理稿"}
              </button>
            </div>
            {target ? <p>追加到「{target}」的正文末尾，原内容保留。</p> :
              <input aria-label="笔记标题" placeholder="留空使用首条摘录" maxLength={120}
                value={draft.title} disabled={saving} onChange={e => edit({...draft, title:e.target.value})}/>}
            {editing ? <>
              <p>用【摘录编号】标注来源，点击下面的编号插入。请核对引用和结论。</p>
              <div className="dx-insert">{draft.refs.map(id =>
                <button key={id} disabled={saving} onClick={() => {
                  const el = article.current?.querySelector("textarea");
                  if (!el) return;
                  el.setRangeText("【摘录" + id + "】", el.selectionStart, el.selectionEnd, "end");
                  edit({...draft, text:el.value});
                  el.focus();
                }}>摘录 {id}</button>)}</div>
              <textarea aria-label="编辑整理稿正文" disabled={saving} rows={14} value={draft.text}
                onChange={e => edit({...draft,text:e.target.value})}/>
            </> : <div className="nb-markdown"><StudyContent text={draft.text} excerpt={cited}/></div>}
          </> : sending ? <>
            <strong role="status">正在整理 · {label}</strong>
            <pre className="dx-stream">{progress || "正在等待第一段回复…"}</pre>
          </> : <div className="dx-intro">
            <div className="dx-icon"><FilePenLine/></div>
            <h2>把片段整理成一篇笔记</h2>
            <p>核对左侧文字后再发送。生成后可以编辑、对照来源，保存时会附上全部勾选的原文。</p>
            <div className="dx-service">
              <span>接收服务 · 沿用内置问答</span>
              <strong>{label || "尚未配置"}</strong>
              <small>本次使用这个服务的额度，与官网当前页面无关。</small>
            </div>
            <p><LockKeyhole/> 不附带图片、来源地址、其他聊天记录或已有笔记。请检查文本中有无个人信息。</p>
            <details><summary>查看完整请求文本</summary><pre>{plan.prompt}</pre></details>
          </div>}
        </div>
      </div>
      <div className="dx-foot">
        {question ? <>
          <span>放弃本次整理稿？原始摘录会保留。</span>
          <button onClick={() => confirmDiscard(false)}>继续编辑</button>
          <button className="dx-drop" onClick={close}>放弃整理稿</button>
        </> : <>
          <span role="status">{failure || warning || issue ||
            (draft ? (target ? "追加后整篇仅存本机，远端旧版保留。" : "保存后仅存本机。请核对引用是否准确。")
              : sending ? "收到完整结果后才可保存。" : "可返回调整摘录或直接保存原文。")}</span>
          {sending ? <button onClick={back}><Square/>停止整理</button> : <>
            <button disabled={saving} onClick={back}><ArrowLeft/>返回</button>
            <button className="primary" disabled={saving || !!issue} onClick={async () => {
              if (!draft) return generate();
              if (await commit(draft)) close();
            }}>{draft ? <><Check/>{saving ? "保存中…" : target ? "确认追加" : "保存笔记"}</>
                    : <><Sparkles/>{failure ? "确认重新发送" : "确认发送并整理"}</>}</button>
          </>}
        </>}
      </div>
    </div>
  </dialog>;
}
