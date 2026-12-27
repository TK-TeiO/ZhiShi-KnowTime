import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Globe, MessageCircle, ExternalLink, RotateCw, House, Maximize2,
  Minimize2, Minus, Plus, X, LoaderCircle, ShieldCheck,
} from "lucide-react";
import { call, native } from "./model";
import { siteFrame, siteQueue } from "./officialLayout";
import "./official.css";

const site = siteQueue((action, frame, zoom) =>
  call<string>("official", { action, frame, zoom }),
);
const warning = "官网视图暂时无法使用。请重试，或在系统浏览器中打开 ChatGPT。";
const blocked: Record<string, string> = {
  link: "此链接不在官网范围内，请在系统浏览器访问。",
  popup: "此操作需要新窗口，请在系统浏览器中继续。",
  download: "请在系统浏览器中下载官网文件。",
};

type Props = {
  basket: React.ReactNode;
  web: boolean;
  change: (web: boolean) => void;
  wide: boolean;
  expand: (wide: boolean) => void;
  busy: boolean;
};

export function AnswerModes({ basket, web, change, wide, expand, busy }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100);
  const [host, setHost] = useState("");
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState("");
  const [attempt, retry] = useState(0);
  const [hint, setHint] = useState("");
  const [loading, setLoading] = useState(false);
  const [outside, setOutside] = useState(false);
  const [dismissGoogle, setDismissGoogle] = useState(false);

  useEffect(() => {
    if (!native) return;
    let active = true;
    const listeners = [
      listen<[string, boolean]>("official-page", ({ payload }) => {
        if (!active) return;
        setHost(payload[0]);
        setLoading(payload[1]);
        setOutside(false);
      }),
      listen<string>("official-blocked", ({ payload }) => {
        if (active) setHint(blocked[payload] ?? blocked.link);
      }),
    ];
    return () => {
      active = false;
      for (const listener of listeners) void listener.then((off) => off()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!loading || !web) return;
    const timer = window.setTimeout(() => {
      setLoading(false);
      setHint("加载时间较长，可以刷新，或用系统浏览器打开官网。");
    }, 25000);
    return () => clearTimeout(timer);
  }, [loading, web]);

  const zoomRef = useRef(zoom);
  const measure = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    zoomRef.current = zoom;
    measure.current();
  }, [zoom, wide]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!web || !el || !native || problem) return;
    let active = true;
    let previous = "";
    setOpening(true);
    const sync = () => {
      if (!active) return;
      const covered = document.hidden || document.querySelector("dialog[open], .shade");
      const frame = covered
        ? undefined
        : siteFrame(el.getBoundingClientRect(), innerWidth, innerHeight, devicePixelRatio);
      const key = frame ? frame.join(",") + "/" + zoomRef.current : "hidden";
      if (key === previous) return;
      previous = key;
      void site.layout(frame, zoomRef.current, (domain) => {
        if (!active) return;
        setHost(domain);
        setOpening(false);
      }).catch(() => { if (active) setProblem(warning); });
    };
    measure.current = sync;
    const size = new ResizeObserver(sync);
    size.observe(el);
    // A native child sits above HTML. Hide it before local dialogs can be used.
    const overlays = new MutationObserver(sync);
    overlays.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["open"],
    });
    // Moving between monitors can change DPR without changing the CSS box.
    let density: MediaQueryList;
    const watchDensity = () => {
      density = matchMedia("(resolution: " + devicePixelRatio + "dppx)");
      density.addEventListener("change", watchDensity, { once: true });
      sync();
    };
    watchDensity();
    window.addEventListener("resize", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      active = false;
      measure.current = () => {};
      density.removeEventListener("change", watchDensity);
      size.disconnect();
      overlays.disconnect();
      window.removeEventListener("resize", sync);
      document.removeEventListener("visibilitychange", sync);
      void site.layout(undefined, 100, () => {}).catch(() => {});
    };
  }, [web, attempt, problem]);

  async function external() {
    try {
      if (native) await call("official", { action: "external" });
      else window.open("https://chatgpt.com/", "_blank", "noopener,noreferrer");
      setOutside(true);
      setHint("已请求用系统浏览器打开 ChatGPT 首页，登录状态相互独立。");
    } catch {
      setHint("无法启动浏览器，请手动打开 https://chatgpt.com/");
    }
  }
  function visit(action: "home" | "reload") {
    setHint("");
    setOutside(false);
    if (problem) {
      setProblem("");
      retry(n => n + 1);
      return;
    }
    void site.visit(action).catch(() => setProblem(warning));
  }
  const loginHelp = host === "accounts.google.com" && !dismissGoogle && !problem
    ? "若 Google 要求另开窗口获取验证码，请保留此页，在常用浏览器按 Google 提示操作，再回到此页填写。"
    : "";
  const wait = native && !problem && (opening || loading);
  return (
    <>
      <div className="qa-bar">
        <div className="qa-modes" role="group" aria-label="问答方式">
          <button aria-pressed={web} onClick={() => change(true)}>
            <Globe /> 官方网页
          </button>
          <button aria-pressed={!web} onClick={() => change(false)}>
            <MessageCircle /> 内置问答
            {busy && <i aria-label="内置问答正在生成" title="内置问答正在生成" />}
          </button>
        </div>
        {!web && <div className="spacer" />}
        {basket}
        {web && (
          <>
            <div className="qa-host" title="登录和对话由官网管理，与内置问答相互独立">
              {wait ? <LoaderCircle className="qa-spin" /> : <ShieldCheck />}
              <b>ChatGPT</b>
              <span>{host || (problem ? "连接失败" : "chatgpt.com")}</span>
            </div>
            <div className="spacer" />
            {native && (
              <>
                <button title="回到 ChatGPT 首页" aria-label="官网首页" disabled={!!problem || opening}
                  onClick={() => visit("home")}><House /></button>
                <button title="刷新官网" aria-label="刷新官网" disabled={opening && !problem}
                  onClick={() => visit("reload")}><RotateCw /></button>
                <div className="qa-zoom" role="group" aria-label="网页缩放">
                  <button title="缩小网页" aria-label="缩小网页" disabled={zoom <= 60}
                    onClick={() => setZoom(n => Math.max(60, n - 10))}><Minus /></button>
                  <button title="恢复原始大小" onClick={() => setZoom(100)}>{zoom}%</button>
                  <button title="放大网页" aria-label="放大网页" disabled={zoom >= 150}
                    onClick={() => setZoom(n => Math.min(150, n + 10))}><Plus /></button>
                </div>
              </>
            )}
            <button title="用系统浏览器打开 ChatGPT 首页" aria-label="用系统浏览器打开官网"
              onClick={external}><ExternalLink /><span className="qa-external">{outside ? "已外部打开" : "浏览器打开"}</span></button>
            {native && (
              <button title={wide ? "恢复主导航" : "收起主导航，扩大网页区域"}
                aria-label={wide ? "恢复主导航" : "扩大网页区域"} aria-pressed={wide}
                onClick={() => expand(!wide)}>{wide ? <Minimize2 /> : <Maximize2 />}</button>
            )}
          </>
        )}
      </div>
      {web && (hint || loginHelp) && (
        <div className="qa-hint" role="status">
          {hint || loginHelp}
          <button onClick={() => hint ? setHint("") : setDismissGoogle(true)}
            aria-label="关闭网页提示"><X /></button>
        </div>
      )}
      {web && (
        <div ref={area} className="qa-surface">
          {(!native || problem) ? (
            <div className="qa-fallback">
              <Globe />
              <h2>ChatGPT 官网</h2>
              <p>{problem || "在 Windows 版知时中可直接使用官网。当前预览请在浏览器中打开。"}</p>
              <div>
                {native && <button onClick={() => visit("reload")}><RotateCw /> 重试</button>}
                <button className="primary" onClick={external}><ExternalLink /> 浏览器打开</button>
                <button onClick={() => change(false)}>使用内置问答</button>
              </div>
            </div>
          ) : opening && <span role="status"><LoaderCircle className="qa-spin" /> 正在打开 ChatGPT 官网…</span>}
        </div>
      )}
    </>
  );
}
