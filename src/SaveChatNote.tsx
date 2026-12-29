import { useLayoutEffect, useMemo, useRef } from "react";
import {
  ChevronRight,
  MessagesSquare,
  NotebookPen,
  Sparkles,
  X,
} from "lucide-react";
import { prepareNoteSummary } from "./studyPages";
import { serviceName, type ServiceConfig } from "./serviceConfig";
import { NoteServicePicker, useNoteService } from "./NoteServicePicker";
import type { Chats } from "./useChats";

type Props = {
  chats: Chats;
  index: number;
  close: () => void;
  single: () => void;
  collect: () => void;
  summarize: (request: ReturnType<typeof prepareNoteSummary>, service:ServiceConfig) => void;
};

export function SaveChatNote({
  chats,
  index,
  close,
  single,
  collect,
  summarize,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const { current, draft, waiting } = chats;
  const route=useNoteService();
  const service=route.service;
  const request = useMemo(
    () => prepareNoteSummary(current.messages, draft.includeHistory, chats.savedImages),
    [current.messages, draft.includeHistory, chats.savedImages],
  );
  const { total, pictures, missing, sent, privateRounds } = request;
  const prev = current.messages[index - 1];
  const reason = current.archived
    ? "恢复对话后可用 AI 提炼"
    : waiting
      ? "当前回答完成后可提炼"
      : draft.imageRequest
        ? "正在读取草稿图片，请稍候"
        : !draft.includeHistory
          ? "已选「仅本次问题」，请先切回「带上当前会话」"
          : privateRounds === total
            ? "查笔记的问答只支持存为摘录"
            : !sent
              ? "最近一轮过长，建议完整收录原文"
              : "";
  return (
    <dialog
      className="chat-save"
      ref={ref}
      aria-label="存为笔记"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section>
        <div className="chat-save-title">
          <strong>存为笔记</strong>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        <p>
          整段对话共 {total} 轮
          {pictures > 0 && <> · 将保留 {pictures} 张原图</>}
          {missing > 0 && <> · {missing} 张原图已不可用</>}
        </p>
        {!reason && <NoteServicePicker route={route} label="本次提炼服务"/>}
        <button
          className="chat-save-ai"
          disabled={!!reason || !!route.issue}
          onClick={() => {
            close();
            summarize(request,service);
          }}
        >
          <Sparkles />
          <span>
            <b>AI 提炼整段对话</b>
            <small>{reason || "合并知识点与追问，附上原始问答"}</small>
            {!reason && (
              <small>
                {serviceName(service.provider, service)} · 发送 {sent} 轮文字 ·
                1 次请求
              </small>
            )}
          </span>
          <ChevronRight />
        </button>
        {!reason && sent < total && (
          <p>
            {privateRounds > 0 && (
              <>其中 {privateRounds} 轮查笔记问答会收录到笔记，不发给提炼模型。</>
            )}
            {sent + privateRounds < total && (
              <>对话较长，仅提炼最近可发送的 {sent} 轮。</>
            )}
          </p>
        )}
        <button
          className="chat-save-local"
          onClick={() => {
            close();
            collect();
          }}
        >
          <MessagesSquare />
          <span>
            <b>完整收录原文</b>
            <small>按提问顺序分页保留全部 {total} 轮</small>
          </span>
          <ChevronRight />
        </button>
        <button
          className="chat-save-local"
          onClick={() => {
            close();
            single();
          }}
        >
          <NotebookPen />
          <span>
            <b>仅保存本轮</b>
            <small>
              {prev?.role === "user" ? prev.text : current.messages[index].text}
            </small>
          </span>
          <ChevronRight />
        </button>
        <p>仅 AI 提炼会调用模型，原图不会重发。预览后再保存。</p>
      </section>
    </dialog>
  );
}
