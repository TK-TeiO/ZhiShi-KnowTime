// A replay is data, never DOM markup, code, key strokes, input text or a selector.
// The target is an ephemeral node number assigned by the isolated renderer.
type Action =
  | [id: number, kind: "click"]
  | [id: number, kind: "range" | "select" | "radio" | "checkbox",
     event: "input" | "change" | "click", value: number];
type Tick = number | [at: number, ...actions: Action[]];
export type ProgramSnapshot = { v: 1; seed: number; ticks: Tick[] };
export type CaptureProblem = "private" | "gesture" | "limit";
const MAX_TICKS = 900, MAX_ACTIONS = 240, MAX_SIZE = 16_384, MAX_TIME = 86_400_000;

const integer = (n: unknown, max: number): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= max;
const validValue = (kind: unknown, n: unknown) =>
  kind === "range" ? typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1e9 :
  kind === "select" ? integer(n, 1500) :
  (kind === "radio" || kind === "checkbox") && (n === 0 || n === 1);

function validAction(a: unknown): a is Action {
  if (!Array.isArray(a) || !integer(a[0], 1e7) || !a[0]) return false;
  if (a[1] === "click") return a.length === 2;
  return a.length === 4 && (a[2] === "input" || a[2] === "change" || a[2] === "click") &&
    validValue(a[1], a[3]);
}

// Reject partial/unknown formats as a whole. Rebuild tuples so no extra fields
// from an imported note are carried forward into a new snapshot.
export function readProgramSnapshot(raw: unknown): ProgramSnapshot | undefined {
  if (!raw || typeof raw !== "object") return;
  const s = raw as Partial<ProgramSnapshot>;
  if (s.v !== 1 || !integer(s.seed, 0xffffffff) || !s.seed ||
      !Array.isArray(s.ticks) || !s.ticks.length || s.ticks.length > MAX_TICKS) return;
  const ticks: Tick[] = [];
  let last = 0, actions = 0;
  for (const t of s.ticks) {
    const time = Array.isArray(t) ? t[0] : t;
    if (!integer(time, MAX_TIME) || time < last) return;
    last = time;
    if (!Array.isArray(t)) { ticks.push(time); continue; }
    if (t.length < 2 || t.length > 49 || (actions += t.length - 1) > MAX_ACTIONS) return;
    const copy: [number, ...Action[]] = [time];
    for (let i = 1; i < t.length; i++) {
      const action = t[i];
      if (!validAction(action)) return;
      copy.push([...action] as Action);
    }
    ticks.push(copy);
  }
  const value: ProgramSnapshot = { v: 1, seed: s.seed, ticks };
  return JSON.stringify(value).length <= MAX_SIZE ? value : undefined;
}

// The live event forwarded to the VM may include text. Never copy that packet
// into the journal. Read only pre-approved numeric fields from the real control.
export function captureAction(id: number, el: HTMLInputElement, name: string, buttons = 0):
  Action | CaptureProblem | undefined {
  const tag = el.localName;
  if (name === "wheel" || (buttons && (name === "pointermove" || name === "mousemove") &&
      tag !== "input" && tag !== "select")) return "gesture";
  if (name !== "click" && name !== "input" && name !== "change") return;
  if (!id) return;
  if (tag === "canvas") return "gesture";
  if (tag === "select") return [id, "select", name, (el as unknown as HTMLSelectElement).selectedIndex];
  if (tag === "input") {
    if (el.type === "range") return [id, "range", name, el.valueAsNumber];
    if (el.type === "radio" || el.type === "checkbox") return [id, el.type, name, el.checked ? 1 : 0];
    if (el.type !== "button") return name === "click" ? undefined : "private";
  }
  if (name === "click") return [id, "click"];
}

// Resolve option indices against the current mirror. Values never leave the
// running card. A changed/missing target must not receive an unrelated action.
export function replayTick(tick: Tick, element: (id: number) => Element | undefined) {
  const time = typeof tick === "number" ? tick : tick[0];
  const events = [];
  if (Array.isArray(tick)) for (let i = 1; i < tick.length; i++) {
    const [id, kind, name, value] = tick[i] as Action;
    const el = element(id) as HTMLInputElement | undefined;
    if (!el) throw Error("replay target");
    if (kind === "click") {
      if (el.localName === "select" || (el.localName === "input" && el.type !== "button"))
        throw Error("replay control");
      events.push({ id, name: "click" });
    } else if (kind === "select") {
      const option = el.localName === "select" && (el as unknown as HTMLSelectElement).options[value];
      if (!option) throw Error("replay option");
      events.push({ id, name, selectedIndex: value, value: option.value });
    } else {
      if (el.localName !== "input" || el.type !== kind) throw Error("replay input");
      if (kind === "range") {
        // Old notes may carry values from the browser's default 0..100
        // scale. Let the same native slider enforce bounds and step on
        // replay before the guest uses the value as an array index.
        el.value = String(value);
        events.push({ id, name, value: el.value });
      } else events.push({ id, name, checked: !!value });
    }
  }
  return { time, events };
}

// A number represents a timer-only frame. Preserve actual virtual timestamps
// for requestAnimationFrame and interval examples, not wall-clock idle time.
export function recordProgram(
  seed: number,
  initial: ProgramSnapshot | undefined,
  publish: (snapshot?: ProgramSnapshot) => void,
  problem: (reason: CaptureProblem) => void,
) {
  const ticks = initial?.ticks.slice() ?? [];
  let length = JSON.stringify({ v: 1, seed, ticks }).length;
  let count = ticks.reduce<number>((n, t) => n + (Array.isArray(t) ? t.length - 1 : 0), 0);
  let pending: Action[] = [];
  let stopped = false;
  function stop(reason: CaptureProblem) {
    stopped = true;
    pending = [];
    publish(undefined);
    problem(reason);
  }
  // A note can be opened between the input and the next worker message.
  // Publish a detached preview of the batch now, and append it only once,
  // with the actual virtual time, when the worker receives the batch.
  function snapshot(time: number, commit: boolean) {
    const t: Tick = pending.length ? [time, ...pending] : time;
    const size = length + JSON.stringify(t).length + (ticks.length ? 1 : 0);
    const last = ticks.at(-1);
    if (!integer(time, MAX_TIME) || time < (Array.isArray(last) ? last[0] : last ?? 0) ||
        ticks.length >= MAX_TICKS || size > MAX_SIZE) return stop("limit");
    if (commit) {
      length = size;
      pending = [];
      ticks.push(t);
    }
    publish({ v: 1, seed, ticks: commit ? ticks.slice() : [...ticks, t] });
  }
  return {
    accept(a: ReturnType<typeof captureAction>, time?: number) {
      if (stopped || !a) return;
      if (typeof a === "string") return stop(a);
      if (!validAction(a) || ++count > MAX_ACTIONS || pending.length >= 48) return stop("limit");
      pending.push(a);
      if (time !== undefined) snapshot(time, false);
    },
    frame(time: number, active: boolean) {
      if (stopped || (!active && !pending.length)) return;
      snapshot(time, true);
    },
  };
}
