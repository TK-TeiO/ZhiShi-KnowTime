// Measure in the document's own CSS pixels. The transform belongs on the
// iframe so pointer events, range inputs and canvas coordinates stay native.
export function fittedSize(
  width: number,
  height: number,
  availableWidth: number,
  availableHeight: number,
) {
  const scale = Math.min(1, availableWidth / width, availableHeight / height);
  return {
    scale,
    height: Math.min(availableHeight, Math.ceil(height * scale)),
  };
}

// A viewport-relative panel followed by buttons must not get taller on
// each pass as the enclosing frame grows to fit those very buttons.
export function anchoredViewport(css: string) {
  return css.replace(
    /(?<![\w.#-])(-?\d*\.?\d+)[sdl]?v([wh])\b/gi,
    (_, size, axis) =>
      "calc(" + size + " * var(--zs-v" + axis.toLowerCase() + "))",
  );
}

// Reduce whitespace only on tall, ordinary text and table layouts.
// Leave coordinates and drawing dimensions alone on free-positioned scenes.
const spacingRules = `
 [zs-unfold] {height:auto!important;max-height:none!important;overflow:visible!important}
 [zs-space~="p"] {padding-block:4px!important}
 [zs-space~="m"] {margin-block:3px!important}
 [zs-space~="g"] {row-gap:4px!important}
 [zs-space~="r"] {height:auto!important;min-height:0!important;line-height:1.3!important;padding-block:3px!important;margin-block:2px!important}
`;
function unfold(doc: Document) {
  const panels = doc.body.querySelectorAll<HTMLElement>(
    "main,article,section,div",
  );
  if (panels.length > 350) return;
  const clipped = Array.from(panels).filter((panel) => {
    if (!panel.clientHeight || panel.scrollHeight <= panel.clientHeight + 2)
      return false;
    const style = getComputedStyle(panel);
    return (
      /^(auto|scroll)$/.test(style.overflowY) &&
      /^(static|relative)$/.test(style.position)
    );
  });
  for (const panel of clipped) panel.setAttribute("zs-unfold", "");
}
function compactFlow(doc: Document) {
  if (doc.querySelector("canvas, svg") || doc.body.childElementCount > 150)
    return;
  const nodes = doc.body.querySelectorAll<HTMLElement>(
    "article,aside,header,main,section,footer,div,p,h1,h2,h3,h4,table,tr,td,th,ul,li,b,strong",
  );
  if (nodes.length > 350) return;
  const edits: [HTMLElement, string][] = [];
  for (const el of [doc.body, ...nodes]) {
    const style = getComputedStyle(el);
    if (style.display === "none") continue;
    if (
      ["absolute", "fixed", "sticky"].includes(style.position) ||
      style.transform !== "none"
    )
      return;
    const flags = [];
    if (parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) > 16)
      flags.push("p");
    if (parseFloat(style.marginTop) + parseFloat(style.marginBottom) > 10)
      flags.push("m");
    if (parseFloat(style.rowGap) > 8) flags.push("g");
    if (
      el.localName === "div" &&
      style.display === "flex" &&
      el.childElementCount >= 2 &&
      el.offsetHeight > 36 &&
      el.offsetHeight < 75 &&
      Array.from(el.children).every(
        (child) =>
          /^(b|strong|span|em|small)$/.test(child.localName) &&
          !child.childElementCount &&
          child.textContent!.length < 40,
      )
    )
      flags.push("r");
    if (flags.length) edits.push([el, flags.join(" ")]);
  }
  for (const [el, flags] of edits) el.setAttribute("zs-space", flags);
}

export function fitProgram(
  frame: HTMLIFrameElement,
  onScale: (percent: number) => void,
  onModeChange: () => void,
) {
  const stage = frame.parentElement!;
  const dialog = stage.closest("dialog")!;
  const body = stage.closest<HTMLElement>(".si-body")!;
  const card = stage.closest<HTMLElement>(".si-card")!;
  const container = card.closest<HTMLElement>(
    ".history,.ks-paper,.si-examples",
  );
  const doc = frame.contentDocument!;
  // Prevent a second scrollbar from changing the document width during
  // measurement. An explicit 1:1 view scrolls the outer stage instead.
  doc.documentElement.style.setProperty("overflow", "clip", "important");
  const override = doc.createElement("style");
  override.textContent =
    "html > body {max-height:none!important; overflow:visible!important}";
  override.textContent += spacingRules;
  doc.head.appendChild(override);
  let compacted = false;
  let raf = 0,
    layoutWidth = 0,
    layoutHeight = 0,
    stopped = false,
    ready = false,
    percent = 100;
  let reveal = false;
  function layout() {
    raf = 0;
    if (stopped || !ready || !stage.clientWidth) return;
    const expanded = dialog.matches(".si-expanded");
    const gallery = !expanded && container?.matches(".si-examples");
    let room = window.innerHeight;
    if (expanded) {
      room = dialogMax(dialog, room);
    } else if (gallery) {
      const outer = container!;
      const extra = Math.max(0, outer.scrollHeight - card.offsetHeight);
      room = dialogMax(outer, room) - extra;
    } else if (container) {
      room = Math.min(room, container.clientHeight);
    }
    const space = Math.max(
      90,
      Math.floor(
        room - (body.offsetHeight - stage.offsetHeight) - (expanded ? 6 : 18),
      ),
    );
    const width = stage.clientWidth;
    // Only reset the natural viewport on a real change to the space around
    // the demo. A virtual viewport never depends on its transformed size.
    if (layoutWidth !== width || layoutHeight !== space) {
      if (compacted) {
        for (const el of doc.querySelectorAll("[zs-space]"))
          el.removeAttribute("zs-space");
        compacted = false;
      }
      for (const el of doc.querySelectorAll("[zs-unfold]"))
        el.removeAttribute("zs-unfold");
      doc.documentElement.style.setProperty("--zs-vh", space / 100 + "px");
      doc.documentElement.style.setProperty("--zs-vw", width / 100 + "px");
      layoutWidth = width;
      layoutHeight = space;
      frame.style.width = width + "px";
      frame.style.height = space + "px";
      if (!stage.closest('[data-original="true"]')) unfold(doc);
    }
    const root = doc.documentElement;
    const fullWidth = Math.max(width, root.scrollWidth);
    if (fullWidth !== frame.clientWidth) frame.style.width = fullWidth + "px";
    if (
      !compacted &&
      !stage.closest('[data-original="true"]') &&
      root.scrollHeight > space * 1.15
    ) {
      compacted = true;
      compactFlow(doc);
    }
    const rect = doc.body.getBoundingClientRect();
    const fullHeight = Math.ceil(
      Math.max(
        60,
        rect.bottom +
          (parseFloat(getComputedStyle(doc.body).marginBottom) || 0),
        root.scrollHeight > frame.clientHeight ? root.scrollHeight : 0,
      ),
    );
    // Cap exceptionally large surfaces in the webview.
    const height = Math.min(24000, fullHeight);
    if (frame.clientHeight !== height) frame.style.height = height + "px";
    const fit = fittedSize(fullWidth, height, width, space);
    const next = Math.min(100, Math.floor(fit.scale * 100));
    if (next !== percent) {
      percent = next;
      onScale(percent);
    }
    const stageHeight = fit.height + "px";
    if (stage.style.height !== stageHeight) stage.style.height = stageHeight;
    if (stage.style.getPropertyValue("--fit") !== String(fit.scale))
      stage.style.setProperty("--fit", String(fit.scale));
    if (
      reveal &&
      !expanded &&
      container &&
      !stage.closest('[data-original="true"]')
    ) {
      const r = card.getBoundingClientRect(),
        bounds = container.getBoundingClientRect();
      if (
        r.height <= container.clientHeight &&
        (r.top < bounds.top || r.bottom > bounds.bottom)
      ) {
        container.scrollTop +=
          r.top -
          bounds.top -
          Math.max(0, (container.clientHeight - r.height) / 2);
      }
    }
    reveal = false;
  }
  function request() {
    if (!raf && !stopped) raf = requestAnimationFrame(layout);
  }
  const observer = new ResizeObserver(request);
  for (const el of [doc.body, stage, body, container])
    if (el) observer.observe(el);
  const mode = new MutationObserver(() => {
    onModeChange();
    layoutWidth = 0;
    request();
  });
  mode.observe(dialog, { attributes: true, attributeFilter: ["class"] });
  const original = new MutationObserver(() => {
    layoutWidth = 0;
    request();
  });
  original.observe(stage.parentElement!, {
    attributes: true,
    attributeFilter: ["data-original"],
  });
  window.addEventListener("resize", request);
  return {
    rendered() {
      ready = true;
      request();
    },
    interact() {
      reveal = true;
      request();
    },
    dispose() {
      stopped = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      original.disconnect();
      mode.disconnect();
      window.removeEventListener("resize", request);
    },
  };
}
function dialogMax(el: HTMLElement, fallback: number) {
  return Math.min(
    fallback,
    parseFloat(getComputedStyle(el).maxHeight) || fallback,
  );
}
