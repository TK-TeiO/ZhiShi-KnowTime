import { useEffect, useRef, useState } from "react";
import { RotateCcw, Code2, Square, ShieldCheck } from "lucide-react";
import { mirror } from "./programView";
import { fitProgram } from "./programFit";
import "./program.css";
import { dependencies, libraries } from "./offlineLibraries.ts";
import { offlineHint } from "./programFormat";
import {
  captureAction, readProgramSnapshot, recordProgram, replayTick,
  type CaptureProblem, type ProgramSnapshot,
} from "./programReplay";
import threeLicense from "../node_modules/three/LICENSE?raw";
import chartLicense from "../node_modules/chart.js/LICENSE.md?raw";
import colorLicense from "../node_modules/@kurkle/color/LICENSE.md?raw";
import matterLicense from "../node_modules/matter-js/LICENSE?raw";

const licenses = {three: threeLicense, orbit: "", chart: chartLicense + "\n" + colorLicense, matter: matterLicense};

type Progress = "idle" | "restoring" | "restored" | "paused" | "fallback" | CaptureProblem;
type Playback = {
  saved?: ProgramSnapshot;
  publish?: (value?: ProgramSnapshot) => void;
  report: (p: Progress) => void;
  fallback: () => void;
  resume: { current: () => void };
};
const notices: Record<Progress, string> = {
  idle: "",
  restoring: "正在恢复演示…",
  restored: "已恢复保存时的操作",
  paused: "已恢复，动画已暂停",
  fallback: "无法恢复上次操作，已从头运行。",
  private: "为保护隐私，手填内容和本次进度不随笔记保存。演示仍可重开。",
  gesture: "暂不支持保存这次手势，重开笔记将从头演示。",
  limit: "操作记录超出上限，重开笔记将从头演示。",
};

// This document is constant. Even CSS and attributes pass through the
// mirror; the script itself only ever reaches QuickJS in the worker.
const shell =
  "<!doctype html><html lang=\"zh\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data:; base-uri 'none'; form-action 'none'; connect-src 'none'\"><style>*{box-sizing:border-box}body{display:flow-root;margin:0;font:14px/1.55 system-ui,sans-serif;overflow-wrap:anywhere;color:#23304a}html[data-theme=dark] body{color:#e7ecf5}button,input,select{font:inherit;accent-color:#3273df}button,input[type=range],select{cursor:pointer}canvas{display:inline-block;vertical-align:middle;user-select:none;-webkit-user-drag:none}canvas,svg{max-width:100%}button:disabled{cursor:default}</style><style></style></head><body></body></html>";

function connect(
  frame: HTMLIFrameElement,
  html: string,
  state: (s: string) => void,
  onScale: (percent: number) => void,
  onModeChange: () => void,
  playback: Playback,
  scene?:typeof import("./sceneView.ts").createScene,
) {
  const doc = frame.contentDocument!;
  const fit = fitProgram(frame, onScale, onModeChange);
  const view = mirror(doc, doc.querySelectorAll("style")[1],scene);
  const theme =
    getComputedStyle(frame).colorScheme === "dark" ? "dark" : "light";
  doc.documentElement.dataset.theme = theme;
  doc.documentElement.style.colorScheme = theme;
  let worker: Worker | undefined,
    closed = false,
    busy = false,
    visible = false,
    measure = true;
  let clock = 0,
    last = 0,
    timer = 0,
    guard = 0;
  const events: unknown[] = [];
  // Older replies must not move a slider or undo a newer selection
  // while that input is waiting to be sent to the worker.
  const pendingControls = new Set<Element>();
  const { saved, publish, report } = playback;
  const seed = saved?.seed ?? (Math.floor(Math.random() * 0xffffffff) + 1);
  const journal = publish && recordProgram(seed, saved, publish, report);
  let restoring = !!saved, paused = false, active = false, next = 0, deadline = 0;
  playback.resume.current = () => {
    if (!paused || closed) return;
    paused = false;
    report("idle");
    schedule();
  };
  function finish() {
    closed = true;
    clearTimeout(timer);
    clearTimeout(guard);
    worker?.terminate();
    view.dispose();
    life.abort();
    scroll.disconnect();
    resize.disconnect();
    fit.dispose();
  }
  function failed() {
    if (closed) return;
    finish();
    onScale(100);
    if (restoring) {
      playback.fallback();
      return;
    }
    publish?.(undefined);
    report("idle");
    state("error");
  }
  function schedule(ms = 0) {
    if (closed || !visible || busy || paused) return;
    clearTimeout(timer);
    timer = window.setTimeout(
      tick,
      Math.max(0, last + 16 - performance.now(), Math.min(ms, 60000)),
    );
  }
  function virtualTime(now: number) {
    return clock + (last ? Math.max(0, now - last) : 0);
  }
  function tick() {
    if (closed || busy || !visible || paused) return;
    busy = true;
    try {
      const starting = !worker;
      if (!worker) {
        worker = new Worker(new URL("./programWorker.ts", import.meta.url), {
          type: "module",
        });
        worker.onerror = failed;
        worker.onmessageerror = failed;
        worker.onmessage = ({ data }) => {
          clearTimeout(guard);
          busy = false;
          if (closed) return;
          try {
            const wake = view.render(data, pendingControls);
            active = wake >= 0;
            if (restoring && saved) {
              // Let the worker advance one recorded step per reply. The guest
              // and its watchdog keep the same per-step budgets as live play.
              if (!deadline) deadline = performance.now() + 4000;
              if (performance.now() > deadline) throw Error("replay timeout");
              if (next < saved.ticks.length) {
                tick();
                return;
              }
              restoring = false;
              paused = active;
              state("ready");
              fit.rendered();
              report(paused ? "paused" : "restored");
              return;
            }
            state("ready");
            fit.rendered();
            if (!last) last = performance.now();
            if (events.length || measure) schedule();
            else if (wake >= 0) schedule(Math.max(24, wake));
          } catch {
            failed();
          }
        };
      }
      const width = frame.clientWidth;
      if (starting) {
        worker.postMessage({ html, theme, width, time: 0, seed });
      } else {
        const boxes = measure ? view.boxes() : undefined;
        if (restoring && saved) {
          const packet = replayTick(saved.ticks[next++], view.element);
          clock = packet.time;
          worker.postMessage({ ...packet, boxes, width });
        } else {
          const now = performance.now();
          clock = virtualTime(now);
          last = now;
          const time = Math.round(clock);
          journal?.frame(time, active);
          worker.postMessage({ width, time, events: events.splice(0), boxes });
          pendingControls.clear();
        }
      }
      measure = starting;
      guard = window.setTimeout(failed, starting ? 6500 : 1600);
    } catch {
      failed();
    }
  }
  function input(ev: Event) {
    if (closed || restoring || !ev.target) return;
    const el = ev.target as HTMLInputElement;
    const id = el === doc.body ? 0 : view.id(el);
    if (id === undefined) return;
    const p = ev as PointerEvent;
    if (paused) {
      if (!["click", "input", "change", "pointerdown", "keydown"].includes(ev.type)) return;
      playback.resume.current();
    }
    if (journal) {
      const action = captureAction(id, el, ev.type, p.buttons);
      // Even a full event batch must invalidate a partial or private replay.
      if (action) journal.accept(events.length >= 48 && Array.isArray(action) ? "limit" : action,
        Math.round(virtualTime(performance.now())));
    }
    if (events.length >= 48) return;
    if (scene && el.localName === "canvas" && p.type === "pointerdown") {
      if (p.isTrusted) el.setPointerCapture(p.pointerId);
      ev.preventDefault();
    }
    const detail = {
      clientX: p.clientX,
      clientY: p.clientY,
      offsetX: p.offsetX,
      offsetY: p.offsetY,
      buttons: p.buttons, button: p.button, pageX: p.pageX, pageY: p.pageY,
      pointerType: p.pointerType, ctrlKey: p.ctrlKey, shiftKey: p.shiftKey, metaKey: p.metaKey,
      deltaY:(ev as WheelEvent).deltaY, deltaMode:(ev as WheelEvent).deltaMode,
      pointerId: p.pointerId,
      key: (ev as KeyboardEvent).key,
    };
    if (
      (p.type === "pointermove" || p.type === "mousemove") &&
      events.length > 8
    )
      return;
    const range = el.localName === "input" && el.type === "range";
    const select = el.localName === "select";
    const toggle = el.localName === "input" && (el.type === "radio" || el.type === "checkbox");
    const edited = ev.type === "input" || ev.type === "change" || ev.type === "click";
    if (edited && (range || select || toggle)) pendingControls.add(el);
    events.push({
      name: ev.type,
      id,
      detail,
      value: el.localName === "input" && !toggle && (!range || edited) ? el.value.slice(0, 1600) : undefined,
      selectedIndex: select && edited ? (el as unknown as HTMLSelectElement).selectedIndex : undefined,
      checked: toggle && edited ? el.checked : undefined,
    });
    if (ev.type === "click" || ev.type === "keyup") fit.interact();
    if (ev.type === "pointerdown") measure = true;
    schedule();
  }
  const life = new AbortController();
  // Wheel events stop at the demo document boundary. Forward reading gestures
  // only while this isolated preview is hosted inside a canvas card.
  if(!scene)doc.addEventListener("wheel",event=>{
    const card=frame.closest(".fb-original,.sm-expanded");
    if(!card||event.defaultPrevented||!event.isTrusted)return;
    let el=event.target as HTMLElement|null;
    for(;el&&el!==doc.body;el=el.parentElement){
      if(el.matches?.("select,input,textarea"))return;
      if(el.scrollHeight>el.clientHeight&&/^(auto|scroll)$/.test(getComputedStyle(el).overflowY)&&
        (event.deltaY<0?el.scrollTop>0:el.scrollTop+el.clientHeight<el.scrollHeight-1))return;
    }
    const reader=card.querySelector<HTMLElement>(".fb-source");
    if(!reader)return;
    if(card.matches(".fb-original[data-expanded=false]")&&!event.ctrlKey&&!event.metaKey){
      event.preventDefault();
      const unit=event.deltaMode===1?18:event.deltaMode===2?reader.clientHeight:1;
      reader.scrollBy(event.deltaX*unit,event.deltaY*unit);
      return;
    }
    const r=frame.getBoundingClientRect();
    const handled=!frame.dispatchEvent(new WheelEvent("wheel",{
      bubbles:true,cancelable:true,deltaY:event.deltaY,deltaX:event.deltaX,deltaMode:event.deltaMode,
      clientX:r.left+event.clientX*r.width/Math.max(1,frame.offsetWidth),
      clientY:r.top+event.clientY*r.height/Math.max(1,frame.offsetHeight),
      ctrlKey:event.ctrlKey,metaKey:event.metaKey,shiftKey:event.shiftKey
    }));
    if(handled)event.preventDefault();
  },{passive:false,signal:life.signal});
  if(scene)doc.addEventListener("wheel",input,{capture:true,passive:true,signal:life.signal});
  for (const name of "click input change pointerdown pointerup pointermove pointercancel mousemove mousedown mouseup keydown keyup".split(
    " ",
  ))
    doc.addEventListener(name, input, { capture: true, signal: life.signal });
  const scroll = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    last = 0;
    if (visible) schedule();
    else clearTimeout(timer);
  });
  scroll.observe(frame);
  let width = 0;
  const resize = new ResizeObserver(() => {
    if (width !== frame.clientWidth) {
      width = frame.clientWidth;
      measure = true;
      schedule();
    }
  });
  resize.observe(frame);
  return finish;
}
function Preview({
  html,
  onScale,
  onModeChange,
  playback,
}: {
  html: string;
  onScale: (percent: number) => void;
  onModeChange: () => void;
  playback: Playback;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [status, set] = useState("loading");
  const dispose = useRef<() => void>(() => {});
  useEffect(() => () => dispose.current(), []);
  return (
    <>
      {status === "loading" && (
        <div role="status" className="program-message">
          正在准备交互演示…
        </div>
      )}
      {status === "error" && (
        <div role="status" className="program-message">
          演示运行失败。可点「查看源码」检查外部依赖，简化计算或改用本机组件后重试。
        </div>
      )}
      {status !== "error" && (
        <div className="program-stage">
          <iframe
            title="交互演示"
            ref={frame}
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
            srcDoc={shell}
            height="120"
            onLoad={async () => {
              dispose.current();
              const target=frame.current;
              try {
                const scene=dependencies(html).includes("three")?(await import("./sceneView.ts")).createScene:undefined;
                if(!target||target!==frame.current)return;
                dispose.current = connect(
                  frame.current!,
                  html,
                  set,
                  onScale,
                  onModeChange,
                  playback,
                  scene,
                );
              } catch {
                set("error");
              }
            }}
          />
        </div>
      )}
    </>
  );
}
export function ProgramCard({ html, saved, onSnapshot }: {
  html: string;
  saved?: ProgramSnapshot;
  onSnapshot?: (value: ProgramSnapshot | undefined) => void;
}) {
  const [baseline] = useState(() => readProgramSnapshot(saved));
  const [run, restart] = useState({ generation: 1, saved: baseline });
  const { generation } = run;
  const [progress, report] = useState<Progress>(baseline ? "restoring" : "idle");
  const resume = useRef(() => {});
  const sink = useRef(onSnapshot);
  sink.current = onSnapshot;
  function begin(snapshot?: ProgramSnapshot, failed = false) {
    sink.current?.(snapshot);
    report(failed ? "fallback" : snapshot ? "restoring" : "idle");
    restart(previous => ({ generation: previous.generation + 1, saved: snapshot }));
  }
  const [code, toggle] = useState(false);
  const bundled = dependencies(html);
  const hint=offlineHint(html);
  const [scale, setScale] = useState(100);
  const [original, setOriginal] = useState(false);
  return (
    <div className="program-card" data-original={original && scale < 100}>
      {hint&&<p className="ns-hint" data-search-ignore>{hint}</p>}
      {generation !== 0 ? (
        <Preview
          key={generation}
          html={html}
          onScale={setScale}
          onModeChange={() => setOriginal(false)}
          playback={{
            saved: run.saved,
            publish: onSnapshot ? value => sink.current?.(value) : undefined,
            report, resume, fallback: () => begin(undefined, true),
          }}
        />
      ) : (
        <div className="program-message">演示已停止</div>
      )}
      {generation !== 0 && progress !== "idle" && (
        <div className="program-progress" data-search-ignore role="status">
          {notices[progress]}
          {progress === "paused" && <button type="button" onClick={() => resume.current()}>继续演示</button>}
        </div>
      )}
      <div className="program-actions" data-search-ignore>
        <span>
          <ShieldCheck />
          本机隔离运行{bundled.map(k => " · " + libraries[k])}
        </span>
        {generation !== 0 && scale < 100 && (
          <button
            type="button"
            className="program-scale"
            title={original ? "缩放到一屏内" : "按原始大小查看，允许滚动"}
            onClick={() => setOriginal(!original)}
          >
            {original ? "适应窗口" : scale + "% · 原大"}
          </button>
        )}
        {generation !== 0 && (
          <button type="button" onClick={() => restart({generation: 0, saved: undefined})}>
            <Square />
            停止
          </button>
        )}
        {baseline && <button type="button" onClick={() => begin(baseline)}>回到保存时</button>}
        <button type="button" onClick={() => begin()} title="从头运行演示">
          <RotateCcw />
          重新运行
        </button>
        <button
          type="button"
          aria-expanded={code}
          onClick={() => toggle(!code)}
        >
          <Code2 />
          {code ? "收起源码" : "查看源码"}
        </button>
      </div>
      {code && <pre data-search-ignore>{html}</pre>}
      {code && bundled.length > 0 && <details data-search-ignore>
        <summary>离线组件与开源许可</summary>
        {bundled.map(k => licenses[k] && <pre key={k}>{libraries[k]}{"\n"}{licenses[k]}</pre>)}
      </details>}
    </div>
  );
}
