// Low-resolution local analysis only. The model judges the event, not this score.
export const probeWidth = 160;
export const probeHeight = 90;

function change(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let changed = 0, strong = 0, edges = 0, interior = 0, flips = 0, blocks = 0;
  const cells = new Uint8Array(16 * 9);
  for (let y = 0, i = 0; y < probeHeight; y++) {
    for (let x = 0; x < probeWidth; x++, i += 4) {
      const r = b[i] - a[i], g = b[i + 1] - a[i + 1], blue = b[i + 2] - a[i + 2];
      const d = Math.max(Math.abs(r), Math.abs(g), Math.abs(blue));
      if (d < 22) continue;
      changed++;
      if (d >= 55) strong++;
      const cell = Math.floor(y / 10) * 16 + Math.floor(x / 10);
      if (++cells[cell] === 7) blocks++;
      // Allow small score/status changes when the action changes elsewhere too.
      if (y < 12 || y >= 78) edges++;
      else interior++;
      const before = a[i] - a[i + 2], after = b[i] - b[i + 2];
      if (before * after < 0 && Math.abs(before - after) >= 45 &&
          Math.min(Math.abs(before), Math.abs(after)) >= 12) flips++;
    }
  }
  return { changed, strong, blocks, interior, edges, flips };
}

// Compare adjacent frames to recent motion. A sustained camera pan should
// not keep firing just because many pixels differ on every sample.
export class SceneChange {
  private last?: Uint8ClampedArray;
  private motion = 0;
  private colors = 0;
  private frames = 0;

  push(pixels: Uint8ClampedArray) {
    const older = this.last;
    this.last = pixels;
    if (!older) return false;
    const { changed, strong, blocks, interior, edges, flips } = change(older, pixels);
    const movement = changed + strong * 2;
    if (++this.frames === 1) {
      this.motion = movement;
      this.colors = flips;
      return false;
    }
    const spike = movement > Math.max(180, this.motion * 1.8);
    const settled = this.motion > 2200 && movement < this.motion * 0.18;
    const turnover = flips >= Math.max(30, this.colors * 1.7) &&
      edges >= 10 && interior >= 80 && strong >= 35;
    // Fast attack, slower decay so a regular animation becomes background.
    this.motion += (movement - this.motion) * (movement > this.motion ? 0.55 : 0.22);
    this.colors += (flips - this.colors) * 0.28;
    // When a status strip and a cluster of colors change together, the
    // new state is already visible. A transient flash needs one more frame.
    if (turnover && blocks >= 3) return "immediate";
    if (settled || (spike && blocks >= 3 && interior >= 45 && strong >= 18))
      return "confirm";
    return false;
  }
}
