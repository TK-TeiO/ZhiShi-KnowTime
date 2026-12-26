import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Check,
  Image,
  NotebookPen,
  PenLine,
  Trash2,
  X,
} from "lucide-react";
import { native, uid, type Entry } from "./model";
import { StudyContent } from "./StudyContent";
import { matchingNotePages } from "./studyPages";
import { ask } from "./PromptHost";

export function StudyReader({
  note,
  unsaved,
  query = "",
  close,
  save,
  remove,
}: {
  note: Entry;
  unsaved: RefObject<boolean>;
  query?: string;
  close: () => void;
  save: (n: Entry) => void;
  remove: (n: Entry) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState(note.document!);
  const [text, setText] = useState(note.text);
  const [question, setQuestion] = useState(note.question || "");
  // 搜索范围取打开时的快照，避免编辑命中词后定位突然改变。
  const [hits] = useState(() => [...matchingNotePages(note, query)]);
  const [index, select] = useState(hits[0] ?? -1);
  const position = hits.indexOf(index);
  const [editing, edit] = useState(false);
  const [hidden, hide] = useState<number[]>([]);
  const [large, zoom] = useState(false);
  const page = doc.pages[index];
  const omitted = doc.summaryOmitted ?? 0;
  const included = doc.pages.filter((p, i) => p.picture && !hidden.includes(i));
  const missing = doc.pages.filter((p) => p.missing).length;
  const incomplete = doc.pages.findIndex(
    (p) => !p.question.trim() || !p.answer.trim(),
  );
  const invalid = !doc.section.trim()
    ? "分区"
    : !doc.title.trim()
      ? "笔记标题"
      : !text.trim()
        ? "核心笔记正文"
        : incomplete < 0
          ? ""
          : doc.pages[incomplete].question.trim()
            ? "解答"
            : "原题";
  const invalidPage = invalid === "解答" || invalid === "原题";
  function locateMissing() {
    if (invalid !== "分区") select(invalidPage ? incomplete : -1);
    if (invalidPage || invalid === "核心笔记正文") edit(true);
    requestAnimationFrame(() => {
      const selector =
        invalid === "分区" ? "nav input" : '[aria-label="' + invalid + '"]';
      dialog.current?.querySelector<HTMLElement>(selector)?.focus();
    });
  }
  const original = note.document!;
  const changed =
    text !== note.text ||
    question !== (note.question || "") ||
    !!hidden.length ||
    doc.title !== original.title ||
    doc.section !== original.section ||
    (doc.pages !== original.pages &&
      doc.pages.some((p, i) => {
        const before = original.pages[i];
        return p.question !== before.question || p.answer !== before.answer;
      }));
  useLayoutEffect(() => {
    if (!changed) return;
    unsaved.current = true;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    if (!native) window.addEventListener("beforeunload", warn);
    return () => {
      unsaved.current = false;
      if (!native) window.removeEventListener("beforeunload", warn);
    };
  }, [changed, unsaved]);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    dialog.current
      ?.querySelector("nav [aria-current]")
      ?.scrollIntoView({ block: "nearest" });
    zoom(false);
  }, [index]);
  function update(value: string, name: "question" | "answer") {
    setDoc({
      ...doc,
      pages: doc.pages.map((p, i) =>
        i === index ? { ...p, [name]: value } : p,
      ),
    });
  }
  async function cancel() {
    if (large) {
      zoom(false);
      return;
    }
    if (
      changed &&
      !(await ask({
        title: "放弃本次编辑？",
        message: "原笔记和问答不会改变。",
        action: "放弃修改",
        danger: true,
      }))
    )
      return;
    close();
  }
  function commit() {
    if (invalid) return;
    const pages = doc.pages.map((p, i) =>
      hidden.includes(i) ? { question: p.question, answer: p.answer } : p,
    );
    save({
      ...note,
      id: note.id || uid(),
      text: text.trim(),
      question: question.trim() || undefined,
      document: {
        ...doc,
        title: doc.title.trim(),
        section: doc.section.trim(),
        pages,
      },
    });
  }
  return (
    <dialog
      className="ks-reader"
      aria-label="知时笔记"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        void cancel();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      <div className="ks-shell">
        <div className="ks-top">
          <NotebookPen />
          <b>知时笔记</b>
          <span className="ks-day">{note.day}</span>
          {changed && <small>未保存</small>}
          <span className="spacer" />
          <button onClick={() => edit(!editing)} aria-pressed={editing}>
            {editing ? <BookOpen /> : <PenLine />}
            {editing ? "阅读" : "编辑"}
          </button>
          <button onClick={cancel} title="关闭笔记" aria-label="关闭笔记">
            <X />
          </button>
        </div>
        <div className="ks-layout">
          <nav aria-label="笔记目录">
            <label>
              分区
              <input
                value={doc.section}
                maxLength={36}
                onChange={(e) => setDoc({ ...doc, section: e.target.value })}
              />
            </label>
            <button
              aria-current={index === -1 ? "page" : undefined}
              onClick={() => select(-1)}
            >
              <BookOpen />
              核心笔记
            </button>
            {doc.pages.length > 0 && (
              <small>原始问答 · {doc.pages.length}</small>
            )}
            {doc.pages.map((p, i) => (
              <button
                key={i}
                aria-current={index === i ? "page" : undefined}
                title={p.question.slice(0, 160)}
                onClick={() => select(i)}
              >
                <small>{String(i + 1).padStart(2, "0")}</small>
                <span>{p.question}</span>
                {p.picture && !hidden.includes(i) && <Image />}
              </button>
            ))}
          </nav>
          <div className="ks-paper" ref={body}>
            {hits.length > 0 && (
              <div className="ks-scope ks-find">
                <span role="status">
                  {position >= 0
                    ? "匹配页 " + (position + 1) + " / " + hits.length
                    : "共 " + hits.length + " 个匹配页"}{" "}
                  · 「{query}」
                </span>
                {position < 0 ? (
                  <button type="button" onClick={() => select(hits[0])}>
                    回到匹配页
                  </button>
                ) : (
                  hits.length > 1 && (
                    <>
                      <button
                        type="button"
                        title="上一个匹配页"
                        aria-label="上一个匹配页"
                        disabled={position === 0}
                        onClick={() => select(hits[position - 1])}
                      >
                        <ChevronLeft />
                      </button>
                      <button
                        type="button"
                        title="下一个匹配页"
                        aria-label="下一个匹配页"
                        disabled={position === hits.length - 1}
                        onClick={() => select(hits[position + 1])}
                      >
                        <ChevronRight />
                      </button>
                    </>
                  )
                )}
              </div>
            )}
            {page ? (
              <>
                <small>
                  问答 {index + 1} / {doc.pages.length}
                  {index < omitted && (
                    <span className="ks-not-sent">
                      本次 AI 整理未带入这组问答
                    </span>
                  )}
                </small>
                {editing ? (
                  <textarea
                    className="ks-question"
                    aria-label="原题"
                    value={page.question}
                    onChange={(e) => update(e.target.value, "question")}
                  />
                ) : (
                  <h2>{page.question}</h2>
                )}
                {page.picture && (
                  <>
                    <label className="ks-picture">
                      <input
                        type="checkbox"
                        checked={!hidden.includes(index)}
                        onChange={(e) =>
                          hide(
                            e.target.checked
                              ? hidden.filter((i) => i !== index)
                              : [...hidden, index],
                          )
                        }
                      />
                      保留这张原图
                    </label>
                    {!hidden.includes(index) && (
                      <button
                        className={large ? "ks-image large" : "ks-image"}
                        title={large ? "缩小" : "查看原图"}
                        onClick={() => zoom(!large)}
                      >
                        <img src={page.picture} alt="题目截图" />
                      </button>
                    )}
                  </>
                )}
                {page.missing && (
                  <p className="ks-muted">这次提问附过图片，原图已不可用。</p>
                )}
                {editing ? (
                  <textarea
                    aria-label="解答"
                    value={page.answer}
                    onChange={(e) => update(e.target.value, "answer")}
                  />
                ) : (
                  <div className="nb-markdown">
                    <StudyContent key={index} text={page.answer} />
                  </div>
                )}
              </>
            ) : (
              <>
                <input
                  className="ks-title"
                  aria-label="笔记标题"
                  value={doc.title}
                  maxLength={120}
                  placeholder="填写标题"
                  onChange={(e) => setDoc({ ...doc, title: e.target.value })}
                />
                {omitted > 0 && (
                  <div role="note" className="ks-scope">
                    <span>
                      对话较长，前 {omitted} 组原始问答未随本次 AI
                      整理请求发送，仍保留在左侧目录中。
                    </span>
                    <button type="button" onClick={() => select(0)}>
                      查看原文
                    </button>
                  </div>
                )}
                {editing ? (
                  <>
                    <input
                      aria-label="自测问题"
                      placeholder="可选，填一个自测问题"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                    />
                    <textarea
                      aria-label="核心笔记正文"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                  </>
                ) : (
                  <div className="nb-markdown">
                    {query && question && <p>自测问题 · {question}</p>}
                    <StudyContent text={text} />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        <div className="ks-foot">
          {note.id && (
            <button
              title="删除笔记"
              aria-label="删除笔记"
              onClick={() => remove(note)}
            >
              <Trash2 />
            </button>
          )}
          <small role="status">
            {invalid
              ? "请补全" +
                (invalidPage ? "第 " + (incomplete + 1) + " 页的" : "") +
                invalid
              : (included.length
                  ? included.length + " 张截图将写入本机笔记和导出文件"
                  : "仅在本机保存") +
                (missing ? " · " + missing + " 张原图不可用" : "")}
          </small>
          {invalid && (
            <button type="button" onClick={locateMissing}>
              去补全
            </button>
          )}
          <span className="spacer" />
          <button className="primary" disabled={!!invalid} onClick={commit}>
            <Check />
            {note.id ? "保存修改" : "保存笔记"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
