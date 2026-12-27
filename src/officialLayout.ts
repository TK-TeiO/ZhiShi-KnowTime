export type Frame = [number, number, number, number];
export type SiteAction = "prepare" | "position" | "hide" | "home" | "reload";
export type PresentSite = (action: SiteAction, frame?: Frame, zoom?: number) => Promise<string>;

// Use the local renderer's CSS-to-device scale, including fractional Windows
// DPI and any independent zoom of the local UI. Never cover a toolbar pixel.
export function siteFrame(
  box: Pick<DOMRect, "top" | "left" | "right" | "bottom">,
  width: number,
  height: number,
  scale: number,
): Frame | undefined {
  const x = Math.ceil(Math.max(0, box.left) * scale);
  const y = Math.ceil(Math.max(0, box.top) * scale);
  const w = Math.floor(Math.min(width, box.right) * scale) - x;
  const h = Math.floor(Math.min(height, box.bottom) * scale) - y;
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return;
  return [x, y, w, h];
}

// Creation pumps the Windows message loop. Serialize native calls even across
// React remounts; a stale prepare must never show a site over a different tab.
export function siteQueue(send: PresentSite) {
  let tail = Promise.resolve();
  let revision = 0;
  let ready = false;
  function run(task: () => Promise<void>) {
    const result = tail.then(task);
    tail = result.catch(() => { ready = false; });
    return result;
  }
  return {
    layout(frame: Frame | undefined, zoom: number, report: (host: string) => void) {
      const token = ++revision;
      return run(async () => {
        if (!frame) {
          await send("hide");
          return;
        }
        if (token !== revision) return;
        if (!ready) {
          await send("prepare");
          ready = true;
        }
        if (token !== revision) return;
        const host = await send("position", frame, zoom);
        if (token === revision) report(host);
      });
    },
    visit(action: "home" | "reload") {
      return run(async () => {
        if (ready) await send(action);
      });
    },
  };
}
