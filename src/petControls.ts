import type { Data } from "./model";

// The popup sends the state it saw. A delayed click must never affect the next timer.
export function petTimerKey(
  d: Pick<
    Data,
    | "active"
    | "logs"
    | "task"
    | "mode"
    | "countdownMinutes"
    | "focusMinutes"
    | "restMinutes"
  >,
  windowSession = 0,
) {
  const a = d.active;
  return JSON.stringify(
    a
      ? [windowSession, a.task, a.phase, a.parts[0]?.[0], a.parts.length, a.since]
      : [
          windowSession,
          "idle",
          // Consecutive rounds can have identical settings and task names.
          d.logs.at(-1)?.id,
          d.task,
          d.mode,
          d.countdownMinutes,
          d.focusMinutes,
          d.restMinutes,
        ],
  );
}

export const positionKey = "zhishi.pet.position.v1";
type Point = { x: number; y: number };
type ScreenArea = {
  scaleFactor: number;
  workArea: { position: Point; size: { width: number; height: number } };
};

// Tauri returns physical coordinates. Keep the entire bubble on a single
// work area, including when a secondary display has a negative origin.
export function fitPet(point: Point | null, monitors: ScreenArea[]) {
  return petLayout(point, monitors, 400)?.base;
}

// Always save the compact 320×400 anchor. A long reply grows upward from
// the feet, then uses available space below if it would cross the top edge.
export function petLayout(point: Point | null, monitors: ScreenArea[], wanted: number) {
  const home = monitors[0];
  if (!home) return;
  const saved =
    point && Number.isFinite(point.x) && Number.isFinite(point.y)
      ? point
      : null;
  let target = home,
    best = 0;
  if (saved) {
    for (const m of monitors) {
      const { position: p, size: s } = m.workArea;
      const w =
        Math.min(saved.x + Math.round(320 * m.scaleFactor), p.x + s.width) -
        Math.max(saved.x, p.x);
      const h =
        Math.min(saved.y + Math.round(400 * m.scaleFactor), p.y + s.height) -
        Math.max(saved.y, p.y);
      if (w > 0 && h > 0 && w * h > best) {
        best = w * h;
        target = m;
      }
    }
  }
  const { position: p, size: s } = target.workArea,
    scale = target.scaleFactor;
  const right = p.x + s.width - Math.round(320 * scale);
  const bottom = p.y + s.height - Math.round(400 * scale);
  const gap = Math.round(16 * scale);
  const base = {
    x: Math.max(
      p.x,
      Math.min(right, best && saved ? Math.round(saved.x) : right - gap),
    ),
    y: Math.max(
      p.y,
      Math.min(bottom, best && saved ? Math.round(saved.y) : bottom - gap),
    ),
  };
  const width = Math.round(320 * scale);
  const height = Math.min(s.height, Math.round(Math.max(400, wanted) * scale));
  const extra = height - Math.round(400 * scale);
  return {
    base, width, height, extra,
    x: base.x,
    y: Math.max(p.y, base.y - extra),
  };
}
