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
const sizes={small:146,medium:190,large:220};
export const minPetSize=96, maxPetSize=520;
export function validPetSize(size:unknown):size is NonNullable<Data["petSize"]>{
  return typeof size==="number" ? Number.isInteger(size)&&size>=minPetSize&&size<=maxPetSize
    : typeof size==="string"&&Object.hasOwn(sizes,size);
}
export function petPixels(size:Data["petSize"]){
  return !validPetSize(size)?sizes.medium:typeof size==="number"?size:sizes[size];
}
type Point = { x: number; y: number };
export type Corner="nw"|"ne"|"sw"|"se";
// Project movement on the diagonal of the selection square, then translate
// the centre of the feet so that the opposite corner remains stationary.
export function resizePet(corner:Corner,side:number,dx:number,dy:number,limit:number,base:Point|null,scale:number) {
  const east=corner.endsWith("e"),south=corner.startsWith("s");
  const delta=((east?dx:-dx)+(south?dy:-dy))/2;
  const size=Math.max(minPetSize,Math.min(limit,maxPetSize,Math.round(side+delta)));
  const shift=(size-side)*scale;
  return {size,point:base&&{x:Math.round(base.x+(east?shift:-shift)/2),y:Math.round(base.y+(south?shift:0))}};
}
type ScreenArea = {
  scaleFactor: number;
  workArea: { position: Point; size: { width: number; height: number } };
};

// Tauri returns physical coordinates. Keep the entire bubble on a single
// work area, including when a secondary display has a negative origin.
export function fitPet(point: Point | null, monitors: ScreenArea[]) {
  return petLayout(point, monitors, 400)?.base;
}

// Store a virtual 320×400 anchor centred at the feet, including for enlarged
// portraits. Speech grows upward without changing that saved position.
export function petLayout(point: Point | null, monitors: ScreenArea[], wanted: number, side=190) {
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
  const limit=Math.max(minPetSize,Math.min(maxPetSize,Math.floor(s.width/scale)-22,Math.floor(s.height/scale)-190));
  const avatar=Math.min(side,limit);
  const width=Math.min(s.width,Math.round(Math.max(320,avatar+22)*scale));
  const compact=Math.min(s.height,Math.round(Math.max(400,avatar+190)*scale));
  const extraX=Math.round((width-Math.round(320*scale))/2);
  const right = p.x + s.width - width + extraX;
  const bottom = p.y + s.height - Math.round(400 * scale);
  const gap = Math.round(16 * scale);
  const base = {
    x: Math.max(
      p.x+extraX,
      Math.min(right, best && saved ? Math.round(saved.x) : right - gap),
    ),
    y: Math.max(
      p.y+compact-Math.round(400*scale),
      Math.min(bottom, best && saved ? Math.round(saved.y) : bottom - gap),
    ),
  };
  const height = Math.min(s.height, Math.max(compact,Math.round(wanted*scale)));
  const extra = height - Math.round(400 * scale);
  return {
    base, width, height, extra, extraX, limit,
    x: base.x-extraX,
    y: Math.max(p.y, base.y - extra),
  };
}
