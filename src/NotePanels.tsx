import { useMemo, useState } from "react";
import {paragraphPositions} from "./notePositions";
import {
  ArrowUpRight,
  ArrowLeft,
  Link2,
  Link2Off,
  ImageOff,
  Plus,
  Search,
  X,
  Undo2,
  Trash2,
} from "lucide-react";
import type { StudyDocument } from "./studyPages";
import {
  hasStudyPage,
  sameLink,
  type PageLink,
  type PageRef,
  type StudyLibrary,
  type SavedNote,
} from "./noteLinks";
import "./studyTools.css";

function pageName(doc: StudyDocument, page: number) {
  return page < 0
    ? "核心笔记"
    : "问答 " + (page + 1) + " · " + doc.pages[page].question.slice(0, 80);
}

export function LinkPanel({
  library,
  text,
  index,
  noteId,
  doc,
  outgoing,
  incoming,
  add,
  unlink,
  open,
  close,
}: {
  library: StudyLibrary;
  text:string;
  index: number;
  noteId: string;
  doc: StudyDocument;
  outgoing: PageLink[];
  incoming: PageRef[];
  add: (link: PageLink) => void;
  unlink: (link: PageLink) => void;
  open: (target: SavedNote, page: number, anchor?:string) => void;
  close: () => void;
}) {
  const [search, find] = useState("");
  const [chosen, choose] = useState("");
  const [page, select] = useState(-1);
  const [start,from]=useState("");
  const [end,to]=useState("");
  const needle = search.trim().toLowerCase();
  const options = [...library.books.values()].filter(
    (n) =>
      !needle ||
      [n.document.section, n.document.title, n.day].some((t) =>
        t.toLowerCase().includes(needle),
      ),
  );
  const target =
    options.find((n) => n.id === chosen) ??
    options.find((n) => n.id !== noteId) ??
    options[0];
  const positions=useMemo(()=>{
    const cache=new Map<string,ReturnType<typeof paragraphPositions>>();
    return (id:string,p:number)=>{
      const token=JSON.stringify([id,p]);
      if(!cache.has(token)){
        const book=library.books.get(id);
        const d=id===noteId?doc:book?.document;
        const q=d?.pages[p];
        cache.set(token,p<0?paragraphPositions(id===noteId?text:book?.text??"",d?.layout):
          paragraphPositions(q?.answer??"",q?.layout));
      }
      return cache.get(token)!;
    };
  },[library,doc,text,noteId]);
  const origin=positions(noteId,index),destination=target?positions(target.id,page):[];
  const fromAnchor=origin.find(p=>p.key===start)?.key;
  const anchor=destination.find(p=>p.key===end)?.key;
  const link = target && { from: index, noteId: target.id, page,
    ...(fromAnchor?{fromAnchor}:{}),...(anchor?{anchor}:{}) };
  const duplicate = link && outgoing.some((item) => sameLink(item, link));
  const identical = target?.id === noteId && page === index && fromAnchor===anchor;
  function row(ref: PageRef, remove?: () => void) {
    const n = library.books.get(ref.noteId);
    const point=ref.anchor&&positions(ref.noteId,ref.page).find(p=>p.key===ref.anchor);
    const here=ref.fromAnchor&&origin.find(p=>p.key===ref.fromAnchor);
    return (
      <li key={JSON.stringify([ref.noteId, ref.page,ref.fromAnchor,ref.anchor])}>
        {hasStudyPage(n, ref.page) ? (
          <button className="ks-ref-jump" onClick={() => open(n, ref.page,ref.anchor)}>
            <ArrowUpRight />
            <span>
              <strong>{n.id === noteId ? "本篇" : n.document.title}</strong>
              <small>
                {n.document.section} ·{" "}
                {pageName(n.id === noteId ? doc : n.document, ref.page)}
              </small>
              {here&&<small>本页 · {here.label}</small>}
              {ref.anchor&&<small>{point?"前往 · "+point.label:"原段落已变化，将打开所在页"}</small>}
            </span>
          </button>
        ) : (
          <span className="ks-ref-lost">
            <Link2Off />
            引用的笔记或页面已失效
          </span>
        )}
        {remove && (
          <button aria-label="移除引用" title="移除引用" onClick={remove}>
            <X />
          </button>
        )}
      </li>
    );
  }
  return (
    <section className="ks-panel" aria-label="页面引用">
      <button className="ks-return" onClick={close}>
        <ArrowLeft />
        返回正文
      </button>
      <h3>页面引用</h3>
      <p>{pageName(doc, index)}</p>
      <div className="ks-link-picker">
        {library.books.size ? (
          <>
            <label className="ks-filter">
              <Search />
              <input
                type="search"
                aria-label="查找目标笔记"
                placeholder="搜索标题、分区或日期"
                value={search}
                onChange={(e) => {
                  find(e.target.value);
                  choose("");
                  to("");
                  select(-1);
                }}
              />
            </label>
            {target && link ? (
              <>
                <select
                  aria-label="目标笔记"
                  value={target.id}
                  onChange={(e) => {
                    choose(e.target.value);
                    to("");
                    select(-1);
                  }}
                >
                  {options.map((n, i) => (
                    <option key={n.id} value={n.id}>
                      {n.id === noteId ? "本篇" : i + 1 + "."}{" "}
                      {n.document.title} · {n.document.section} · {n.day}
                    </option>
                  ))}
                </select>
                <select
                    aria-label="目标页面"
                    value={page}
                    onChange={(e) => {to("");select(Number(e.target.value))}}
                  >
                    <option value={-1}>核心笔记</option>
                    {target.document.pages.map((_, i) => (
                      <option key={i} value={i}>
                        {pageName(target.document, i)}
                      </option>
                    ))}
                </select>
                <div className="no-anchors">
                  <label>本页位置<select aria-label="本页位置" value={fromAnchor??""} onChange={e=>from(e.target.value)}>
                    <option value="">整页</option>
                    {origin.map((p,i)=><option key={p.key} value={p.key}>{i+1} · {p.label}</option>)}
                  </select></label>
                  <label>目标位置<select aria-label="目标位置" value={anchor??""} onChange={e=>to(e.target.value)}>
                    <option value="">整页</option>
                    {destination.map((p,i)=><option key={p.key} value={p.key}>{i+1} · {p.label}</option>)}
                  </select></label>
                </div>
                <div className="ks-target">
                  <small className="ks-ref-preview">
                    {destination.find(p=>p.key===anchor)?.label??(page < 0
                      ? target.text
                      : target.document.pages[page].answer
                    ).slice(0, 120)}
                  </small>
                  <button
                    className="primary"
                    disabled={identical || duplicate}
                    onClick={() => add(link)}
                  >
                    {!identical && !duplicate && <Plus />}
                    {identical ? "当前页" : duplicate ? "已引用" : "添加引用"}
                  </button>
                </div>
              </>
            ) : (
              <small role="status">没有匹配的笔记，试试其他关键词。</small>
            )}
          </>
        ) : (
          <small>保存第一篇笔记后，就能引用其中的页面。</small>
        )}
      </div>
      <h4>
        <Link2 />
        本页引用 · {outgoing.length}
      </h4>
      {outgoing.length ? (
        <ul>{outgoing.map((link) => row(link, () => unlink(link)))}</ul>
      ) : (
        <small>选择笔记和页面，将相关讲解放在一起。</small>
      )}
      <h4>
        <Undo2 />
        引用本页 · {incoming.length}
      </h4>
      {incoming.length ? (
        <ul>{incoming.map((ref) => row(ref))}</ul>
      ) : (
        <small>其他页面引用这里后，会在此显示来源。</small>
      )}
    </section>
  );
}

export function PicturePanel({
  doc,
  hidden,
  toggle,
  jump,
  close,
}: {
  doc: StudyDocument;
  hidden: number[];
  toggle: (index: number) => void;
  jump: (index: number) => void;
  close: () => void;
}) {
  return (
    <section className="ks-panel" aria-label="题图管理">
      <button className="ks-return" onClick={close}>
        <ArrowLeft />
        返回正文
      </button>
      <h3>题图管理</h3>
      <p>点击题图回到原题。移除仅在保存笔记后生效，不影响原对话。</p>
      <div className="ks-gallery">
        {doc.pages.map((item, i) => {
          if (!item.picture && !item.missing) return null;
          const off = hidden.includes(i);
          return (
            <div key={i} className="ks-thumb" data-removed={off}>
              <button
                className="ks-thumb-open"
                onClick={() => jump(i)}
                title={item.question.slice(0, 160)}
              >
                <span>
                  {item.picture ? (
                    <img
                      loading="lazy"
                      decoding="async"
                      src={item.picture}
                      alt={"问答 " + (i + 1) + " 的题图"}
                    />
                  ) : (
                    <ImageOff />
                  )}
                </span>
                <strong>
                  {i + 1}. {item.question.slice(0, 80)}
                </strong>
              </button>
              <div>
                <small>
                  {!item.picture ? "原图不可用" : off ? "待移除" : "已保留"}
                </small>
                {item.picture && (
                  <button onClick={() => toggle(i)}>
                    {off ? <Undo2 /> : <Trash2 />}
                    {off ? "恢复" : "移除"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
