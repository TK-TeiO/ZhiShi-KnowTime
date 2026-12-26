import { invoke, isTauri } from "@tauri-apps/api/core";
export const native = isTauri();
export const uid = () => crypto.randomUUID();
export type Item = {
  id: string;
  name: string;
  parent: string;
  done: boolean;
  target: number;
  due: string;
};
export type Log = {
  id: string;
  task: string;
  title: string;
  start: number;
  end: number;
};
export type Active = {
  task: string;
  title: string;
  parts: number[][];
  since: number;
};
export type Entry = { id: string; day: string; kind: string; text: string };
export type Message = { role: string; text: string };
export type Data = {
  items: Item[];
  book: string;
  task: string;
  title: string;
  logs: Log[];
  active: Active | null;
  notes: Entry[];
  messages: Message[];
  autoPet?: boolean;
  provider: string;
  endpoint: string;
  model: string;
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
    title: "",
    logs: [],
    active: null,
    notes: [],
    messages: [],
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
export function parts(a: Active, now: number) {
  return a.since ? [...a.parts, [a.since, Math.max(a.since, now)]] : a.parts;
}
export const elapsed = (a: Active | null, t: number) =>
  a ? parts(a, t).reduce((s, [x, y]) => s + y - x, 0) : 0;
export function split(a: Active, now: number): Log[] {
  const out: Log[] = [];
  for (let [x, y] of parts(a, now)) {
    while (x < y) {
      let d = new Date(x);
      d.setHours(24, 0, 0, 0);
      let end = Math.min(y, +d);
      out.push({ id: uid(), task: a.task, title: a.title, start: x, end });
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
  if (cmd === "save") {
    const prev = await call<{ revision: number }>("load");
    if (prev.revision !== args.revision) throw Error("数据已变更，请刷新");
    localStorage.setItem(
      "zhishi-v1",
      JSON.stringify({ revision: prev.revision + 1, body: args.body }),
    );
    return (prev.revision + 1) as T;
  }
  if (cmd === "codex_found") return false as T;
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
    const res = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(args.key ? { Authorization: "Bearer " + args.key } : {}),
      },
      body: JSON.stringify({
        model: args.model,
        messages: [{ role: "user", content }],
      }),
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) throw Error("API " + res.status);
    const result = (await res.json()).choices?.[0]?.message?.content;
    if (!result) throw Error("响应格式错误");
    return result;
  }
  throw Error("请在桌面版使用本地 Codex CLI，或在设置中配置支持跨域的 API。");
}
