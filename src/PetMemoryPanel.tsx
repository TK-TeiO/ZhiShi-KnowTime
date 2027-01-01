import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrainCircuit, List, Orbit, Pause, Pencil, Play, Plus, Search, Trash2, X } from "lucide-react";
import { ask } from "./PromptHost";
import { native } from "./model";
import { day, emptyBook, kinds, limit, linksFor, remember, safeMemo, taste, tones, type Memory } from "./petMemory";
import { changeBook, usePetMemory } from "./petStore";
import { placeMemories } from "./memoryGraph";
import "./petMemory.css";

const colors = { 经历: "#65dfca", 偏好: "#ffca80", 风格: "#bba9ff" };
function Toggle() {
  const { book, status } = usePetMemory();
  return <button className="pm-switch" disabled={status === "读取中" || status === "不可用"}
      onClick={() => changeBook(b => ({ ...b, enabled: !b.enabled }))}>
    {book.enabled ? <Pause /> : <Play />}{book.enabled ? "暂停记忆" : "开启记忆"}
  </button>;
}

export function MemoryControl({ compact = false }: { compact?: boolean }) {
  const { book, status } = usePetMemory();
  const [open, setOpen] = useState(false);
  const state = status !== "已保存" ? status : !book.enabled ? "已暂停" :
    book.items.length + " 条 · " + taste(book.items);
  const ready = status === "已保存" || status === "保存中";
  return <section className={compact ? "pm-control compact" : "ai-service pm-control"} aria-label="桌宠记忆">
    <div className="pm-bar">
      <BrainCircuit />
      <b>桌宠记忆</b>
      <small role="status">{state}</small>
      {ready && <><button onClick={() => setOpen(true)}><Orbit />记忆图谱</button><Toggle /></>}
    </div>
    <small>{!ready ? (status === "读取中" ? "正在读取本机记忆…" : "无法读写，已暂停。请重新打开知时核对。")
      : book.enabled ? "本机记住互动要点和语气。每次可向当前桌宠服务附带语气和最多 3 条相关记忆。"
      : "暂停期间不使用或新增长期记忆，也不执行督促。保留原有内容。"}
      {!compact && " 各造型共用，不保存原始音视频，不随学习备份导出。开启多设备同步后加密同步图谱。日常和督促仅存本机，见设置 → 隐私。"}</small>
    {open && createPortal(<MemoryPanel close={() => setOpen(false)} />, document.querySelector(".shell")!)}
  </section>;
}

function Graph({ items, current, select }: { items: Memory[]; current: string; select: (id:string) => void }) {
  const { points, edges } = useMemo(() => placeMemories(items, linksFor(items)), [items]);
  const [hover, setHover] = useState("");
  const focus = hover || current;
  const near = new Set([focus]);
  for (const { a, b } of edges) if (a === focus || b === focus) {
    near.add(a); near.add(b);
  }
  const labels: {x:number; y:number}[] = [];
  const ordered = [...points].sort((a,b) =>
    Number(b.m.id === focus) - Number(a.m.id === focus) ||
    Number(near.has(b.m.id)) - Number(near.has(a.m.id)) || b.r - a.r);
  return <svg viewBox="0 0 640 420" role="group" aria-label="关联记忆，点击圆点看详情">
    {edges.map(({a,b,from,to}) => <line key={a+":"+b} x1={from.x} y1={from.y} x2={to.x} y2={to.y}
      stroke={a === focus || b === focus ? "#92ede1" : "#7dacca"}
      strokeWidth={a === focus || b === focus ? 1.8 : 1} opacity={a === focus || b === focus ? .9 : .29} />)}
    {points.map(({m,x,y,r}) => <g key={m.id} role="button" tabIndex={0} aria-label={m.text}
      aria-pressed={m.id === current} transform={"translate("+x+" "+y+")"} fill={colors[m.kind]}
      onMouseEnter={() => setHover(m.id)} onMouseLeave={() => setHover("")}
      onFocus={() => setHover(m.id)} onBlur={() => setHover("")}
      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(m.id); } }}
      onClick={() => select(m.id)}>
      <title>{m.text} · 重要度 {m.importance}/10</title>
      <circle r={r+8} opacity={near.has(m.id) ? 0.2 : 0.075}/>
      <circle r={r} opacity={near.has(m.id) || !hover ? 1 : 0.6}/>
      <circle r={r+4} fill="none" stroke={m.id === current ? "#fff" : "none"} strokeWidth="1.6"/>
      <circle r={Math.max(r+4,10)} fill="transparent"/>
    </g>)}
    {ordered.slice(0, 12).map(({m,x,y,r}) => {
      const name = m.topics[0] || m.text;
      const label = name.length > 8 ? name.slice(0,7) + "…" : name;
      const cx = Math.min(578, Math.max(62, x)), cy = y > 365 ? y-r-13 : y+r+23;
      if (labels.some(l => Math.abs(cx-l.x)<120 && Math.abs(cy-l.y)<23)) return null;
      if (m.id !== focus && points.some(p => Math.abs(cx-p.x)<57 && Math.abs(cy-p.y-5)<19)) return null;
      labels.push({x:cx, y:cy});
      return <text key={m.id} x={cx} y={cy} textAnchor="middle" fill={near.has(m.id) ? "#fff" : "#b6c9db"}>{label}</text>;
    })}
  </svg>;
}

function MemoryPanel({ close }: { close: () => void }) {
  const { book, status } = usePetMemory();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState("");
  const [query, search] = useState("");
  const [list, showList] = useState(false);
  const [draft, edit] = useState<{ id?: string; text: string }>();
  const [error, report] = useState("");
  const tone = taste(book.items);
  const visible = useMemo(() => book.items.filter(m =>
    [m.text, m.kind, m.source, day(m.at)].join(" ").toLowerCase().includes(query.trim().toLowerCase())), [book.items, query]);
  const active = visible.find(m => m.id === selected) ?? visible[0];
  const links = useMemo(() => linksFor(book.items), [book.items]);
  const neighbors = active ? links.filter(l => l.a === active.id || l.b === active.id) : [];
  const available = status !== "不可用";
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function choose(id: string) {
    select(id); edit(undefined); report("");
  }
  async function erase(item?: Memory) {
    if (!await ask({ title: item ? "忘掉这条记忆？" : "清空桌宠的全部记忆？",
      message: item ? "这条记忆会从记忆库和图谱中移除。" : "清空桌宠经历和风格反馈，同时暂停共享记忆和督促。日常记录、提醒安排与学习记录保留。",
      action: item ? "忘掉" : "清空并关闭", danger: true })) return;
    changeBook(b => item ? { ...b, items: b.items.filter(m => m.id !== item.id) } : {...emptyBook(false),coach:b.coach});
    choose("");
  }
  function save() {
    if (!draft) return;
    const text = draft.text.trim();
    if (!safeMemo(text) || !/[\p{L}\p{N}]/u.test(text)) {
      report("请用一句简短的话，避开账号、链接、密钥和指令。"); return;
    }
    let target = "";
    changeBook(b => {
      if (draft.id) {
        target = draft.id;
        return { ...b, items: b.items.map(m => m.id === draft.id ? { ...m, text, topics: [], landmark: undefined } : m) };
      }
      const next = remember(b, { text, kind: "偏好", source: "直接添加", importance: 9 });
      target = next.items[0]?.id ?? "";
      return next;
    });
    search(""); choose(target);
  }
  return <dialog ref={dialog} className="pm-dialog" aria-label="桌宠记忆图谱"
      onCancel={e => { e.preventDefault(); close(); }}>
    <header>
      <Orbit /><h2>记忆图谱</h2><small>{book.items.length} 条记忆 · {links.length} 条关联</small>
      <Toggle />
      <button aria-label="关闭记忆图谱" onClick={close}><X /></button>
    </header>
    <div className="pm-tools">
      <label><Search /><input value={query} placeholder="搜记忆、日期或来源" aria-label="搜索桌宠记忆"
        onChange={e => { search(e.target.value); choose(""); }}/></label>
      <button aria-pressed={list} onClick={() => showList(!list)}>{list ? <Orbit/> : <List/>}{list ? "图谱" : "列表"}</button>
      <button className="primary" disabled={!book.enabled} onClick={() => { report(""); edit({text:""}); }}><Plus/>记一件事</button>
    </div>
    <div className="pm-body">
      <div className="pm-plot">
        {visible.length === 0 ? <div className="pm-empty">
          <Orbit /><b>{query ? "没有匹配的记忆" : "还没有共同的回忆"}</b>
          <span>{query ? "换个关键词试试。" : "陪伴时说「记住，我们管这关叫叹气坡」，或点「记一件事」。"}</span>
        </div> : list ? <div className="pm-list">{visible.map(m => <button key={m.id}
          aria-pressed={active.id === m.id} onClick={() => choose(m.id)}>
          <i style={{background:colors[m.kind]}}/>{m.text}<small>{day(m.at)}</small>
        </button>)}</div> : <Graph items={visible} current={active.id} select={choose}/>}
        <div className="pm-key">{kinds.map(k => <span key={k}><i style={{background:colors[k]}}/>{k}</span>)}
          <span>圆点越大，记忆越重要</span></div>
      </div>
      <section className="pm-inspect">
        <div className="pm-flavor"><small>相处风格</small><b>{tone}</b><p>{tones[tone]}</p></div>
        {draft ? <>
          <b>{draft.id ? "纠正记忆" : "想让桌宠记住什么？"}</b>
          <textarea autoFocus aria-label="记忆内容" rows={4} maxLength={96} value={draft.text}
            onChange={e => edit({ ...draft, text:e.target.value })}/>
          {error && <small role="alert">{error}</small>}
          <div className="pm-actions"><button onClick={() => edit(undefined)}>取消</button>
            <button className="primary" disabled={!draft.text.trim() || !book.enabled} onClick={save}>保存记忆</button></div>
        </> : active ? <>
          <small>{active.kind} · {active.source} · {day(active.at)}</small>
          <p className="pm-text">{active.text}</p>
          {active.landmark && <small>场景线索 · {active.landmark.cue}</small>}
          <label className="pm-weight">重要度
            <select aria-label="重要度" value={active.importance} onChange={e => {
              const importance = Number(e.target.value);
              changeBook(b => ({ ...b, items: b.items.map(m => m.id === active.id ? { ...m, importance } : m) }));
            }}>
              {Array.from({length:10}, (_,i) => <option key={i} value={i+1}>{i+1} / 10</option>)}
            </select><small>记过 {active.mentions} 次</small></label>
          <div className="pm-actions">
            {active.kind !== "风格" && <button disabled={!book.enabled} onClick={() => edit({ id:active.id, text:active.text })}><Pencil/>纠正</button>}
            <button onClick={() => erase(active)}><Trash2/>忘掉</button>
          </div>
          <b>相关记忆 · {neighbors.length}</b>
          {neighbors.length === 0 && <small>共同话题或搭话反馈会连成线。</small>}
          {neighbors.map(l => {
            const other = book.items.find(m => m.id === (active.id === l.a ? l.b : l.a))!;
            return <button className="pm-related" key={other.id}
              onClick={() => { search(""); choose(other.id); }}><small>{l.reason}</small>{other.text}</button>;
          })}
        </> : <p>说「以后冷幽默一点」，或者在搭话气泡下直接反馈。相处越久，语气越贴近你的习惯。</p>}
      </section>
    </div>
    <footer>
      <small>{!available ? "记忆不可用，请重新打开知时核对。" :
        (native ? "本机加密 · " + status : "仅本次预览") + " · 最多 " + limit + " 条，满时优先替换重要度低的旧记忆。暂停后停用长期记忆，已发出的内容无法撤回。"}</small>
      <button disabled={!book.items.length} onClick={() => erase()}>清空记忆</button>
    </footer>
  </dialog>;
}
