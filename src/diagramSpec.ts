import { readProgram, type Program } from "./programFormat.ts";
import { readPages, type PageSpec } from "./pageReplacement.ts";
import { readTeaching, type Teaching } from "./teachingDemos.ts";

type Step = {
  label: string;
  detail: string;
  from?: "left" | "right";
  lost?: boolean;
  cells?: string[];
  states?: [string, string];
  meta?: string;
  why?: string;
  status?: string;
};
export type Sequence = {
  title: string;
  left?: string;
  right?: string;
  steps: Step[];
};
export function sequenceFrom(text: string): Sequence | undefined {
  if (text.length > 36000) return;
  try {
    const value = JSON.parse(text);
    const valid = (x: unknown, limit: number) =>
      typeof x === "string" && !!x.trim() && x.length <= limit;
    if (
      !valid(value?.title, 120) ||
      !Array.isArray(value.steps) ||
      value.steps.length < 2 ||
      value.steps.length > 40
    )
      return;
    const pair = value.left !== undefined || value.right !== undefined;
    if (pair && !(valid(value.left, 48) && valid(value.right, 48))) return;
    for (const step of value.steps) {
      if (!valid(step?.label, 100) || !valid(step.detail, 650)) return;
      if (
        pair ? !["left", "right"].includes(step.from) : step.from !== undefined
      )
        return;
      if (
        step.cells !== undefined &&
        (!Array.isArray(step.cells) ||
          step.cells.length > 8 ||
          !step.cells.every((c: unknown) => valid(c, 48)))
      )
        return;
      if (
        step.states !== undefined &&
        (!pair ||
          !Array.isArray(step.states) ||
          step.states.length !== 2 ||
          !step.states.every((v: unknown) => valid(v, 40)))
      )
        return;
      if (step.meta !== undefined && !valid(step.meta, 100)) return;
      if (step.why !== undefined && !valid(step.why, 120)) return;
      if (step.status !== undefined && !valid(step.status, 90)) return;
      if (step.lost !== undefined && typeof step.lost !== "boolean") return;
    }
    return value;
  } catch {
    return;
  }
}

// 供应商只负责生成文本。显示层从白名单取组件，绝不执行回复中的程序。
export type Amount = {
  name: string;
  value: number;
  unit: string;
  fixed: boolean;
};
type Scale = {
  kind: "scale";
  title: string;
  base: number;
  unit: string;
  items: Amount[];
};
type Plot = {
  kind: "compare" | "trend";
  title: string;
  unit: string;
  labels: string[];
  values: number[];
};
export type Handshake = {
  kind: "tcp";
  title: string;
  client: number;
  server: number;
};
export type Diagram =
  | Teaching
  | PageSpec
  | Program
  | { kind: "steps"; sequence: Sequence; title: string }
  | Scale
  | Plot
  | Handshake;

const label = (s: unknown, max: number): s is string =>
  typeof s === "string" &&
  !!s.trim() &&
  s.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(s);
const num = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
const count = (n: unknown, min: number, max: number): n is number =>
  num(n, min, max) && Number.isInteger(n);
function steps(s?: Sequence): Diagram | undefined {
  if (s) return { kind: "steps", title: s.title, sequence: s };
}
export function readDiagram(lang: string, raw: string): Diagram | undefined {
  const name = lang.toLowerCase();
  if (name === "zhishi-app") return readProgram(name, raw);
  if (!raw || raw.length > 36000) return;
  if (name === "zhishi-steps") return steps(sequenceFrom(raw));
  if (!["zhishi-ui", "json", ""].includes(name)) return;
  if (!raw.includes('"zhishi"')) return;
  try {
    const data = JSON.parse(raw);
    if (data?.kind === "page-replacement") return readPages(data);
    if (data?.zhishi !== 1 || !label(data.title, 120)) return;
    const { kind, title, unit } = data;
    switch (kind) {
      case "quiz":
      case "sorting":
      case "function-plot":
        return readTeaching(data, title);
      case "steps":
        return steps(sequenceFrom(raw));
      case "tcp": {
        const { client = 100, server = 300 } = data;
        if (!count(client, 0, 4294967295) || !count(server, 0, 4294967295))
          return;
        return { kind, title, client, server };
      }
      case "scale": {
        if (
          !label(unit, 16) ||
          !count(data.base, 1, 1000) ||
          !Array.isArray(data.items) ||
          !count(data.items.length, 1, 12)
        )
          return;
        const items: Amount[] = [];
        for (const a of data.items) {
          if (
            !label(a?.name, 48) ||
            !label(a.unit, 16) ||
            !num(a.value, 0, 1e9) ||
            (a.fixed !== undefined && typeof a.fixed !== "boolean")
          )
            return;
          items.push({
            name: a.name,
            value: a.value,
            unit: a.unit,
            fixed: a.fixed === true,
          });
        }
        if (items.every((item) => item.fixed || item.value === 0)) return;
        return { kind, title, unit, base: data.base, items };
      }
      case "compare":
      case "trend": {
        const { labels, values } = data;
        if (
          !label(unit, 16) ||
          !Array.isArray(labels) ||
          !count(labels.length, 2, kind === "trend" ? 48 : 12) ||
          !labels.every((t) => label(t, 48)) ||
          !Array.isArray(values) ||
          values.length !== labels.length ||
          !values.every((v) => num(v, kind === "trend" ? -1e12 : 0, 1e12))
        )
          return;
        return { kind, title, unit, labels, values };
      }
    }
  } catch {
    /* 保留原代码块供阅读和复制。 */
  }
}

// 一个值在前后两行均能唯一定位时，才可以把它当作同一个元素。
// 重复值、分组合并或不完整的快照只原样显示，不能猜测它们的对应关系。
export function sequenceMoves(before?: string[], after?: string[]) {
  if (!before || !after || before.length !== after.length || !before.length)
    return;
  const keys = new Map(before.map((v, i) => [v, i]));
  if (
    keys.size !== before.length ||
    new Set(after).size !== after.length ||
    !after.every((v) => keys.has(v))
  )
    return;
  const positions = after.map((v) => keys.get(v)!);
  return positions.some((from, to) => from !== to) ? positions : undefined;
}

export function scaleAmounts(spec: Scale, quantity: number) {
  return spec.items.map((item) => ({
    ...item,
    amount: item.fixed ? item.value : (item.value * quantity) / spec.base,
  }));
}

// 仅模拟不带数据的主动打开，序号按 32 位无符号整数回绕。
export function handshake(
  client: number,
  server: number,
  lost: boolean,
): Sequence {
  const a = (client + 1) % 4294967296,
    b = (server + 1) % 4294967296;
  return {
    title: "TCP 三次握手",
    left: "客户端",
    right: "服务端",
    steps: [
      {
        label: "SYN",
        from: "left",
        meta: "Seq " + client,
        states: ["SYN-SENT", "SYN-RECEIVED"],
        why: "客户端发出连接请求",
        detail:
          "客户端从序号 " +
          client +
          " 开始。服务端收到 SYN，准备确认下一个序号 " +
          a +
          "。",
      },
      {
        label: "SYN + ACK",
        from: "right",
        meta: "Seq " + server + "   Ack " + a,
        states: ["ESTABLISHED", "SYN-RECEIVED"],
        why: "只握两次，谁还在等确认？",
        detail:
          "服务端用 Ack " +
          a +
          " 确认了客户端的 SYN，同时发出序号 " +
          server +
          "。客户端收到后进入连接状态，服务端还在等回信。",
      },
      {
        label: "ACK",
        from: "left",
        meta: "Seq " + a + "   Ack " + b,
        states: ["ESTABLISHED", lost ? "SYN-RECEIVED" : "ESTABLISHED"],
        lost,
        why: lost
          ? "客户端已连接，服务端却还在等"
          : "为什么确认号是 " + b + "？",
        detail: lost
          ? "Ack " +
            b +
            " 在途中丢失。若没有后续数据，服务端超时后会重传 SYN + ACK。"
          : "服务端的 SYN 占用一个序号，" +
            (b === 0
              ? "32 位序号从最大值回到 0。"
              : "所以确认号是 " + server + " + 1 = " + b + "。") +
            "服务端收到后，便知道自己的 SYN 已送达。",
      },
    ],
  };
}
