import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { conflict, type Slot } from "./schedule";
import {
  START,
  FINISH,
  place,
  type Action,
  type Gesture,
  type Step,
} from "./weekAxis";

type Drag = Gesture & { id: number; x: number; y: number; moving: boolean };
type Preview = {
  dateOnly: boolean;
  slot: Slot;
  x: number;
  y: number;
  blocked: boolean;
};

export function useScheduleDrag(
  step: Step,
  slots: Slot[],
  save: (s: Slot) => void,
  edit: (s: Slot) => void,
  needsTask: boolean,
) {
  const viewport = useRef<HTMLElement>(null);
  const tracks = useRef<HTMLDivElement>(null);
  const active = useRef<Drag | null>(null);
  const frame = useRef(0);
  const suppress = useRef(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 2800);
    return () => clearTimeout(timer);
  }, [message]);
  function cancel() {
    cancelAnimationFrame(frame.current);
    active.current = null;
    setPreview(null);
  }
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && active.current) {
        suppress.current = true;
        cancel();
      }
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
      cancelAnimationFrame(frame.current);
    };
  }, []);
  function minute(y: number) {
    const rect = tracks.current!.getBoundingClientRect();
    return START + (1440 * (y - rect.top)) / rect.height;
  }
  function begin(
    e: ReactPointerEvent<HTMLElement>,
    kind: Action,
    task: string,
    day = "",
    slot?: Slot,
  ) {
    if (!e.isPrimary || e.button !== 0 || active.current) return;
    setMessage("");
    e.currentTarget.setPointerCapture(e.pointerId);
    active.current = {
      kind,
      task,
      originDay: day,
      origin: minute(e.clientY),
      slot,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moving: false,
    };
  }
  function target(
    g: Drag,
    x: number,
    y: number,
    auto: boolean,
  ): Preview | null {
    const view = viewport.current!,
      box = view.getBoundingClientRect();
    const header = view.firstElementChild!.getBoundingClientRect();
    const cols = tracks.current!;
    const left = cols.firstElementChild!.getBoundingClientRect().right;
    const right = box.left + view.clientWidth;
    const bottom = box.top + view.clientHeight;
    const top = header.bottom;
    const fixed = g.kind !== "move" && g.kind !== "new";
    if (x < left || x > right || y < top - 5 || y > bottom + 5) return null;
    if (auto) {
      const speed = (n: number) => Math.max(0, Math.ceil((25 - n) / 2));
      const vertical = speed(bottom - y) - speed(y - top);
      const horizontal = fixed ? 0 : speed(right - x) - speed(x - left);
      if (vertical || horizontal) {
        frame.current = requestAnimationFrame(() => {
          if (g !== active.current) return;
          const lastY = view.scrollTop,
            lastX = view.scrollLeft;
          view.scrollBy(horizontal, vertical);
          if (view.scrollTop !== lastY || view.scrollLeft !== lastX)
            setPreview(target(g, x, y, true));
        });
      }
    }
    const col = Array.from(cols.children)
      .slice(1)
      .find((el) => {
        const rect = el.getBoundingClientRect();
        return x >= rect.left && x < rect.right;
      }) as HTMLElement | undefined;
    if (
      !fixed &&
      (!col ||
        x >= col.querySelector(".wk-plan")!.getBoundingClientRect().right)
    )
      return null;
    const slot = place(
      g,
      fixed ? g.originDay : col!.dataset.day!,
      Math.max(START, Math.min(FINISH, minute(y))),
      step,
      slots,
    );
    const dateOnly =
      g.kind === "move" &&
      g.slot !== undefined &&
      slot.day !== g.slot.day &&
      slot.start === g.slot.start &&
      slot.end === g.slot.end;
    return { slot, x, y, dateOnly, blocked: conflict(slot, slots) };
  }
  function move(e: ReactPointerEvent<HTMLElement>) {
    const g = active.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.moving && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return;
    suppress.current = g.moving = true;
    cancelAnimationFrame(frame.current);
    setPreview(target(g, e.clientX, e.clientY, true));
  }
  function finish(e: ReactPointerEvent<HTMLElement>) {
    const g = active.current;
    if (!g || g.id !== e.pointerId) return;
    const hit = g.moving ? target(g, e.clientX, e.clientY, false) : null;
    cancel();
    if (!hit || hit.slot === g.slot) return;
    if (hit.blocked) {
      setMessage("与已有安排重叠，本次拖动未保存。");
      return;
    }
    if (g.kind === "draw" && needsTask) edit(hit.slot);
    else save(hit.slot);
  }
  return {
    viewport,
    tracks,
    minute,
    begin,
    preview,
    message,
    handlers: {
      onPointerDownCapture: () => {
        suppress.current = false;
      },
      onPointerMove: move,
      onPointerUp: finish,
      onPointerCancel: cancel,
      onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => {
        if (active.current?.id === e.pointerId) cancel();
      },
      onClickCapture: (e: ReactMouseEvent<HTMLElement>) => {
        if (suppress.current && e.detail) {
          e.preventDefault();
          e.stopPropagation();
          suppress.current = false;
        }
      },
    },
  };
}
