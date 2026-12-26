import {
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { CircleAlert, Info, Trash2, X, type LucideIcon } from "lucide-react";
import "./prompt.css";

type Prompt = {
  title: string;
  message: string;
  subject?: string;
  detail?: ReactNode;
  action?: string;
  danger?: boolean;
  icon?: LucideIcon;
};
type Request = Prompt & { resolve: (accepted: boolean) => void };

// 保存失败和关闭请求可能同时发生，逐项处理，不能覆盖尚未回答的确认。
const queue: Request[] = [];
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const current = () => queue[0] ?? null;
function publish() {
  for (const fn of listeners) fn();
}
export function ask(options: Prompt & { action: string }) {
  return new Promise<boolean>((resolve) => {
    queue.push({ ...options, resolve });
    publish();
  });
}
export function inform(title: string, message: string) {
  queue.push({ title, message, icon: CircleAlert, resolve: () => {} });
  publish();
}

export function PromptHost() {
  const request = useSyncExternalStore(subscribe, current);
  const modal = useRef<HTMLDialogElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = modal.current;
    if (!dialog || !request) return;
    dialog.showModal();
    safe.current?.focus({ preventScroll: true });
    return () => dialog.close();
  }, [request]);

  if (!request) return null;
  const { title, message, subject, detail, action, danger } = request;
  const Icon = request.icon ?? (danger ? Trash2 : Info);
  function answer(accepted: boolean) {
    if (!request || request !== current()) return;
    // 在卸载前关闭，浏览器才能把焦点还给原来的编辑按钮。
    modal.current?.close();
    queue.shift();
    publish();
    request.resolve(accepted);
  }
  return (
    <dialog
      ref={modal}
      className={"zs-prompt" + (danger ? " zs-destructive" : "")}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="zs-title"
      aria-describedby="zs-message"
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
      onCancel={(e) => {
        e.preventDefault();
        answer(false);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) answer(false);
      }}
    >
      <div className="zs-panel">
        <div className="zs-heading">
          <span className="zs-symbol" aria-hidden="true">
            <Icon />
          </span>
          <h2 id="zs-title">{title}</h2>
          <button
            type="button"
            className="zs-close"
            aria-label="关闭提示"
            onClick={() => answer(false)}
          >
            <X />
          </button>
        </div>
        <div id="zs-message">
          {(subject || detail) && (
            <div className="zs-subject">
              {subject && <strong>{subject}</strong>}
              {detail && <div className="zs-detail">{detail}</div>}
            </div>
          )}
          <p>{message}</p>
        </div>
        <div className="zs-actions">
          {action && (
            <button
              type="button"
              className="zs-cancel"
              ref={safe}
              onClick={() => answer(false)}
            >
              取消
            </button>
          )}
          <button
            type="button"
            ref={action ? undefined : safe}
            className="zs-accept"
            onClick={() => answer(true)}
          >
            {action || "知道了"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
