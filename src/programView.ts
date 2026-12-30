import { anchoredViewport } from "./programFit.ts";

// The worker is untrusted. Only a bounded, inert subset is mirrored into a
// scriptless document. Never attach model markup to the application DOM.
const words = (s: string) => new Set(s.split(/\s+/));
const tags = words(
  "article aside header footer main nav section div p span i b u em strong small sub sup br hr figure figcaption h1 h2 h3 h4 h5 h6 ul ol li pre code blockquote output label button input select option details summary meter progress table caption thead tbody tfoot tr th td canvas",
);
const svgTags = words(
  "svg g text tspan title desc path circle rect ellipse line polyline polygon defs marker clipPath linearGradient radialGradient stop pattern",
);
const names = words(
  "class id title role style disabled value checked selected step min max type placeholder for hidden open colspan rowspan width height x y x1 x2 y1 y2 dx dy cx cy fx fy r rx ry d points viewBox preserveAspectRatio transform opacity fill fill-opacity fill-rule stroke stroke-width stroke-dasharray stroke-dashoffset stroke-linejoin stroke-linecap stroke-opacity text-anchor dominant-baseline alignment-baseline font-size font-family font-weight letter-spacing vector-effect offset stop-color stop-opacity marker-end marker-start marker-mid markerWidth markerHeight markerUnits refX refY orient clip-path gradientUnits gradientTransform patternUnits patternTransform",
);
const inputTypes = words("text range number checkbox radio button");
const drawingOps = words(
  "save restore beginPath closePath moveTo lineTo rect roundRect arc arcTo ellipse quadraticCurveTo bezierCurveTo stroke fill clip clearRect fillRect strokeRect fillText strokeText scale translate rotate transform setTransform resetTransform setLineDash",
);
const drawingProps = words(
  "fillStyle strokeStyle lineWidth lineJoin lineCap lineDashOffset globalAlpha font textAlign textBaseline miterLimit globalCompositeOperation shadowColor shadowBlur shadowOffsetX shadowOffsetY",
);
const SVG = "http://www.w3.org/2000/svg";
function local(value: string) {
  return !/\\|\/\*|@(?:import|font-face|namespace)|(?:image-set|src)\s*\(|url\s*\(\s*(?!['"]?#[\w-]+['"]?\s*\))/i.test(
    value,
  );
}
type Virtual = string | [number, string, [string, string][], Virtual[]];
type Args = (string | number | boolean | number[] | { paint: number })[];
type FrameData = {
  style: string;
  body?: [string, string][];
  tree: Virtual[];
  drawing: [number, string, ...Args][];
  wake: number;
};
type Brush = {
  ctx: CanvasRenderingContext2D;
  paints: Map<number, CanvasGradient>;
  depth: number;
};
function paint(b: Brush, op: string, args: Args) {
  const { ctx, paints } = b;
  const [key, v, c] = args;
  if (op === "set" && typeof key === "string" && drawingProps.has(key)) {
    const value =
      typeof v === "object" && v && "paint" in v ? paints.get(v.paint) : v;
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      (value && typeof value === "object" && !Array.isArray(value))
    )
      Reflect.set(
        ctx,
        key,
        key === "shadowBlur" ? Math.min(64, Number(value)) : value,
      );
    return;
  }
  if (typeof key === "number") {
    if (op === "stop" && typeof v === "number" && typeof c === "string")
      paints.get(key)?.addColorStop(v, c);
    if (
      (op === "createLinearGradient" || op === "createRadialGradient") &&
      args.every(Number.isFinite)
    ) {
      if (paints.size >= 128) paints.delete(paints.keys().next().value!);
      paints.set(key, Reflect.apply(ctx[op], ctx, args.slice(1)));
    }
  }
  if (
    op === "setLineDash" &&
    Array.isArray(key) &&
    key.length <= 80 &&
    key.every(Number.isFinite)
  ) {
    ctx.setLineDash(key);
    return;
  }
  if (
    !drawingOps.has(op) ||
    args.length > 10 ||
    args.some(
      (a) =>
        typeof a === "object" ||
        (typeof a === "number" && (!Number.isFinite(a) || Math.abs(a) > 1e7)),
    )
  )
    return;
  if (op === "save") {
    if (b.depth >= 64) throw Error("stack");
    b.depth++;
  }
  if (op === "restore" && b.depth) b.depth--;
  Reflect.apply(
    ctx[op as keyof CanvasRenderingContext2D] as Function,
    ctx,
    args,
  );
}
function attributes(e: Element, attrs: [string, string][], pending = false) {
  const keys = new Map<string, string>();
  if (!Array.isArray(attrs) || attrs.length > 80) throw Error("attributes");
  for (const pair of attrs) {
    if (!Array.isArray(pair)) continue;
    let [key, val] = pair;
    if (
      typeof key !== "string" ||
      typeof val !== "string" ||
      !(names.has(key) || /^(aria|data)-[\w-]+$/.test(key))
    )
      continue;
    if (!local(val)) continue;
    if (key === "type" && !inputTypes.has(val)) continue;
    if (e.localName === "canvas" && (key === "width" || key === "height"))
      val = String(Math.max(1, Math.min(2048, Math.floor(Number(val) || 1))));
    keys.set(key, key === "style" ? anchoredViewport(val) : val);
  }
  if (e.localName === "input") {
    keys.set("autocomplete", "off");
    const el = e as HTMLInputElement;
    if (pending && el.type === "range") keys.set("value", el.value);
    if (pending && (el.type === "checkbox" || el.type === "radio")) {
      if (el.checked) keys.set("checked", "");
      else keys.delete("checked");
    }
  }
  for (const a of Array.from(e.attributes))
    if (a.name !== "zs-space" && a.name !== "zs-unfold" && !keys.has(a.name))
      e.removeAttribute(a.name);
  for (const [k, v] of keys) if (e.getAttribute(k) !== v) e.setAttribute(k, v);
  if (e.localName === "input") {
    const el = e as HTMLInputElement;
    if (keys.has("value") && el.value !== keys.get("value"))
      el.value = keys.get("value")!;
    if (el.checked !== keys.has("checked")) el.checked = keys.has("checked");
  }
}
type SceneFactory=typeof import("./sceneView.ts").createScene;
export function mirror(doc: Document, css: HTMLStyleElement, createScene?:SceneFactory) {
  const scenes=new Map<HTMLCanvasElement,ReturnType<SceneFactory>>();
  let elements = new Map<number, Element>();
  const ids = new WeakMap<Element, number>();
  const brushes = new WeakMap<Element, Brush>();
  function render(raw: string, pendingControls?: ReadonlySet<Element>) {
    if (typeof raw !== "string" || raw.length > 650000) throw Error("size");
    const model: FrameData = JSON.parse(raw);
    const next = new Map<number, Element>();
    let pixels = 0;
    let count = 0,
      canvases = 0;
    function children(root: Element, list: Virtual[], depth: number) {
      if (depth > 46 || !Array.isArray(list)) throw Error("depth");
      let slot = 0;
      for (const node of list) {
        if (++count > 4500) throw Error("size");
        const old = root.childNodes[slot];
        if (typeof node === "string") {
          if (old?.nodeType === 3) {
            if (old.nodeValue !== node) old.nodeValue = node;
          } else root.insertBefore(doc.createTextNode(node), old ?? null);
        } else {
          if (!Array.isArray(node)) throw Error("node");
          const [id, tag, attrs, sub] = node;
          const svg = tag === "svg" || root.namespaceURI === SVG;
          if (!(svg ? svgTags : tags).has(tag)) continue;
          if (!Number.isSafeInteger(id) || next.has(id) || next.size > 1500)
            throw Error("id");
          if (tag === "canvas" && ++canvases > 4) throw Error("canvas");
          let el = elements.get(id);
          if (!el || el.localName !== tag || svg !== (el.namespaceURI === SVG))
            el = svg ? doc.createElementNS(SVG, tag) : doc.createElement(tag);
          next.set(id, el);
          ids.set(el, id);
          const pending = pendingControls?.has(el);
          const select = tag === "select" ? el as HTMLSelectElement : undefined;
          const selection = select && pending ? select.selectedIndex : undefined;
          attributes(el, attrs, pending);
          if (el !== old) root.insertBefore(el, old ?? null);
          if (tag === "canvas") {
            const canvas = el as HTMLCanvasElement;
            pixels += canvas.width * canvas.height;
            if (pixels > 3200000) throw Error("pixels");
          } else children(el, sub, depth + 1);
          if (select) {
            // Updating 'selected' alone does not change a native option that
            // the user has already selected. Resolve it after all children.
            const index = selection ?? Array.from(select.options).findIndex(o => o.defaultSelected);
            if (index >= 0 && index < select.options.length && select.selectedIndex !== index)
              select.selectedIndex = index;
          }
        }
        slot++;
      }
      while (root.childNodes.length > slot) root.lastChild!.remove();
    }
    if (typeof model.style !== "string" || model.style.length > 60000)
      throw Error("style");
    const style = local(model.style) ? anchoredViewport(model.style) : "";
    if (css.textContent !== style) css.textContent = style;
    attributes(doc.body, model.body ?? []);
    children(doc.body, model.tree, 0);
    elements = next;
    if (!Array.isArray(model.drawing) || model.drawing.length > 9000)
      throw Error("drawing");
    for(const [canvas,scene] of scenes)if(!doc.body.contains(canvas)){scene.dispose();scenes.delete(canvas)}
    const changed = new Set<HTMLCanvasElement>();
    let sceneUpdates=0;
    for (const [id, op, ...args] of model.drawing) {
      const el = elements.get(id);
      if (!el || el.localName !== "canvas") continue;
      if(op==="scene"){
        if(!createScene||++sceneUpdates>8)throw Error("scene");
        const canvas=el as HTMLCanvasElement;
        let scene=scenes.get(canvas);
        if(!scene){scene=createScene(canvas);scenes.set(canvas,scene)}
        scene.render(args[0]);
        changed.add(canvas);
        continue;
      }
      let brush = brushes.get(el);
      if (!brush) {
        const ctx = (el as HTMLCanvasElement).getContext("2d");
        if (!ctx) throw Error("canvas");
        brush = { ctx, paints: new Map(), depth: 0 };
        brushes.set(el, brush);
      }
      paint(brush, op, args);
      changed.add(brush.ctx.canvas);
    }

    // With scripts disabled, browsers display canvas fallback content even
    // when the parent drew pixels successfully. Only our own PNG may enter
    // this fallback. Never accept an image or URL supplied by the guest.
    for (const canvas of changed) {
      let picture = canvas.firstElementChild as HTMLImageElement | null;
      if (!picture) {
        picture = doc.createElement("img");
        picture.alt = "";
        picture.draggable = false;
        picture.style.cssText =
          "display:block;width:100%;height:100%;pointer-events:none";
        canvas.appendChild(picture);
      }
      picture.src = canvas.toDataURL("image/png");
    }
    return Number.isFinite(model.wake) ? model.wake : -1;
  }
  return {
    render,
    dispose:()=>{for(const scene of scenes.values())scene.dispose();scenes.clear()},
    id: (e: Element) => ids.get(e),
    element: (id: number) => elements.get(id),
    boxes: () =>
      Array.from(elements)
        .slice(0, 150)
        .map(([id, e]) => {
          const b = e.getBoundingClientRect();
          return [id, b.x, b.y, b.width, b.height];
        }),
  };
}
