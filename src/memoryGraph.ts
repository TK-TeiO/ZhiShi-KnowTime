import type { Link, Memory } from "./petMemory.ts";

export function placeMemories(items: Memory[], links: Link[]) {
  const radius = Math.min(1, 13 / Math.sqrt(items.length || 1));
  const points = items.map((m, i) => {
    const angle = i * 2.39996;
    const dist = Math.sqrt((i + 0.2) / items.length);
    return { m, x: 320 + 250 * dist * Math.cos(angle), y: 210 + 165 * dist * Math.sin(angle),
      r: (4 + m.importance * 0.93) * radius, dx: 0, dy: 0 };
  });
  const byId = new Map(points.map(p => [p.m.id, p]));
  const edges = links.map(l => ({ ...l, from: byId.get(l.a)!, to: byId.get(l.b)! }));
  // Solve only when the visible set changes. No animation loop while playing.
  for (let step = 0; step < 85; step++) {
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      p.dx = (320 - p.x) * 0.023;
      p.dy = (210 - p.y) * 0.023;
      for (let j = 0; j < i; j++) {
        const q = points[j], x = p.x - q.x, y = p.y - q.y;
        const d = Math.sqrt(x*x+y*y) || 0.01;
        const gap = p.r + q.r + 9;
        const push = (Math.max(0, gap - d) * 0.5 + 3100 / (d*d + 80)) / d;
        p.dx += x*push; p.dy += y*push;
        q.dx -= x*push; q.dy -= y*push;
      }
    }
    for (const {from:p, to:q} of edges) {
      const x = p.x - q.x, y = p.y - q.y;
      const d = Math.hypot(x,y) || 0.01;
      const pull = (d - 81 * radius) * 0.057 / d;
      p.dx -= x*pull; p.dy -= y*pull;
      q.dx += x*pull; q.dy += y*pull;
    }
    const decay = 1 - step / 99;
    for (const p of points) {
      p.x = Math.min(603, Math.max(37, p.x + Math.max(-12, Math.min(12,p.dx))*decay));
      p.y = Math.min(383, Math.max(37, p.y + Math.max(-12, Math.min(12,p.dy))*decay));
    }
  }
  // Fit small collections too. Keep the markers and labels at readable sizes.
  if (points.length) {
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const left = Math.min(...xs), right = Math.max(...xs);
    const top = Math.min(...ys), bottom = Math.max(...ys);
    const fit = Math.min(3.3, 492 / (right-left), 287 / (bottom-top));
    for (const p of points) {
      p.x = 320 + (p.x - (left+right)/2) * Math.min(540 / (right-left), fit * 1.18);
      p.y = 200 + (p.y - (top+bottom)/2) * fit;
    }
  }
  // Dense clusters still need distinct hit targets after fitting the scene.
  for (let pass = 0; pass < 24; pass++) {
    let crowded = false;
    for (let i = 0; i < points.length; ++i) {
      const p = points[i];
      for (let j = i + 1; j < points.length; ++j) {
        const q = points[j], x = p.x-q.x, y = p.y-q.y;
        const gap = Math.max(22, p.r+q.r+5);
        if (x*x+y*y >= gap*gap) continue;
        crowded = true;
        const dist = Math.sqrt(x*x+y*y);
        const scale = dist ? (gap-dist)*0.52/dist : 0;
        const dx = dist ? scale*x : gap/2, dy = scale*y;
        p.x += dx; p.y += dy; q.x -= dx; q.y -= dy;
      }
      p.x = Math.min(610, Math.max(30, p.x));
      p.y = Math.min(385, Math.max(35, p.y));
    }
    if (!crowded) break;
  }
  return { points, edges };
}
