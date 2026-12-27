import { parseBody } from "./noteFormat.ts";
import { mathText } from "./richBlocks.ts";
import { referenceUrl, pieceFor, type Excerpt, type Piece } from "./excerpts.ts";

// The host supplies a detached template. Only walk its contents; never adopt
// pasted nodes into the document, follow links, or fetch image URLs.
export function richCopy(root: ParentNode, links = false) {
  let count = 0;
  function render(n: Node, depth = 0): string {
    if (++count > 30000 || depth > 64) throw Error("内容层级过多，请分段复制。");
    if (n.nodeType === 3) return (n.nodeValue || "").replace(/[\r\n\t ]+/g, " ");
    if (n.nodeType !== 1) return "";
    const el = n as HTMLElement;
    const tag = el.localName.toLowerCase();
    if (/^(script|style|form|input|button|select|textarea|template|audio|video|object|head|noscript|link|meta)$/.test(tag) ||
        el.hidden || el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" ||
        /(?:display:\s*none|visibility:\s*hidden|opacity:\s*0(?:\D|$))/i.test(el.getAttribute("style") || "")) return "";
    if (tag === "br") return "\n";
    if (tag === "img" && (el.getAttribute("width") === "1" || el.getAttribute("height") === "1")) return "";
    if (tag === "img" || tag === "canvas" || tag === "iframe" || tag === "svg")
      return "\n\n〔待补图〕\n\n";
    const tex = (el.classList?.contains("katex") || tag === "math")
      ? el.querySelector('annotation[encoding="application/x-tex"]')?.textContent : "";
    if (tex) return "$" + tex.trim() + "$";
    if (tag === "pre") {
      const code = el.querySelector("code") || el;
      const lang = code.className?.match?.(/language-([a-z0-9+#_-]+)/i)?.[1] || "";
      const raw = (code.textContent || "").replace(/\n$/, "");
      const fence = "~".repeat((raw.match(/~{3,}/g) || []).reduce((a, b) => Math.max(a, b.length + 1), 3));
      return "\n\n" + fence + lang + "\n" + raw + "\n" + fence + "\n\n";
    }
    if (tag === "table") {
      const rows = [...el.querySelectorAll("tr")].map(row => [...row.children]
        .filter(cell => /^(td|th)$/i.test(cell.localName))
        .map(cell => render(cell, depth + 1).trim().replace(/\n/g, " ").replace(/\|/g, "\\|")));
      if (!rows.length || !rows[0].length || rows.some(row => row.length !== rows[0].length) ||
          el.querySelector("[rowspan],[colspan]")) {
        if (links && rows.length) return "\n\n"+rows.map(row=>row.join(" · ")).join("\n\n")+"\n\n";
        return "\n\n〔待补图〕\n\n";
      }
      rows.splice(1, 0, rows[0].map(() => "---"));
      return "\n\n" + rows.map(row => "| " + row.join(" | ") + " |").join("\n") + "\n\n";
    }
    const s = [...el.childNodes].map(child => render(child, depth + 1)).join("");
    if (!s.trim()) return s;
    if (links && tag === "a") {
      const href = referenceUrl(el.getAttribute("href") || "");
      if(href && !/[()]/.test(href) && !/[\[\]]/.test(s)) return "[" + s + "](" + href + ")";
    }
    if (tag === "strong" || tag === "b") return "**" + s + "**";
    if (tag === "code") return "\x60" + s + "\x60";
    if (/^h[1-6]$/.test(tag)) return "\n\n" + "#".repeat(Number(tag[1])) + " " + s.trim() + "\n\n";
    if (tag === "li") return (el.parentElement?.localName === "ol" ? "1. " : "- ") + s.trim() + "\n";
    if (/^(p|div|article|section|ol|ul|blockquote)$/.test(tag)) return "\n\n" + s.trim() + "\n\n";
    return s;
  }
  return [...root.childNodes].map(n => render(n)).join("").trim();
}

export function copyPieces(plain: string, html: string, source: Excerpt["source"], root?: ParentNode): Piece[] {
  if (plain.length > 350000 || html.length > 2000000) throw Error("内容较长，请分段复制。");
  let text = plain.trim();
  if (html && !/^(?:[ \t]*(?:#{1,6} |~{3}|\x60{3}|\|.+\|))|\$[^$\n]+\$/m.test(text)) {
    if (!root) {
      const template = document.createElement("template");
      template.innerHTML = html;
      root = template.content;
    }
    text = richCopy(root) || text;
  }
  const p = pieceFor(text, source);
  if (!p.answer) return [];
  // Keep the order of image slots even for a long answer with several figures.
  const split = p.answer.split(/〔待补图[^〕]*〕/g);
  if (split.length > 101) throw Error("图片较多，请分段复制。");
  const pieces: Piece[] = [];
  split.forEach((part, index) => {
    const missing = index < split.length - 1;
    if (!part.trim() && !missing) return;
    const item = pieceFor(part, source);
    if (parseBody(item.answer).clips.length || parseBody(mathText(item.answer), true).clips.length)
      throw Error("剪贴板中包含交互程序，请只摘录文字或画面。");
    if (missing) {
      item.missing = true;
      item.excerpt.imageAfter = true;
    }
    pieces.push(item);
  });
  return pieces;
}
