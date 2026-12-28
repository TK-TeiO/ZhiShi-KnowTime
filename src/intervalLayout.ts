// 点击范围至少 16px，实际色条仍沿用原始起止位置。点击范围重合时并排分栏。
export function arrange<T extends { start: number; end: number }>(
  blocks: T[],
  from: number,
  to: number,
  hour: number,
) {
  const height = (to - from) * hour;
  const result = blocks
    .filter((b) => b.start >= from && b.start < to)
    .map((b) => {
      const y = (b.start - from) * hour;
      const size = (b.end - b.start) * hour;
      const hit = Math.max(16, size);
      const top = Math.max(0, Math.min(height - hit, y - (hit - size) / 2));
      return { b, top, hit, size, offset: y - top, lane: 0, count: 1 };
    })
    .sort((a, b) => a.top - b.top);
  let first = 0;
  let edges: number[] = [];
  function finish(last: number) {
    for (let i = first; i < last; i++) result[i].count = edges.length;
    edges = [];
    first = last;
  }
  result.forEach((box, i) => {
    if (edges.every((edge) => edge <= box.top + 1e-6)) finish(i);
    const open = edges.findIndex((edge) => edge <= box.top + 1e-6);
    box.lane = open === -1 ? edges.length : open;
    edges[box.lane] = box.top + box.hit;
  });
  finish(result.length);
  return result;
}
