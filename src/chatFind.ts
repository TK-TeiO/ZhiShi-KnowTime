import { useLayoutEffect, useState, type RefObject } from "react";
import type { Thread } from "./conversations";

type Hit = { message: number; range: Range };
type Query = { thread: string; term: string; answer?:number };
type Result = { query: Query; hits: Hit[]; cursor: number; reveal: boolean };

// Match the rendered text, including words split by inline Markdown. Never
// join two paragraphs, table cells or messages. Keep offsets in UTF-16, as
// required by DOM Range, even when letter case changes the string length.
function scan(root: HTMLElement, term: string) {
  const pattern = new RegExp(term.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&").replace(/\s+/g,"\\s+"), "giu");
  const hits: Hit[] = [];
  for (const body of root.querySelectorAll(".chat-turn > :is(.me, .answer)")) {
    const message = Number(body.parentElement!.id.slice(4));
    let text = "";
    const parts: { node: Text; offset: number }[] = [];
    function flush() {
      let part = 0;
      for (const match of text.matchAll(pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        while (parts[part + 1]?.offset <= start) part++;
        const first = parts[part];
        while (parts[part + 1]?.offset < end) part++;
        const last = parts[part];
        const range = new Range();
        range.setStart(first.node, start - first.offset);
        range.setEnd(last.node, end - last.offset);
        hits.push({ message, range });
      }
      text = "";
      parts.length = 0;
    }
    function visit(node: Node) {
      if (node instanceof Text) {
        if (node.length) {
          parts.push({ node, offset: text.length });
          text += node.data;
        }
        return;
      }
      if (!(node instanceof HTMLElement)) return;
      if (
        node.matches(
          '[data-search-ignore], [hidden], [aria-hidden="true"], .ks-buttons, .ks-line > span, .ks-list button > span',
        )
      ) return;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return;
      const boundary = node.tagName === "BR" || style.display !== "inline";
      if (boundary && text) flush();
      node.childNodes.forEach(visit);
      if (boundary && text) flush();
    }
    visit(body);
    if (text) flush();
  }
  return hits;
}

export function revealMatch(root: HTMLElement, range: Range) {
  const box = range.getClientRects()[0];
  if (!box) return;
  root.scrollTop +=
    box.top - root.getBoundingClientRect().top - root.clientHeight / 2;
  const pane = range.startContainer.parentElement?.closest("pre, table");
  if (!pane || pane.scrollWidth <= pane.clientWidth) return;
  const bounds = pane.getBoundingClientRect();
  if (box.left < bounds.left || box.right > bounds.right)
    pane.scrollLeft +=
      box.left - bounds.left - Math.max(0, (pane.clientWidth - box.width) / 2);
}

export function useChatFind(
  history: RefObject<HTMLDivElement | null>,
  { id, messages }: Thread,
) {
  const [query, setQuery] = useState<Query>();
  const [result, setResult] = useState<Result>();
  const finding = query?.thread === id;
  const matches = finding && result?.query === query ? result : undefined;
  const hits = matches?.hits;
  const cursor = matches?.cursor ?? 0;
  const hit = hits?.[cursor];

  function searchFor(term?: string, thread = id, answer?:number) {
    setQuery(term === undefined ? undefined : { thread, term, answer });
  }
  function startFind() {
    setQuery((q) => (q?.thread === id ? q : { thread: id, term: "" }));
  }
  function move(delta: number) {
    setResult((prev) => {
      const n = prev?.hits.length;
      if (!prev || !n) return prev;
      return { ...prev, cursor: (prev.cursor + delta + n) % n, reveal: true };
    });
  }

  useLayoutEffect(() => {
    const root = history.current;
    const term = query?.term.trim();
    if (query && query.thread !== id) setQuery(undefined);
    if (!root || !query || query.thread !== id || !term) {
      setResult(undefined);
      return;
    }
    const refresh = () => {
      const hits = scan(root, term);
      setResult((prev) => {
        const prior = prev?.query === query ? prev.hits[prev.cursor] : undefined;
        // A live demonstration may add/remove matches above the reader.
        // Keep the same occurrence without taking over manual scrolling.
        const kept = prior
          ? hits.findIndex(
              ({ range }) =>
                range.startContainer === prior.range.startContainer &&
                range.startOffset === prior.range.startOffset,
            )
          : -1;
        const answer=query.answer;
        const target=answer===undefined?-1:hits.findIndex(h=>h.message===answer||h.message===answer-1);
        const cursor = kept>=0?kept:Math.max(0,target);
        return { query, hits, cursor, reveal: prev?.query !== query && (answer===undefined||target>=0) };
      });
    };
    refresh();
    const observer = new MutationObserver(refresh);
    root.querySelectorAll(".ks-demo").forEach((demo) =>
      observer.observe(demo, {
        childList: true,
        characterData: true,
        subtree: true,
      }),
    );
    return () => observer.disconnect();
  }, [history, id, messages, query]);

  useLayoutEffect(() => {
    if (!hits?.length || !window.CSS?.highlights) return;
    const all = new Highlight();
    for (const hit of hits) all.add(hit.range);
    CSS.highlights.set("chat-match", all);
    return () => {
      CSS.highlights.delete("chat-match");
    };
  }, [hits]);

  useLayoutEffect(() => {
    if (!hit || !window.CSS?.highlights) return;
    const active = new Highlight(hit.range);
    active.priority = 1;
    CSS.highlights.set("chat-current", active);
    return () => {
      CSS.highlights.delete("chat-current");
    };
  }, [hit]);

  return {
    finding,
    term: finding ? query.term : "",
    startFind,
    searchFor,
    move,
    count: hits?.length ?? 0,
    cursor,
    focus: hit?.message,
    matches,
  };
}
