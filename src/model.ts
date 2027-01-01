import {customService,isCustom,type ModelOptions} from "./customServices.ts";
import { readBrowserChat } from "./replyStream.ts";
import { previewArchive, previewRecovery, type RecoveryRequest } from "./noteRecovery.ts";
import type { ChatSettings, ServiceConfig } from "./serviceConfig";
import type { StudyPrefs } from "./learning";
import type { ChatBook } from "./conversations";
import type { Slot } from "./schedule";
import type { Step } from "./weekAxis";
import { invoke, isTauri } from "@tauri-apps/api/core";
export const native = isTauri();
export const uid = () => crypto.randomUUID();
export type Item = {
  sharedPlanTitle?: string;
  id: string;
  name: string;
  parent: string;
  done: boolean;
  target: number;
  due: string;
};
export type Log = {
  bookId?: string;
  sessionId?: string;
  id: string;
  task: string;
  title: string;
  start: number;
  end: number;
};

export type TimerMode = "up" | "down" | "pomodoro";
export type Active = {
  bookId?: string;
  sessionId?: string;
  mode?: TimerMode;
  limit?: number;
  restMinutes?: number;
  phase?: "focus" | "rest";
  task: string;
  title: string;
  parts: number[][];
  since: number;
};
export type Entry = {
  document?: import("./studyPages").StudyDocument;
  id: string;
  day: string;
  kind: string;
  text: string;
  question?: string;
  source?: { threadId: string; messageIndex: number; at?: number };
};
export type Data = ChatSettings & {
  librarySync?: import("./librarySync").Binding;
  github?: import("./noteSync").GitHubSync;
  items: Item[];
  book: string;
  task: string;
  logs: Log[];
  activityTime?: import("./activityTime").ActivitySpan[];
  active: Active | null;
  notes: Entry[];
  localExclusions?: string[];
  sectionMaps?: import('./sectionMap').MapBook;
  noteShelf?: import('./noteOrganize').Shelf;
  reviewCards?: import("./recall").Card[];
  bookPractice?: import("./bookPractice").PracticeRecord[];
  questionBanks?: import("./questionBank").BankEntry[];
  bankDraft?: import("./questionBank").BankDraft;
  parkedBanks?: import("./questionBank").BankDraft[];
  bankPapers?: import("./bankExam").Paper[];
  bankReports?: import("./bankExam").Report[];
  growth?: import("./growth").BookGrowth[];
  reviewScans?: import("./cardScan").ScanMark[];
  filingRules?: import("./noteFiling").FilingRule[];
  chat: ChatBook;
  study?: StudyPrefs;
  schedule?: Slot[];
  weekTemplates?: import("./weekly").Template[];
  scheduleStep?: Step;
  mode?: TimerMode;
  countdownMinutes?: number;
  focusMinutes?: number;
  restMinutes?: number;
  theme?: string;
  autoPet?: boolean;
  petId?: string;
  petSize?: "small" | "medium" | "large" | number;
  petMotion?: boolean;
  petService?: ServiceConfig;
  liveChoices?: { shared?: boolean; mic?: boolean; proactive?: boolean; observeOnly?: boolean };
};
export function blank(): Data {
  return {
    items: [
      {
        id: "base",
        parent: "",
        name: "默认计划书",
        target: 0,
        due: "",
        done: false,
      },
    ],
    book: "base",
    task: "base",
    logs: [],
    active: null,
    notes: [],
    chat: { threads: [], selected: "", folders: [] },
    autoPet: true,
    provider: "codex",
    endpoint: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4.1-mini",
  };
}
export const pad = (n: number) => String(n).padStart(2, "0");
export const date = (d = new Date()) =>
  [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
export function shift(s: string, n: number) {
  let d = new Date(s + "T12:00:00");
  d.setDate(d.getDate() + n);
  return date(d);
}
export function clock(t: number) {
  let d = new Date(t);
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
}
export function span(ms: number) {
  let n = Math.floor(ms / 1000);
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map(pad)
    .join(":");
}
export function brief(ms: number) {
  let m = Math.floor(ms / 60000);
  return m >= 60
    ? Math.floor(m / 60) + "小时" + (m % 60 ? (m % 60) + "分" : "")
    : m
      ? m + "分钟"
      : Math.floor(ms / 1000) + "秒";
}
export const reviewDuration = (ms: number, exact = false) =>
  ms > 0 && ms < 1000 ? "不足1秒" : exact ? span(ms) : brief(ms);

export function duration(d: Data) {
  if (d.mode === "down") return (d.countdownMinutes ?? 45) * 60000;
  if (d.mode === "pomodoro") return (d.focusMinutes ?? 25) * 60000;
  return undefined;
}
export function bookOf(items: Item[], task: string) {
  const index = new Map(items.map(i => [i.id, i]));
  let item = index.get(task);
  for (let n = 0; item?.parent && n < items.length; n++) item = index.get(item.parent);
  return item && !item.parent ? item.id : undefined;
}
export function startTimer(d: Data, selected: Item, now: number): Active {
  return {
    bookId: bookOf(d.items,selected.id),
    sessionId: uid(),
    task: selected.id,
    title: selected.id === "base" ? "自由专注" : selected.name,
    since: now,
    parts: [],
    mode: d.mode ?? "up",
    phase: "focus",
    limit: duration(d),
    restMinutes: d.restMinutes ?? 5,
  };
}
export function deadline(a: Active) {
  if (!a.since || !a.limit) return Infinity;
  return (
    a.since +
    Math.max(
      0,
      a.limit - a.parts.reduce((ms, [start, end]) => ms + end - start, 0),
    )
  );
}
export function parts(a: Active, now: number) {
  return a.since
    ? [...a.parts, [a.since, Math.max(a.since, Math.min(now, deadline(a)))]]
    : a.parts;
}
export function finishTimer(
  d: Data,
  now: number,
  automatic: boolean,
): Partial<Data> {
  const a = d.active;
  if (!a || (automatic && now < deadline(a))) return {};
  const until = deadline(a);
  const rest = (a.restMinutes ?? 5) * 60000;
  const active: Active | null =
    automatic &&
    a.mode === "pomodoro" &&
    a.phase !== "rest" &&
    now < until + rest
      ? { ...a, phase: "rest", since: until, parts: [], limit: rest }
      : null;
  return {
    active,
    logs: [...d.logs, ...split(a, now)],
    task:
      active || childIds(d.items, d.book).includes(a.task) ? a.task : d.book,
  };
}
export function displayTime(d: Data, now: number) {
  const a = d.active;
  const limit = a ? a.limit : duration(d);
  return span(
    limit
      ? Math.ceil(Math.max(0, limit - elapsed(a, now)) / 1000) * 1000
      : elapsed(a, now),
  );
}
export const elapsed = (a: Active | null, t: number) =>
  a ? parts(a, t).reduce((s, [x, y]) => s + y - x, 0) : 0;
export function split(a: Active, now: number): Log[] {
  const out: Log[] = [];
  if (a.phase === "rest") return out;
  for (let [x, y] of parts(a, now)) {
    while (x < y) {
      let d = new Date(x);
      d.setHours(24, 0, 0, 0);
      let end = Math.min(y, +d);
      out.push({ id: uid(), task: a.task, title: a.title, start: x, end,
        ...(a.bookId && {bookId:a.bookId}), ...(a.sessionId && {sessionId:a.sessionId}) });
      x = end;
    }
  }
  return out;
}
export function childIds(items: Item[], id: string): string[] {
  return [
    id,
    ...items
      .filter((x) => x.parent === id)
      .flatMap((x) => childIds(items, x.id)),
  ];
}
export const sum = (logs: Log[]) =>
  logs.reduce((s, x) => s + x.end - x.start, 0);
export async function call<T>(
  cmd: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (native) return invoke<T>(cmd, args);
  if (cmd === "load")
    return JSON.parse(
      localStorage.getItem("zhishi-v1") || '{"revision":0,"body":null}',
    );
  if(cmd==="note_recovery"||cmd==="save"){
    const prev=JSON.parse(localStorage.getItem("zhishi-v1")||'{"revision":0,"body":null}');
    if(cmd==="note_recovery"){
      const req=args.req as RecoveryRequest;
      const result=previewRecovery(prev,req);
      if(["draft","clear","forget"].includes(req.action))
        localStorage.setItem("zhishi-v1",JSON.stringify(prev));
      return result as T;
    }
    if (prev.revision !== args.revision) throw Error("数据已变更，请刷新");
    if(args.notesChanged!==false)previewArchive(prev,args.body as Data);
    localStorage.setItem(
      "zhishi-v1",
      JSON.stringify({ revision: prev.revision + 1, body: args.body, recovery:prev.recovery }),
    );
    return (prev.revision + 1) as T;
  }
  if (cmd === "codex_status") return "missing" as T;
  let options:ModelOptions={};
  if (cmd==="ask"&&isCustom(args.provider)) {
    const profile=customService(args.provider,"chat");
    if (!profile?.local||profile.rev!==args.profileRev) throw Error("请重新选择本机服务");
    options=profile.options??{};
    if(args.image&&options.vision===false)throw Error("这个模型未启用看图。");
    args={...args,provider:"api",endpoint:profile.endpoint,model:profile.model,key:""};
  }
  if (cmd === "ask" && args.provider === "api") {
    const url = new URL(String(args.endpoint));
    if (
      url.protocol !== "https:" &&
      !["127.0.0.1", "localhost"].includes(url.hostname)
    )
      throw Error("远程接口需 HTTPS");
    const content = args.image
      ? [
          { type: "text", text: args.prompt },
          { type: "image_url", image_url: { url: args.image } },
        ]
      : args.prompt;
    const stream = options.stream!==false && args.scope === "chat" && typeof args.receive === "function";
    const timeout=options.timeout?options.timeout*1000:stream?900000:120000;
    const res = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(args.key ? { Authorization: "Bearer " + args.key } : {}),
      },
      body: JSON.stringify({
        ...Object.fromEntries(Object.entries(options.extra??{}).filter(([k])=>["seed","top_p","presence_penalty","frequency_penalty"].includes(k))),
        max_tokens:options.maxTokens,temperature:options.temperature,
        ...(stream||options.stream===false ? { stream } : {}),
        model: args.model,
        messages: [{ role: "user", content }],
      }),
      signal:
        args.signal instanceof AbortSignal
          ? AbortSignal.any([
              args.signal,
              AbortSignal.timeout(timeout),
            ])
          : AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw Error("API " + res.status);
    if (stream)
      return (await readBrowserChat(
        res,
        args.receive as Parameters<typeof readBrowserChat>[1],
      )) as T;
    const result = (await res.json()).choices?.[0]?.message?.content;
    if (!result) throw Error("响应格式错误");
    return result;
  }
  throw Error("请在桌面版使用本地 Codex CLI，或在设置中配置支持跨域的 API。");
}
