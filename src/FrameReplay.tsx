import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Film, Maximize2, Pause, Play, RotateCcw, X } from "lucide-react";
import type { StudyPage } from "./studyPages";

type Frame = { p: StudyPage; i: number };

// Only consecutive screenshots explicitly marked as a demo become a sequence.
// The images remain individual original pages, with no second copy in storage.
export function FrameReplay({ frames, jump }: { frames: Frame[]; jump: (i: number) => void }) {
  const [index, setIndex] = useState(0);
  const [playing, play] = useState(false);
  const [large, enlarge] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const pos = Math.min(index, frames.length - 1);
  const last = frames.length - 1;
  const { p, i } = frames[pos];

  function seek(n: number) {
    play(false);
    setIndex(n);
  }
  useEffect(() => {
    if (!playing) return;
    if (pos === last) { play(false); return; }
    const timer = setTimeout(() => setIndex(pos + 1), 2400);
    return () => clearTimeout(timer);
  }, [playing, pos, last]);
  useEffect(() => {
    if (large) dialog.current?.showModal();
  }, [large]);
  const view = <div className="ef-view">
    <div className="ef-head">
      <Film/><strong>画面回放</strong>
      <small title="离线回放已保存的截图，互动操作请回到原页">截图回放 · {pos + 1} / {frames.length}</small>
      {large ? <button aria-label="关闭放大" onClick={() => dialog.current?.close()}><X/></button>
        : <button aria-label="放大画面" onClick={() => enlarge(true)}><Maximize2/></button>}
    </div>
    <div className="ef-stage">
      <img src={p.picture} alt={"演示画面 " + (pos + 1)}/>
    </div>
    <div className="ef-controls">
      <button aria-label="上一帧" disabled={!pos} onClick={() => seek(pos - 1)}><ChevronLeft/></button>
      <button className="primary" aria-label={playing ? "暂停回放" : "播放画面"}
        onClick={() => { if (pos === last) setIndex(0); play(!playing); }}>
        {playing ? <Pause/> : pos === last ? <RotateCcw/> : <Play/>}
      </button>
      <button aria-label="下一帧" disabled={pos === last} onClick={() => seek(pos + 1)}><ChevronRight/></button>
      <input aria-label="画面进度" type="range" min={0} max={last} value={pos}
        onChange={e => seek(Number(e.target.value))}/>
      <button onClick={() => { dialog.current?.close(); jump(i); }}>查看原图</button>
    </div>
    <div className="ef-caption" aria-live="polite">
      {p.excerpt?.comment || (p.answer === "见原图" ? "第 " + (pos + 1) + " 张截图" : p.answer)}
    </div>
  </div>;
  return <div className="ef-player">
    {!large && view}
    <dialog className="ef-dialog" ref={dialog} onClose={() => { play(false); enlarge(false); }}>
      {large && view}
    </dialog>
  </div>;
}
