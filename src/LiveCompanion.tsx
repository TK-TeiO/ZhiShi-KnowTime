import {bindCaptureHistory,gameClock} from "./sharedMemory";
import {voiceRoutes} from "./voiceRoutes";
import {customService} from "./customServices";
import type { VoiceUpdate } from "./liveVoice";
import { VoiceDevice, VoiceSettings } from "./VoiceSettings";
import { Dictation } from "./Dictation";
import { useState, useRef, useEffect, useLayoutEffect, memo } from "react";
import {
  MonitorPlay,
  Settings,
  AudioLines,
  Mic,
  Video,
  Send,
  Square,
  X,
  History,
  Radio,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { call, native, type Data } from "./model";
import { CaptureSession, captureMessage } from "./liveCapture";
import { timeLabel, previewDeadline } from "./liveMemory";
import type { Clip, LiveSummary } from "./liveMemory";
import type { LiveProvider } from "./liveProvider";
import { beginPetSession, rateComment, usePetMemory, prepareRecall } from "./petStore";
import { MemoryControl } from "./PetMemoryPanel";
import {scenes,sceneQuestion,segmentRange,type Scene,type SegmentAnswer} from "./liveScenes";
import {LiveNotebook,type SaveLiveNote} from "./LiveNotebook";
import {ReplyOptions,SessionPanel} from "./LiveOptions";
import type {VoiceChoice} from "./liveSpeaker";
import type {SessionHistory} from "./liveSession";
import "./live.css";

const topic = "zhishi-companion-panel";
type Sheet = Awaited<ReturnType<CaptureSession["sheet"]>>;

async function focusMainWindow() {
  if (native) {
    try {
      const win = getCurrentWindow();
      if (await win.isMinimized()) await win.unminimize();
      await win.setFocus();
      return;
    } catch {
      // 窗口管理不可用时，仍可在当前网页打开面板。
    }
  }
  window.focus();
}

export function usePetSpeech() {
  const [voice, set] = useState<VoiceUpdate>();
  useEffect(() => {
    const ch = new BroadcastChannel(topic);
    ch.onmessage = (e) => {
      if (e.data?.type === "voice") set(e.data.voice);
    };
    ch.postMessage("voice-status");
    return () => ch.close();
  }, []);
  return voice;
}

export function PetSpeech({ voice }: { voice: VoiceUpdate }) {
  const state = voice.stage;
  const canInterrupt = voice.speaking || state === "thinking" || state === "decoding";
  const action = canInterrupt ? "打断" : state === "paused" ? "继续对话" : "暂停对话";
  const labels = {
    replay: "回放中", thinking: "正在想…", listening: "正在听…", paused: "已暂停",
    error: "语音提示", decoding: "正在识别", answer: "伙伴", ready: "语音对话",
  };
  const [compact, setCompact] = useState(false);
  const [long, setLong] = useState(false);
  const [rated, setRated] = useState("");
  function rate(liked: boolean) {
    if (!voice.memory) return;
    const ch = new BroadcastChannel(topic);
    ch.postMessage({ type: "rate", id: voice.memory, liked });
    ch.close();
    setRated(voice.memory);
  }
  const content = useRef<HTMLSpanElement>(null);
  const body = state === "thinking" && voice.heard
    ? "你说「" + voice.heard + "」"
    : state === "listening" && !voice.heard ? "说完后停顿一下就好。" : voice.text;
  useLayoutEffect(() => {
    const text = content.current!;
    text.parentElement!.scrollTop = 0;
    const measure = () => setLong(text.offsetHeight > 42);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(text);
    return () => observer.disconnect();
  }, [body]);
  function send(quiet = false) {
    const channel = new BroadcastChannel(topic);
    channel.postMessage(
      quiet ? "quiet" : canInterrupt ? "skip-turn" : state === "paused" ? "resume-voice" : "pause-voice",
    );
    channel.close();
  }
  return (
    <div className={"pet-speech stage-" + state} role="status">
      <div>
        <b>{voice.proactive ? "聊一句" : labels[state]}</b>
        {long && (
          <button aria-expanded={!compact} onClick={() => setCompact(!compact)}>
            {compact ? "展开" : "缩小"}
          </button>
        )}
        {voice.proactive && <button title="关闭主动搭话并记住选择" onClick={() => send(true)}>先安静</button>}
        {state !== "replay" && (!voice.manual || voice.speaking) && <button onClick={() => send()}>{action}</button>}
      </div>
      <span className="speech-scroll" data-compact={long && compact}>
        <span ref={content}>{body}</span>
      </span>
      {voice.memory && voice.memory !== rated && (
        <div className="pet-rate">
          <button onClick={() => rate(true)}>这句对味</button>
          <button onClick={() => rate(false)}>轻点吐槽</button>
        </div>
      )}
    </div>
  );
}
type CaptureMode = "idle" | "starting" | "screen" | "voice" | "both";
const captureTitles = {
  idle: "看屏幕",
  starting: "授权中",
  screen: "共享中",
  voice: "语音中",
  both: "画面和语音",
};
export function LivePetButton({ text }: { text?: string }) {
  const [mode, setMode] = useState<CaptureMode>("idle");
  const bus = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    const ch = (bus.current = new BroadcastChannel(topic));
    ch.onmessage = (e) => {
      if (e.data?.type === "capture") setMode(e.data.mode);
    };
    ch.postMessage("status");
    return () => ch.close();
  }, []);
  const on = mode !== "idle";
  if (!text) {
    if (!on) return null;
    const label =
      mode === "starting"
        ? "取消授权"
        : mode === "voice"
          ? "停止麦克风并清空临时缓存"
          : "停止共享并清空临时缓存";
    return (
      <button
        className="live-on pet-end-live"
        aria-label={label}
        title={label}
        onClick={() => bus.current?.postMessage("end-session")}
      >
        <Square fill="currentColor" />
        {mode === "starting" ? "取消" : mode === "voice" ? "关麦" : "停止共享"}
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className={on ? "live-on" : ""}
      title={on ? "管理实时陪伴" : "打开实时陪伴"}
      onClick={() => bus.current?.postMessage("show")}
    >
      {on ? captureTitles[mode] : text}
    </button>
  );
}

function Replay({ clip, back }: { clip: Clip; back: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = video.current!,
      url = URL.createObjectURL(clip.blob);
    el.src = url;
    void el.play().catch(() => {});
    return () => {
      el.pause();
      el.removeAttribute("src");
      el.load();
      URL.revokeObjectURL(url);
    };
  }, [clip]);
  return (
    <div className="live-replay">
      <video
        ref={video}
        controls
        controlsList="nodownload"
        playsInline
        disablePictureInPicture
      />
      <button onClick={back}>
        <Radio />
        回到实时
      </button>
    </div>
  );
}

export const LiveCompanion = memo(function LiveCompanion({
  wake,
  saveNote,
  petOpen,
  choices,
  remember,
  service,
  configure,
  onActive,
}: {
  saveNote:SaveLiveNote;
  wake: () => void;
  petOpen: boolean;
  choices: Data["liveChoices"];
  remember: (choice: NonNullable<Data["liveChoices"]>) => void;
  service: LiveProvider;
  configure: () => void;
  onActive: (value: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    video = useRef<HTMLVideoElement>(null);
  const session = useRef<CaptureSession | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const currentService = useRef(service);
  currentService.current = service;
  const localAsr=voiceRoutes().live??"local";
  const localProfile=customService(localAsr,"asr");
  const [keyState, setKeyState] = useState("");
  const selected = session.current?.service ?? service;
  const issue =
    selected.issue || (selected.kind === "deepseek" ? keyState : "");
  // Only preferences are saved. Capture still requires Start and a new source.
  const shared = choices?.shared === true;
  const mic = choices?.mic === true;
  const mode = choices?.observeOnly ? "silent" : choices?.proactive ? "talk" : "off";
  const [waiting, wait] = useState(false),
    [summary, update] = useState<LiveSummary | null>(null);
  const [clip, replay] = useState<Clip>(),
    [error, report] = useState("");
  const [seconds, range] = useState(15),
    [question, write] = useState("刚才发生了什么？");
  const [sheet, preview] = useState<Sheet & { expires: number;turn?:ReturnType<SessionHistory["begin"]> }>(),
    [answer, reply] = useState<SegmentAnswer>(),
    [busy, work] = useState(false);
  const [making, prepare] = useState(false);
  const responseView=useRef<HTMLDivElement>(null);
  const pasted=useRef(false);
  const [scene,chooseScene]=useState<Scene>("自由提问");
  const inputs=useRef<Partial<Record<Scene,string>>>({});
  const pending=useRef<AbortController|null>(null);
  const segment=scene!=="自由提问"&&!summary?.voiceOnly;
  const noMaterial=segment&&sheet&&!sheet.image&&!sheet.captions?.trim()&&question.trim()===scenes[scene].question;
  useLayoutEffect(()=>{
    if(answer&&segment&&dialog.current?.open)responseView.current?.scrollIntoView({block:"nearest"});
  },[answer,segment]);
  function switchScene(next:Scene){
    if(busy||scene===next)return;
    inputs.current[scene]=question;
    discardPreview();reply(undefined);report("");
    chooseScene(next);write(inputs.current[next]??scenes[next].question);
  }
  function cancelRequest(){
    const controller=pending.current;
    pending.current=null;
    controller?.abort();
    work(false);
  }
  const { book,epoch } = usePetMemory();
  const [choice,selectVoice]=useState<VoiceChoice>();
  const [speechStatus,setSpeechStatus]=useState("");
  const [keepSession,keep]=useState(true);
  const [panelOpen,setPanelOpen]=useState(false);
  const [useTerms,allowTerms]=useState(true);
  const [,refreshHistory]=useState(0);
  const historyOn=keepSession&&book.enabled;
  useEffect(()=>{
    if(summary&&historyOn)bindCaptureHistory(session.current?.history);
    return ()=>bindCaptureHistory(undefined);
  },[!!summary,historyOn]);
  useEffect(()=>{
    if(!summary||summary.voiceOnly||scene!=="游戏复盘")return;
    gameClock.start=Date.now();
    return ()=>{gameClock.start=0;};
  },[!!summary,summary?.voiceOnly,scene]);
  function clearSession(){
    session.current?.terms.clear();
    session.current?.history.clear();
    if(pending.current && scene==="自由提问")cancelRequest();
    session.current?.speaker.stop();
    discardPreview();
    refreshHistory(n=>n+1);
  }
  useLayoutEffect(()=>{
    session.current?.history.setEnabled(historyOn);
    clearSession();
  },[epoch,historyOn]);
  const canWatch = selected.images && !issue && !summary?.voiceOnly;
  const proactive = mode === "talk" && canWatch;
  const silent = mode === "silent" && canWatch && book.enabled;
  const watching = proactive || silent;
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState("");
  const talk = summary && !summary.voiceOnly ? session.current?.talk : undefined;
  const manual = editing || making || !!sheet || busy;
  const memories = sheet && scene==="自由提问" ? prepareRecall(question) : undefined;
  useLayoutEffect(() => {
    if(!petOpen && currentVoice.current?.proactive)session.current?.speaker.stop();
    talk?.hold("pet", !petOpen);
    talk?.hold("manual", manual);
    talk?.enable(watching, silent);
  }, [talk, petOpen, manual, watching, silent]);
  const previewId = useRef(0);
  const playingClip = useRef<Clip | undefined>(undefined);
  const bus = useRef<BroadcastChannel | null>(null);
  const [voice, showVoice] = useState<VoiceUpdate>();
  const currentVoice = useRef<VoiceUpdate | undefined>(undefined);
  const captureMode = useRef<CaptureMode>("idle");
  function shareStatus(mode: CaptureMode) {
    captureMode.current = mode;
    bus.current?.postMessage({ type: "capture", mode });
  }
  function publish(next?: VoiceUpdate) {
    currentVoice.current = next;
    setComment(next?.proactive && next.manual ? next.text : "");
    showVoice(next?.manual ? undefined : next);
    bus.current?.postMessage({ type: "voice", voice: next });
  }
  function quiet() {
    chooseMode("off");
  }
  function chooseMode(next: "off" | "silent" | "talk") {
    if(currentVoice.current?.proactive)session.current?.speaker.stop();
    session.current?.talk.enable(false);
    remember({ proactive: next === "talk", observeOnly: next === "silent" });
    if (next !== "off" && session.current) wake();
    if (currentVoice.current?.proactive)
      publish(currentVoice.current.manual ? undefined :
        { stage: "ready", text: "已关闭主动搭话，麦克风对话仍开启。" });
  }
  // 图片解码可能晚于切换范围或重新打开面板。只接受当前选择的结果。
  function discardPreview() {
    previewId.current++;
    preview(undefined);
    prepare(false);
  }
  function play(next?: Clip) {
    discardPreview();
    playingClip.current = next;
    session.current?.playing(!!next);
    replay(next);
  }
  function showPanel() {
    const el = dialog.current;
    if (!el) return;
    void focusMainWindow();
    // 桌宠也能从另一个窗口发起请求。保留当前模态编辑，不让隐藏的非模态弹窗拦截入口。
    if (
      document.querySelector("dialog:modal") ||
      document.querySelector(".shade")?.getClientRects().length
    ) return;
    if (el.open) el.close();
    el.showModal();setPanelOpen(true);
    if (!session.current && currentService.current.kind === "deepseek") {
      setKeyState("正在检查服务…");
      void call<boolean>("provider_status", { scope: "chat", provider: "deepseek" })
        .then((ok) =>
          setKeyState(ok ? "" : "请先在「AI 服务中心 → 我的服务」连接选中的 DeepSeek 账户。"),
        )
        .catch(() => setKeyState("无法读取密钥，请在「AI 服务中心」中重新验证。"));
    }
  }
  function hide() {
    setEditing(false);
    play();
    if (!summary) end();
    dialog.current?.close();setPanelOpen(false);
  }
  function end(reason = "") {
    const old = session.current;
    session.current = null;
    onActive(false);
    old?.close();
    selectVoice(undefined);setSpeechStatus("");
    publish();
    shareStatus("idle");
    update(null);
    play();
    cancelRequest();
    reply(undefined);
    chooseScene("自由提问");inputs.current={};
    write(scenes.自由提问.question);
    wait(false);
    work(false);
    report(reason);
    setEditing(false);
  }
  useEffect(() => {
    const ch = (bus.current = new BroadcastChannel(topic));
    ch.onmessage = (e) => {
      if (e.data?.type === "rate" && typeof e.data.liked === "boolean" &&
          e.data.id === currentVoice.current?.memory)
        rateComment(e.data.id, e.data.liked);
      if (e.data === "voice-status")
        ch.postMessage({ type: "voice", voice: currentVoice.current });
      if (e.data === "skip-turn") session.current?.skipTurn();
      if (e.data === "quiet") quiet();
      if (e.data === "pause-voice" || e.data === "resume-voice")
        session.current?.pauseVoice(e.data === "pause-voice");
      if (e.data === "end-session") end();
      if (e.data === "status") shareStatus(captureMode.current);
      if (e.data === "show") showPanel();
    };
    function stop() {
      end();
    }
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      session.current?.close();
      session.current = null;
      ch.close();
    };
  }, []);
  async function start(voiceOnly = false) {
    if (session.current || !video.current || (mic && issue)) return;
    report("");
    wait(true);
    beginPetSession();
    const active:CaptureSession = new CaptureSession(
      video.current,
      service,
      (s) => {
        if (session.current !== active) return;
        update(s);
        wait(false);
        const selectedClip = playingClip.current;
        if (selectedClip && !s.clips.includes(selectedClip)) play();
        const now = performance.now();
        preview((old) => (old && now < old.expires ? old : undefined));
      },
      (reason) => {
        if (session.current === active) end(reason);
      },
      (event) => {
        if (session.current === active) publish(event);
      },
      choice,
      label=>{if(session.current===active)setSpeechStatus(label);},
    );
    active.history.setEnabled(historyOn);
    active.terms.enabled=useTerms&&!voiceOnly&&mic&&localAsr==="local"&&canWatch;
    session.current = active;
    onActive(true);
    shareStatus("starting");
    try {
      await active.start({
        shared: voiceOnly ? false : shared,
        mic,
        voiceOnly,
      });
      if (session.current === active) {
        shareStatus(voiceOnly ? "voice" : mic ? "both" : "screen");
        if (mic || watching) wake();
      }
    } catch (e) {
      if (session.current === active) end(captureMessage(e));
    }
  }
  function changeQuestion(text:string){
    if(scene==="自由提问"&& (sheet||making))discardPreview();
    write(text);
  }
  async function make() {
    const s = session.current;
    if (!s || making) return;
    report("");
    const id = ++previewId.current;
    const current = () => session.current === s && id === previewId.current;
    prepare(true);
    try {
      const snapshot = await s.sheet(seconds, clip);
      if (!current() || !dialog.current?.open) return;
      const expires = previewDeadline(snapshot.at, clip);
      if (performance.now() >= expires) {
        report("所选内容已过期，请重新预览。");
        return;
      }
      preview({ ...snapshot, expires,turn:scene==="自由提问" ? s.history.begin(question) : undefined });
    } catch (e) {
      if (current()) report(captureMessage(e));
    } finally {
      if (current()) prepare(false);
    }
  }
  async function send() {
    const s = session.current;
    if (!s || !summary || !sheet || noMaterial || busy || pending.current || !question.trim()) return;
    if (performance.now() >= sheet.expires) {
      preview(undefined);
      report("预览已过期，请重新生成。");
      return;
    }
    const controller=new AbortController();
    pending.current=controller;
    const current=()=>s===session.current&&pending.current===controller;
    const span=segmentRange(summary.started,sheet.at,seconds,clip);
    work(true);
    report("");
    reply(undefined);
    preview(undefined);
    try {
      const { text: result, accept } = await s.service.ask(
        {
          external:pasted.current,question:sceneQuestion(scene,question),
          segmentOnly:scene!=="自由提问",turn:sheet.turn,
          image: sheet.image,
          count: sheet.count,
          captions: sheet.captions,
        },
        AbortSignal.any([s.signal,controller.signal]),
      );
      if (current()) {
        accept();
        reply({text:result,range:span,scene});
        if (captureMode.current === "screen")
          publish({ stage: "answer", text: result, manual: true });
      }
    } catch (e) {
      if (current()) report(String(e));
    } finally {
      if (current()){pending.current=null;work(false)}
    }
  }
  const on = !!summary || waiting;
  const talkControls = !summary?.voiceOnly && (
    <div className={"live-talk" + (watching ? " enabled" : "")}>
      <b>自动观察</b>
      <div role="group" aria-label="自动观察">
        {(["off", "talk", "silent"] as const).map(option =>
          <button type="button" key={option} aria-pressed={mode === option}
            disabled={waiting || (option !== "off" && !canWatch) || (option === "silent" && !book.enabled)}
            onClick={() => { if (mode !== option) chooseMode(option); }}>
            {{off:"关闭", talk:"主动搭话", silent:"安静观察"}[option]}
          </button>)}
      </div>
      <p>
        {!canWatch ? "请先配置可用的看图服务并允许发图。"
          : mode === "silent" && !book.enabled ? "安静观察已暂停。开启桌宠记忆后可恢复。"
          : silent ? "只记有意义的经历，不主动插话。你提问时仍会回答。"
          : proactive ? (book.enabled ? "桌宠自己判断是否开口，没说话也能记住有意义的经历。" : "只判断是否搭话。开启桌宠记忆后才能记住经历。")
          : book.enabled ? "主动搭话可说可记，安静观察只记不说。"
          : "开启桌宠记忆后可选择安静观察。"}
        {canWatch && " 开启自动观察会向桌宠服务发送画面，每分钟最多 6 次，可能消耗额度。"}
      </p>
      {watching && summary && (
        <small>
          {summary.talkStatus || "正在准备观察画面…"}
          {summary && !petOpen && <button onClick={wake}>唤醒桌宠</button>}
        </small>
      )}
      {proactive && comment && <p className="live-comment">{comment}</p>}
    </div>
  );
  return (
    <>
      <div className={"live-launch" + (on ? " active" : "")}>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-controls="live-companion"
          onClick={showPanel}
          title={
            summary ? summary.source + " · " + summary.audio : "打开实时陪伴"
          }
          aria-label={on ? "管理实时陪伴" : "实时陪伴"}
        >
          <MonitorPlay />
          <span>
            {on
              ? summary
                ? voice?.stage === "paused"
                  ? "暂停对话"
                  : summary.voiceOnly
                    ? "麦克风开"
                    : silent ? "安静观察" : proactive ? "主动陪伴" : "共享中"
                : "授权中"
              : "实时陪伴"}
          </span>
        </button>
        {on && (
          <button
            type="button"
            className="live-stop-icon"
            aria-label="立即停止共享"
            title="停止采集并清空临时缓存，保留桌宠记忆"
            onClick={() => end()}
          >
            <Square fill="currentColor" />
          </button>
        )}
      </div>
      <dialog
        ref={dialog}
        id="live-companion"
        className="live-dialog"
        data-segment={segment&&!!summary}
        aria-label="实时陪伴"
        onCancel={(e) => {
          e.preventDefault();
          hide();
        }}
      >
        <header>
          <h2>
            <MonitorPlay />
            实时陪伴
          </h2>
          {summary && (
            <span className="live-tag">
              <i />
              本地采集　{timeLabel(summary.elapsed)}
            </span>
          )}
          <div className="spacer" />
          {on && (
            <button className="live-stop" title={waiting ? "取消授权" : "清空临时缓存，保留桌宠记忆"} onClick={() => end()}>
              <Square />
              {waiting ? "取消授权" : "停止采集"}
            </button>
          )}
          <button
            title={summary ? "收起面板，继续采集" : "关闭"}
            onClick={hide}
          >
            <X />
          </button>
        </header>
        <div className="live-content">
          <div className="live-left">
            <div className="live-view">
              <video
                ref={video}
                autoPlay
                muted
                playsInline
                disablePictureInPicture
                hidden={!summary || !!clip || summary.voiceOnly}
              />
              {clip && <Replay clip={clip} back={() => play()} />}
              {summary?.voiceOnly && (
                <div className="live-standby">
                  <Mic />
                  <strong>仅麦克风对话</strong>
                  <span>没有共享画面或系统声音</span>
                </div>
              )}
              {!summary && (
                <div className="live-standby">
                  <MonitorPlay />
                  <strong>
                    {waiting ? "等待系统授权" : "选择要一起看的窗口"}
                  </strong>
                  <span>
                    {waiting ? "可随时取消" : "只在你开启后采集，随时可以停止"}
                  </span>
                </div>
              )}
            </div>
            <div className="live-service">
              <div>
                <small>
                  桌宠服务 ·{" "}
                  {selected.images && !summary?.voiceOnly
                    ? "可发送画面"
                    : "仅文字"}
                </small>
                <b title={selected.name}>{selected.name}</b>
              </div>
              {!on && (
                <button
                  onClick={() => {
                    hide();
                    configure();
                  }}
                >
                  <Settings />
                  桌宠设置
                </button>
              )}
            </div>
            <ReplyOptions choice={choice} select={v=>{selectVoice(v);setSpeechStatus("");}}
              active={session.current} locked={on} status={speechStatus}/>
            <MemoryControl compact />
            {book.enabled&&<SessionPanel active={session.current} enabled={historyOn} clear={clearSession} toggle={keep}/>}

            {issue && (
              <p role="status" className="live-warning">
                {issue}
              </p>
            )}
            {summary ? (
              <>
                <div className="live-source">
                  <span title={summary.source}>{summary.source}</span>
                  <small>{summary.audio}</small>
                  {summary.audio !== "无声音" && (
                    <meter
                      aria-label="采集音量"
                      min="0"
                      max="100"
                      value={summary.volume}
                    />
                  )}
                </div>
                {summary.warning && (
                  <p className="live-warning" role="status">
                    {summary.warning}
                  </p>
                )}
                {summary.captions && (
                  <div className="live-caption">
                    <b>媒体听写</b> {summary.captions}
                  </div>
                )}
                {!summary.voiceOnly && (
                  <>
                    {" "}
                    <div className="live-history">
                      <strong>
                        <History />
                        最近 30 秒
                      </strong>
                      <small>点选约 3 秒一段的回放</small>
                    </div>
                    <div className="live-clips">
                      {!summary.clips.length ? (
                        <small>正在生成第一个片段…</small>
                      ) : (
                        summary.clips.map((c) => (
                          <button
                            key={c.start}
                            disabled={!!sheet || making}
                            aria-pressed={c === clip}
                            onClick={() => play(c === clip ? undefined : c)}
                          >
                            {timeLabel(c.start - summary.started)}
                          </button>
                        ))
                      )}
                    </div>
                    <small>回放期间暂停听写。关闭共享会清空本地缓存。</small>
                  </>
                )}
              </>
            ) : (
              <div className="live-local">
                <History />
                <div>
                  <strong>本地循环回放</strong>
                  <p>
                    循环保留最近约 30
                    秒画面和声音。可随时回放，停止时清空，不写入手记。
                  </p>
                </div>
              </div>
            )}
          </div>
          <div className="live-side">
            {!summary?.voiceOnly&&<label className="live-scene">陪伴场景
              <select aria-label="陪伴场景" value={scene} disabled={busy||waiting} onChange={e=>switchScene(e.target.value as Scene)}>
                {(Object.keys(scenes) as Scene[]).map(name=><option key={name}>{name}</option>)}
              </select>
            </label>}
            {segment&&<small>{scenes[scene].rule} 本次手动请求不读写桌宠记忆。自动观察与麦克风另行控制。</small>}
            {!summary ? (
              <>
                <h3>这次想分享什么？<small>记住上次勾选</small></h3>
                <div className="live-option">
                  <Video />
                  <div>
                    <b>屏幕或窗口</b>
                    <small>稍后在系统选择器里指定</small>
                  </div>
                  <span>{mic ? "可选" : "必选"}</span>
                </div>
                <label className="live-option">
                  <AudioLines />
                  <div>
                    <b>共享声音</b>
                    <small>
                      需在系统弹窗里一并勾选。共享系统音频可能包含其他应用的声音。
                    </small>
                  </div>
                  <input
                    disabled={waiting}
                    type="checkbox"
                    checked={shared}
                    onChange={(e) => remember({ shared: e.target.checked })}
                  />
                </label>
                <label className="live-option">
                  <Mic />
                  <div>
                    <b>麦克风对话 · 免按键</b>
                    <small>
                      {localAsr==="local"?"本机模型":localProfile?.local?localProfile.label:"听写服务不可用"} · 本机听写。说完自动提问，回答显示在桌宠上方，可选 MOSS 语音。
                    </small>
                  </div>
                  <input
                    type="checkbox"
                    disabled={waiting}
                    checked={mic}
                    onChange={(e) => remember({ mic: e.target.checked })}
                  />
                </label>
                {(mic || shared) && (localAsr==="local"?(panelOpen&&<VoiceSettings compact />):<small>{localProfile?.local?"连续听写将使用本机接口 "+localProfile.endpoint:"请在「功能分配」重新选择本机听写服务。"}</small>)}
                {canWatch&&mic&&localAsr==="local"&&<label className="live-option">
                  <span/><div><b>画面热词</b><small>从已授权的看图回复中提取游戏用词，辅助 Q5 听写。无需额外发图，停止共享即清空。</small></div>
                  <input type="checkbox" checked={useTerms} onChange={e=>allowTerms(e.target.checked)}/>
                </label>}
                {talkControls}
                <p>
                  {mic
                    ? "开启后会将发言转写、" +
                      (selected.images ? "已共享的近期画面、" : "") +
                      "共享对白和已开启的记忆自动发给当前桌宠服务，可能消耗额度。不传原始音视频，建议戴耳机。"
                    : silent
                      ? "收起桌宠可暂停观察。记下的经历可在记忆图谱中查看和删除。"
                    : proactive
                      ? "点气泡里的「先安静」可随时关闭搭话。"
                      : "先在本机采集和听写，手动提问前可确认发送内容。"}
                </p>
                <button
                  className="primary"
                  disabled={waiting || (mic && !!issue)}
                  onClick={() => start()}
                >
                  {waiting
                    ? "等待授权…"
                    : silent
                      ? (mic ? "选择画面并开始语音与安静观察" : "选择画面并开始安静观察")
                    : proactive
                      ? (mic ? "选择画面并开始语音与主动陪伴" : "选择画面并开始主动陪伴")
                    : mic
                      ? "选择画面并开始语音对话"
                      : "选择画面并开始"}
                  <ChevronRight />
                </button>
                {mic && (
                  <button
                    className="live-only"
                    disabled={waiting || !!issue}
                    onClick={() => start(true)}
                  >
                    只用麦克风聊天，不共享画面和系统声音
                  </button>
                )}
              </>
            ) : (
              <>
                {talkControls}
                {panelOpen&&localAsr==="local"&&(mic||shared)&&<VoiceDevice/>}
                {session.current?.terms.enabled&&<details className="live-extras">
                  <summary>画面热词 · {session.current.terms.list().length} / 12</summary>
                  <small>{session.current.terms.list().join("、")||"等待看图回复。每个词最多保留 5 分钟。"}</small>
                  <button onClick={()=>{session.current?.terms.clear();refreshHistory(n=>n+1);}}>清空热词</button>
                </details>}
                {voice && (
                  <div className="live-voice">
                    <div>
                      <b>{voice.proactive ? "桌宠主动搭话" : "麦克风对话"}</b>
                      {(voice.speaking || voice.stage === "thinking" ||
                        voice.stage === "decoding") && (
                        <button onClick={() => session.current?.skipTurn()}>
                          打断
                        </button>
                      )}
                      <button
                        disabled={!!clip}
                        onClick={() =>
                          session.current?.pauseVoice(voice.stage !== "paused")
                        }
                      >
                        {voice.stage === "paused" ? "继续对话" : "暂停对话"}
                      </button>
                    </div>
                    {voice.stage!=="listening"&&voice.heard && <small>你说「{voice.heard}」</small>}
                    <p role="status">
                      {clip ? "回放中，暂时不听写。" : voice.text}
                    </p>
                    <small>
                      {clip
                        ? "回到实时后继续，已暂停的对话需手动恢复。"
                        : voice.stage === "paused"
                          ? "已暂停自动提问。点「停止采集」可关闭麦克风。"
                          : "说完稍停，自动发送。要改口时点「打断」。"}
                    </small>
                  </div>
                )}
                {!summary.voiceOnly && (
                  <>
                    <h3>
                      {scene==="自由提问"?"问问桌宠":scene} <small>手动提问</small>
                    </h3>
                    {sheet ? (
                      <>
                        {sheet.image && (
                          <div className="live-sheet" title="悬停放大">
                            <img alt="即将发送的画面预览" src={sheet.image} />
                          </div>
                        )}
                        <small>
                          {memories && (
                            <span className="live-caption">
                              将附带语气「{memories.tone}」
                              {memories.items.map(m => <span key={m.id}> · {m.text}</span>)}
                            </span>
                          )}
                          {sheet.turn?.context&&memories&&<span className="live-caption">将附带本场内容<br/>{sheet.turn.context}</span>}
                          {sheet.captions && (
                            <span className="live-caption">
                              将附带媒体转写「{sheet.captions}」
                            </span>
                          )}{" "}
                          {sheet.count
                            ? "这 " + sheet.count + " 帧和问题"
                            : "仅文字"}
                          将发送给 {selected.name}，可能消耗额度。
                          {clip
                            ? "所选回放 " +
                              timeLabel(clip.start - summary.started) +
                              "–" +
                              timeLabel(clip.end - summary.started) +
                              "，返回实时或片段过期后需重新预览。"
                            : "近 " + seconds + " 秒，预览 30 秒后失效。"}
                        </small>
                      </>
                    ) : (
                      <div className="live-range">
                        {clip ? (
                          <button onClick={() => play()}>
                            <RotateCcw />
                            使用所选片段 · 取消选择
                          </button>
                        ) : (
                          [6, 15, 30].map((n) => (
                            <button
                              key={n}
                              aria-pressed={seconds === n}
                              onClick={() => {
                                if (n === seconds) return;
                                discardPreview();
                                range(n);
                              }}
                            >
                              近 {n} 秒
                            </button>
                          ))
                        )}
                      </div>
                    )}
                    <textarea
                      key={scene}
                      ref={field}
                      aria-label="向桌宠提问"
                      onFocus={() => setEditing(true)}
                      onBlur={() => setEditing(false)}
                      value={question}
                      maxLength={1600}
                      disabled={busy}
                      onPaste={()=>{pasted.current=true}} onDrop={()=>{pasted.current=true}}
                      onChange={(e) => {if(!e.target.value)pasted.current=false;changeQuestion(e.target.value)}}
                      placeholder="想问什么？"
                      rows={2}
                    />
                    <Dictation key={"dictation-"+scene} target={field} change={changeQuestion} placeholderText={scenes[scene].question} disabled={busy || making || mic}/>
                    {mic&&<small>正在连续听写，停止采集并只共享画面后可使用单次语音输入。</small>}
                    {sheet&&scene!=="自由提问"&&<>
                      <details className="live-task"><summary>查看本次完整问题</summary>{sceneQuestion(scene,question)}</details>
                      {!sheet.image&&!sheet.captions&&<small>没有画面或媒体转写，请在问题里描述片段，或改用支持看图的服务。</small>}
                    </>}
                    {busy?<button onClick={()=>{cancelRequest();report("已停止等待，已发出的请求仍可能计费。")}}>停止等待</button>:sheet ? (
                      <div className="live-send">
                        <button onClick={() => preview(undefined)}>取消</button>
                        <button
                          className="primary"
                          disabled={!question.trim() || busy || !!noMaterial}
                          onClick={send}
                        >
                          <Send />
                          确认发送
                        </button>
                      </div>
                    ) : (
                      <button
                        className="primary"
                        disabled={
                          busy ||
                          making ||
                          !!issue ||
                          (selected.images && !summary.samples)
                        }
                        onClick={make}
                      >
                        {making
                            ? "整理画面中…"
                            : selected.images
                              ? "预览要发送的画面"
                              : "预览要发送的文字"}
                      </button>
                    )}
                    <small>
                      手动提问仅发送问题和预览中的内容。已发送的请求无法撤回。
                    </small>
                  </>
                )}{" "}
                {!sheet && answer && (
                  <div className="live-answer" ref={responseView} role="status">
                    {answer.scene!=="自由提问"&&<strong>{answer.scene} · 共享 {answer.range}<br/></strong>}
                    {answer.text}
                  </div>
                )}
                {!summary.voiceOnly&&<LiveNotebook key={summary.started} scene={scene} answer={sheet?undefined:answer} save={saveNote}/>}
              </>
            )}
            {error && (
              <p className="live-warning" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
        {summary && (
          <footer>
            <span>
              {watching
                ? "收起面板仍会看图，收起桌宠可暂停观察。停止采集会清空缓存，保留桌宠记忆。"
                : voice
                ? "收起后仍采集。在桌宠上可暂停对话或停止采集。"
                : "收起后继续采集，可在顶部随时停止。"}
            </span>
            <button onClick={hide}>收起面板</button>
          </footer>
        )}
      </dialog>
    </>
  );
});
