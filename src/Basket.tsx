import { DigestReview } from "./DigestReview";
import type { Digest } from "./digest";
import type { ServiceConfig } from "./serviceConfig";
import { useRef, useState, useEffect } from "react";
import {
  ArrowDown, ArrowUp, Film, Sparkles, Check, ClipboardPaste, ImagePlus, LockKeyhole, NotebookPen,
  Plus, TextQuote, Trash2, X, ChevronRight, BookOpen,
} from "lucide-react";
import type { Entry } from "./model";
import type { Message } from "./conversations";
import { pictureFor } from "./studyPages";
import { localImage } from "./NoteImage";
import { copyPieces } from "./excerptPaste";
import { pieceFor, roles, origins, roundPieces, samePiece, referenceUrl,
  titleFor, type Piece, type Excerpt } from "./excerpts";
import { StudyContent } from "./StudyContent";
import { DemoPage } from "./DemoSession";
import { readableNote } from "./noteTree";
import "./excerpts.css";

type Result = { id: string; title: string };
type Save = (items: Piece[], title: string, target: string, digest?: Digest) => Promise<Result>;

export function useBasket(save: Save) {
  const [open, show] = useState(false);
  const [items, update] = useState<Piece[]>([]);
  const [title, name] = useState("");
  const [target, choose] = useState("");
  const [idea, write] = useState("");
  const [busy, wait] = useState(false);
  const [warning, warn] = useState("");
  const [saved, done] = useState<Result>();
  const locked = useRef(false);
  const current = useRef(items);
  function replace(list: Piece[]) {
    current.current = list;
    update(list);
  }
  function change(key: string, delta: Partial<Piece>) {
    replace(current.current.map(x => x.key === key ? { ...x, ...delta } : x));
  }
  function add(incoming: Piece[]) {
    show(true);
    if (!incoming.length) return warn("未收到文字或图片，请复制所需内容后重试。");
    const list = current.current.slice();
    let skipped = 0;
    for (const p of incoming) {
      if (list.some(x => samePiece(x, p))) skipped++;
      else list.push(p);
    }
    if (list.length > 100 || list.reduce((n,p) => n + p.answer.length + (p.picture?.length || 0), 0) > 30000000) {
      warn("摘录较多，请先保存一部分，再继续添加。");
      return false;
    }
    replace(list);
    done(undefined);
    warn(skipped ? "跳过 " + skipped + " 条重复摘录，已有批注已保留。" : "");
    return !skipped;
  }
  function rounds(messages: Message[], index?: number) {
    if (!locked.current) add(roundPieces(messages, pictureFor, index));
  }
  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    wait(true);
    warn("");
    try { await task(); }
    catch (err) { warn(err instanceof Error ? err.message : "操作失败，请重试。"); }
    finally { locked.current = false; wait(false); }
  }
  async function commit(digest?: Digest) {
    if (idea.trim()) {
      warn("还有未加入的理解，请先加入摘录或清空输入框。");
      return false;
    }
    let success = false;
    await run(async () => {
      const result = await save(items, digest?.title ?? title, target, digest);
      success = true;
      replace(items.filter(p => !p.checked));
      done(result);
      name("");
      choose("");
    });
    return success;
  }
  return { open, show, busy, items, change, replace, add, rounds, run, warning, warn,
    saved, done, name, title, idea, write, choose, target, commit };
}

type Basket = ReturnType<typeof useBasket>;
export function BasketButton({ basket: b }: {basket: Basket}) {
  return <button type="button" className="ex-toggle" aria-pressed={b.open}
    onClick={() => b.show(!b.open)} title="打开摘录篮，收集文字和图片">
    <TextQuote />摘录篮{b.items.length > 0 && <b>{b.items.length}</b>}
  </button>;
}

export function BasketPanel({ basket: b, web, pasteSource, notes, messages, view, service, token }: {
  service: ServiceConfig; token: string;
  pasteSource: Excerpt["source"];
  basket: Basket; web: boolean; notes: Entry[]; messages: Message[]; view: (id: string) => void;
}) {
  const [review, openReview] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [replaceKey, repair] = useState("");
  const [composing, compose] = useState(!!b.idea);
  const [source, setSource] = useState(pasteSource);
  useEffect(() => { setSource(pasteSource); }, [pasteSource]);
  const [frames, record] = useState(false);
  const [drag, hover] = useState(false);
  const selected = b.items.filter(p => p.checked);
  const count = selected.length;
  const oldCount = useRef(0);
  useEffect(() => {
    if (list.current && b.items.length > oldCount.current)
      list.current.lastElementChild?.scrollIntoView({ block: "nearest" });
    oldCount.current = b.items.length;
  }, [b.items.length]);
  const pasteTarget = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!b.idea) pasteTarget.current?.focus({preventScroll:true}); }, []);
  async function receive(files: File[], text = "", html = "", key = "") {
    const incoming = key ? [] : copyPieces(text, html, source);
    for (const file of files) {
      const image = await localImage(file);
      if (key) { b.change(key, {picture:image, missing:undefined}); repair(""); return; }
      const p = incoming.find(p => p.missing);
      if (p) { p.picture = image; p.missing = undefined; }
      else incoming.push(pieceFor("", source, image));
    }
    if (web && frames) {
      for (const p of incoming) if (p.picture) p.excerpt.role = "演示";
    }
    b.add(incoming);
  }
  function paste() {
    void b.run(async () => {
      try {
        if (!navigator.clipboard?.read) throw Error();
        const files: File[] = [];
        let text = "", html = "";
        for (const item of await navigator.clipboard.read()) {
          if (item.types.includes("text/plain")) text = await (await item.getType("text/plain")).text();
          if (item.types.includes("text/html")) html = await (await item.getType("text/html")).text();
          const mime = item.types.find(t => /^image\/(png|jpeg|webp)$/.test(t));
          if (mime) files.push(new File([await item.getType(mime)], "clip", {type:mime}));
        }
        return receive(files, text, html);
      } catch {
        throw Error("请点击上方粘贴区，按 Ctrl + V 粘贴文字或截图。");
      }
    });
  }
  function move(i: number, j: number) {
    const items = [...b.items];
    items.splice(j, 0, ...items.splice(i, 1));
    b.replace(items);
  }
  return <aside aria-label="摘录篮" className={"ex-pane" + (drag ? " is-drag" : "")}
    onDragOver={e => { e.preventDefault(); if (!review) hover(true); }}
    onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) hover(false); }}
    onDrop={e => {
      e.preventDefault(); hover(false);
      if (review) return;
      const files = Array.from(e.dataTransfer.files);
      const plain = e.dataTransfer.getData("text/plain"), html = e.dataTransfer.getData("text/html");
      void b.run(() => receive(files, plain, html));
    }}
    onPaste={e => {
      if (review || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      const files = Array.from(e.clipboardData.files);
      const plain = e.clipboardData.getData("text/plain"), html = e.clipboardData.getData("text/html");
      void b.run(() => receive(files, plain, html));
    }}>
    <header><TextQuote/><strong>摘录篮</strong><span className="ex-lock"><LockKeyhole/>草稿留在本机</span>
      <button aria-label="收起摘录篮" onClick={() => b.show(false)}><X/></button></header>
    <fieldset disabled={b.busy || review}>
      <div className="ex-add">
        <button ref={pasteTarget} className="ex-paste" onClick={paste}><ClipboardPaste/>粘贴到摘录篮 <kbd>Ctrl V</kbd></button>
        <div>
          <button onClick={() => { repair(""); input.current?.click(); }}><ImagePlus/>图片</button>
          <input ref={input} type="file" hidden multiple={!replaceKey} accept="image/png,image/jpeg,image/webp"
            onChange={e => {
              const files = Array.from(e.target.files || []);
              e.target.value = "";
              if (files.length) void b.run(() => receive(files, "", "", replaceKey));
            }}/>
          <button onClick={() => compose(!composing)}><Plus/>我的理解</button>
          {web ? <button className="ef-toggle" aria-pressed={frames} onClick={() => record(!frames)}>
            <Film/>演示帧</button> : <button onClick={() => b.rounds(messages)}>整段问答</button>}
        </div>
        {web && frames && <p className="ef-hint">用 Win + Shift + S 截下每一步，再逐张粘贴或选图。连续两张以上的演示图可在笔记里回放。</p>}
        {(composing || !!b.idea) && <div className="ex-compose">
          <textarea autoFocus placeholder="用自己的话记下刚想明白的地方…" value={b.idea} rows={3}
            onChange={e => b.write(e.target.value)} />
          <button disabled={!b.idea.trim()} onClick={() => {
            if (b.add([pieceFor(b.idea, "我的理解")])) { b.write(""); compose(false); }
          }}>加入摘录</button>
        </div>}
      </div>
      {b.warning && <p className="ex-warn" role="alert">{b.warning}</p>}
      {b.saved && <div className="ex-done" role="status"><Check/>已保存
        <button title={b.saved.title} onClick={() => view(b.saved!.id)}>查看笔记<ChevronRight/></button></div>}
      <div className="ex-list" ref={list}>
        {!b.items.length && <div className="ex-empty">
          <BookOpen/><strong>{b.saved ? "可以继续摘录" : "把有用的片段放在一起"}</strong>
          <p>复制一段回答，点击上方粘贴。<br/>也可以把题图拖进来，或写下自己的理解。</p>
          <label>粘贴来源
            <select value={source} onChange={e => setSource(e.target.value as Excerpt["source"])}>
              {origins.filter(s=>s!=="知时 MCP").map(s => <option key={s}>{s}</option>)}
            </select>
          </label>
        </div>}
        {b.items.map((p, i) => {
          const set = (delta: Partial<Excerpt>) => b.change(p.key, {excerpt:{...p.excerpt,...delta}});
          const caption = firstPreview(p);
          return <article key={p.key} className={p.checked ? "" : "ex-skip"}>
            <div className="ex-row">
              <input type="checkbox" checked={p.checked} aria-label={"选中摘录 "+(i+1)}
                onChange={() => b.change(p.key, {checked: !p.checked})} />
              <strong>{String(i+1).padStart(2,"0")}</strong>
              <select value={p.excerpt.role} aria-label="材料用途" onChange={e => set({role:e.target.value as Excerpt["role"]})}>
                {roles.filter(r=>r!=="问答").map(r => <option key={r}>{r}</option>)}</select>
              <button disabled={!i} aria-label="上移摘录" onClick={() => move(i,i-1)}><ArrowUp/></button>
              <button disabled={i===b.items.length-1} aria-label="下移摘录" onClick={() => move(i,i+1)}><ArrowDown/></button>
              <button aria-label="移除摘录" onClick={() => b.replace(b.items.filter(x => x.key !== p.key))}><Trash2/></button>
            </div>
            {p.picture && !p.excerpt.imageAfter && <img src={p.picture} alt="收到的图片"/>}
            {p.missing && <button className="ex-missing" onClick={() => {repair(p.key); input.current?.click();}}>待补图 · 选择本地图片</button>}
            {!caption && p.missing && <small>原页图片未随文字复制，请手动补图。</small>}
            {caption && <details className="ex-preview">
              <summary>{caption}</summary>
              {p.question && <strong>{p.question}</strong>}
              <div className="nb-markdown"><DemoPage.Provider value={{progress: p.demoProgress}}><StudyContent text={p.answer}/></DemoPage.Provider></div>
            </details>}
            {p.picture && p.excerpt.imageAfter && <img src={p.picture} alt="收到的图片"/>}
            <details className="ex-info">
              <summary>{p.excerpt.source} · {p.excerpt.comment ? "已批注" : "来源与批注"}{p.excerpt.role==="演示" ? " · 静态摘录" : ""}</summary>
              <select aria-label="摘录来源" value={p.excerpt.source} onChange={e => set({source:e.target.value as Excerpt["source"]})}>
                {origins.filter(s=>s!=="知时 MCP").map(s => <option key={s}>{s}</option>)}</select>
              <input type="url" value={p.excerpt.url || ""} placeholder="选填 HTTPS 地址，移除参数和锚点"
                onChange={e => set({url:e.target.value})} onBlur={() => {const url = referenceUrl(p.excerpt.url || ""); if (url) set({url});}}/>
              <textarea rows={2} placeholder="添加批注、步骤或实验条件" maxLength={4000} value={p.excerpt.comment || ""}
                onChange={e => set({comment:e.target.value})}/>
            </details>
          </article>;
        })}
      </div>
      <footer>
        {b.items.length > 0 && <>
          <div className="ex-row">
            <button onClick={() => b.replace(b.items.map(x=>({...x,checked:count!==b.items.length})))}>
              {count === b.items.length ? "取消全选" : "全选"}</button>
            <span>已选 {count}/{b.items.length} · 图片 {selected.filter(p=>p.picture).length} · 待补 {selected.filter(p=>p.missing).length}</span>
          </div>
          <select aria-label="保存到" value={b.target} onChange={e => b.choose(e.target.value)}>
            <option value="">新建知识笔记</option>
            {notes.filter(n=>n.kind==="知识笔记").map(n=>
              <option key={n.id} value={n.id}>追加到 · {readableNote(n).document.title} · {n.day}</option>)}
          </select>
          {!b.target && <input maxLength={120} aria-label="摘录笔记标题" placeholder={titleFor(b.items)}
            value={b.title} onChange={e => b.name(e.target.value)}/>}
          <div className="ex-actions">
          <button disabled={!count} onClick={() => {
            if (b.idea.trim()) return b.warn("请先把自己的理解加入摘录，或清空输入框。");
            b.warn("");
            openReview(true);
          }}><Sparkles/>AI 整理</button>
          <button className="primary" disabled={!count} onClick={() => void b.commit()}>
            <NotebookPen/>{b.busy ? "正在处理…" : b.target ? "确认追加" : "保存为笔记"}
          </button>
          </div>
        </>}
        <small>未保存的摘录保留至退出知时。开启加密同步后，整篇笔记会随资料同步，不参与知识库问答。</small>
      </footer>
    </fieldset>
    {review && <DigestReview items={b.items} title={b.title} service={service} token={token}
      target={b.target ? notes.find(n => n.id === b.target)?.document?.title || "已有笔记" : ""}
      saving={b.busy} warning={b.warning} commit={b.commit} close={() => openReview(false)}/>}
  </aside>;
}

function firstPreview(p: Piece) {
  return (p.question || p.answer).replace(/^(?:#+ |~{3,}.*$|\x60{3,}.*$)/gm, "").replace(/\*\*/g,"").replace(/\s+/g," ").trim().slice(0,140) || (p.answer ? "展开原文" : "");
}
