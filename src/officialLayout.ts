export const websites = {
  chatgpt: { name: "ChatGPT", host: "chatgpt.com", home: "https://chatgpt.com/", source: "ChatGPT 官网" },
  gemini: { name: "Gemini", host: "gemini.google.com", home: "https://gemini.google.com/app", source: "Gemini 官网" },
} as const;
export type Website = keyof typeof websites;
export const websiteIds = Object.keys(websites) as Website[];

const preference = "zhishi.official.website";
export function lastWebsite(): Website {
  try {
    const id = localStorage.getItem(preference);
    return websiteIds.find(key => key === id) ?? "chatgpt";
  } catch { return "chatgpt"; }
}

export function rememberWebsite(site: Website) {
  try { localStorage.setItem(preference, site); } catch { /* Session only. */ }
}

export type Frame = [number, number, number, number];
export type SiteAction = "prepare" | "position" | "hide" | "home" | "reload";
export type PresentSite = (site: Website, action: SiteAction, frame?: Frame, zoom?: number) => Promise<string>;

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
  const ready = new Set<Website>();
  function run(site: Website, task: () => Promise<void>) {
    const result = tail.then(task);
    tail = result.catch(() => { ready.delete(site); });
    return result;
  }
  return {
    settled: () => tail,
    layout(site: Website, frame: Frame | undefined, zoom: number, report: (host: string) => void) {
      const token = ++revision;
      return run(site, async () => {
        if (!frame) {
          await send(site, "hide");
          return;
        }
        if (token !== revision) return;
        if (!ready.has(site)) {
          await send(site, "prepare");
          ready.add(site);
        }
        if (token !== revision) return;
        const host = await send(site, "position", frame, zoom);
        if (token === revision) report(host);
      });
    },
    visit(site: Website, action: "home" | "reload") {
      return run(site, async () => {
        if (ready.has(site)) await send(site, action);
      });
    },
  };
}
