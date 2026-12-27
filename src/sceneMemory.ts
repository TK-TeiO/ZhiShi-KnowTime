import { probeHeight as h, probeWidth as w } from "./sceneChange.ts";
import type { Memory } from "./petMemory.ts";

// Sparse landmark locations and local contrast comparisons, never image bytes.
// The point coordinates use the same fixed 160 x 90 probe as scene detection.
export type Landmark = { cue: string; points: number[] };
export type SceneBook = { epoch: number; items: Memory[] };
const maxPoints = 44;
export function validPoints(points: unknown): points is number[] {
  return Array.isArray(points) && points.length <= maxPoints * 3 && points.length % 3 === 0 &&
    points.every((n, i) => Number.isInteger(n) && n >= 0 && n < (i % 3 ? 2**32 : w*h));
}

const pairs = Array.from({ length: 64 }, (_, i) => {
  const angle = i * 2.4;
  const offset = (a: number, r: number) => Math.round(Math.sin(a)*r)*w + Math.round(Math.cos(a)*r);
  return [offset(angle, 2 + i%7), offset(angle+1.4+i%4, 2+(3*i)%7)];
});

export function landmarks(rgba: Uint8ClampedArray): number[] {
  if (rgba.length !== 4*w*h) return [];
  const lum = new Uint8Array(w*h), blur = new Uint8Array(w*h);
  for (let i=0; i<lum.length; i++) {
    const j = 4*i;
    lum[i] = (3*rgba[j] + 6*rgba[j+1] + rgba[j+2])/10;
  }
  for (let i=w+1; i<lum.length-w-1; i++)
    blur[i] = (lum[i]*4+lum[i-1]+lum[i+1]+lum[i-w]+lum[i+w]) >> 3;

  // Prefer isolated corners. Ignore screen edges and distribute observations
  // over the frame so a fixed overlay or one animated actor cannot dominate.
  const candidates: { pos: number; score: number }[] = [];
  for (let y=12; y<h-12; y++) for (let x=13; x<w-13; x++) {
    const pos = y*w+x;
    let xx=0, yy=0, xy=0;
    for (let a=-w; a<=w; a+=w) for (let b=-1; b<=1; b++) {
      const p = pos+a+b;
      const dx = blur[p+1]-blur[p-1], dy = blur[p+w]-blur[p-w];
      xx+=dx*dx; yy+=dy*dy; xy+=dx*dy;
    }
    const score = (xx*yy-xy*xy)/(xx+yy+1);
    if (score > 1050) candidates.push({pos,score});
  }
  const points: number[] = [], counts = new Uint8Array(24);
  for (const {pos} of candidates.sort((a,b) => b.score-a.score)) {
    const x=pos%w, y=Math.floor(pos/w);
    const region = Math.floor(y*4/h)*6+Math.floor(x*6/w);
    if (counts[region] >= 4) continue;
    let close = false;
    for (let i=0; i<points.length; i+=3) {
      const other = points[i];
      if ((other%w-x)**2 + (Math.floor(other/w)-y)**2 < 36) { close=true; break; }
    }
    if (close) continue;
    let lo=0, hi=0;
    for (let i=0; i<64; i++) {
      const [p,q] = pairs[i];
      if (blur[pos+p] > blur[pos+q]+3) {
        if (i<32) lo |= 1<<i;
        else hi |= 1<<(i-32);
      }
    }
    counts[region]++;
    points.push(pos,lo>>>0,hi>>>0);
    if (points.length === 3*maxPoints) break;
  }
  return points.length >= 18 ? points : [];
}

function bits(x: number) {
  x -= (x>>>1)&0x55555555;
  x = (x&0x33333333)+((x>>>2)&0x33333333);
  return (((x+(x>>>4))&0x0f0f0f0f)*0x01010101)>>>24;
}

// Reject repeated textures, then require a coherent displacement across
// separated regions. A small pan, camera zoom or foreground change is OK.
export function visualScore(old: number[], frame: number[]) {
  if (!old.length || !frame.length) return 0;
  const matches: { x:number; y:number; dx:number; dy:number; target:number }[] = [];
  for (let i=0; i<old.length; i+=3) {
    let best=65, second=65, to=0;
    for (let j=0; j<frame.length; j+=3) {
      const d = bits(old[i+1]^frame[j+1])+bits(old[i+2]^frame[j+2]);
      if (d < best) { second=best; best=d; to=frame[j]; }
      else if (d<second) second=d;
    }
    if (best>13 || best+3>second || matches.some(m => m.target===to)) continue;
    const x=old[i]%w, y=Math.floor(old[i]/w);
    matches.push({x,y,dx:to%w-x,dy:Math.floor(to/w)-y,target:to});
  }
  if (matches.length < 6) return 0;
  let score=0;
  for (const base of matches) {
    for (const zoom of [0, -0.12, 0.12]) {
      let count=0, left=w, right=0, top=h, bottom=0;
      for (const m of matches) {
        if (Math.abs(m.dx-base.dx-zoom*(m.x-base.x))>3 ||
            Math.abs(m.dy-base.dy-zoom*(m.y-base.y))>3) continue;
        left=Math.min(left,m.x); right=Math.max(right,m.x);
        top=Math.min(top,m.y); bottom=Math.max(bottom,m.y);
        count++;
      }
      if (count>=6 && right-left>=40 && bottom-top>=18)
        score=Math.max(score,count*3/Math.min(old.length,frame.length));
    }
  }
  return score >= 0.19 ? score : 0;
}

export function visualMatch(items: Memory[], points: number[]) {
  if (!points.length) return;
  let best=0, runner=0, id: string | undefined;
  for (const m of items) {
    if (!m.landmark) continue;
    const score = visualScore(m.landmark.points, points);
    if (score>best) { runner=best; best=score; id=m.id; }
    else runner=Math.max(runner,score);
  }
  return best > runner+0.06 ? id : undefined;
}

// A safe, transient observation from an already authorized model call can
// identify a subject from another angle, including memories without points.
export function cueMatch(items: Memory[], cues: string[]) {
  const terms = [...new Set(cues.map(t => t.trim().toLowerCase()))]
    .filter(t => t.length >= 2 && t.length<=16);
  let best=0, runner=0, id: string | undefined;
  for (const m of items) {
    if (m.kind !== "经历") continue;
    const description = (m.text+" "+(m.landmark?.cue ?? "")).toLowerCase();
    const hits = terms.filter(t => description.includes(t));
    const independent = hits.filter(t => !hits.some(s => s!==t && s.includes(t)));
    if (independent.length < 2) continue;
    const score=independent.join("").length;
    if (score>best) { runner=best; best=score; id=m.id; }
    else runner=Math.max(runner,score);
  }
  return best>runner ? id : undefined;
}
