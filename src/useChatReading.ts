import { useLayoutEffect, useState, type RefObject } from "react";
import type { Thread } from "./conversations";
import { readingTarget, type ReadPosition } from "./chatReading";

// Messages and Markdown blocks are in reading order. Record only their
// indices and viewport offset so switching threads retains no DOM or text.
function firstBelow(nodes: HTMLCollection, y: number) {
  let lo = 0;
  let hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (nodes[mid].getBoundingClientRect().bottom <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function anchorAt(el: HTMLElement) {
  const rows = el.querySelector(".chat-feed")?.children;
  if (!rows?.length) return;
  const top = el.getBoundingClientRect().top;
  const index = firstBelow(rows, top + 32);
  const turn = rows[index]?.querySelector(".chat-turn");
  if (!turn) return;
  const offset = turn.getBoundingClientRect().top - top;
  const blocks = turn.querySelector(".answer, .me")?.children;
  // Keep headings at the top on explicit history jumps. Inside a long
  // answer, pin the paragraph near the middle where search places its hit.
  if (!blocks?.length || (offset >= -4 && !turn.classList.contains("hit")))
    return { index, offset };
  const block = firstBelow(blocks, top + el.clientHeight / 2 + 2);
  const node = blocks[block];
  if (!node) return { index, offset };
  return { index, block, offset: node.getBoundingClientRect().top - top };
}

function restore(el: HTMLElement, saved: ReadPosition, searching: boolean) {
  if (saved.atEnd && !searching) {
    // Reveal the first screen without pushing the beginning out of sight.
    const live = !saved.followLive && el.querySelector(".chat-stream .answer");
    if (live) {
      const top =
        live.getBoundingClientRect().top - el.getBoundingClientRect().top;
      el.scrollTop += Math.max(0, top - 44);
    } else el.scrollTop = el.scrollHeight;
    return;
  }
  const anchor = saved.anchor;
  if (anchor) {
    const turn = el.querySelector("#msg-" + anchor.index);
    const node =
      anchor.block === undefined
        ? turn
        : turn?.querySelector(".answer, .me")?.children[anchor.block];
    if (node) {
      const offset =
        node.getBoundingClientRect().top - el.getBoundingClientRect().top;
      if (Math.abs(offset - anchor.offset) > 0.5)
        el.scrollTop += offset - anchor.offset;
      return;
    }
  }
  el.scrollTop = saved.top;
}

export function useChatReading(
  history: RefObject<HTMLDivElement | null>,
  positions: Map<string, ReadPosition>,
  { id, messages }: Thread,
  searching: boolean,
) {
  const count = messages.length;
  const last = messages[count - 1];
  const [away, setAway] = useState(false);
  const [unseen, setUnseen] = useState(false);

  function save(
    notify = positions.get(id)?.unseen ?? false,
    follow = positions.get(id)?.followLive,
  ) {
    const el = history.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atEnd = gap <= 6;
    const answer = notify
      ? el.querySelector<HTMLElement>("#msg-" + (count - 1))
      : null;
    const unseen =
      !!answer &&
      !atEnd &&
      answer.getBoundingClientRect().top >=
        el.getBoundingClientRect().bottom - 26;
    positions.set(id, {
      top: el.scrollTop,
      anchor: atEnd && !searching ? undefined : anchorAt(el),
      count,
      atEnd,
      followLive: !!follow && atEnd && last?.role === "user",
      unseen,
    });
    setAway(gap > 45);
    setUnseen(unseen);
  }
  function bottom(follow = false) {
    const el = history.current;
    if (el) el.scrollTop = el.scrollHeight;
    save(false, follow);
  }
  function jumpTo(index: number, flash = false) {
    const el = history.current;
    const turn = el?.querySelector<HTMLElement>("#msg-" + index);
    if (!turn || !el) return;
    el.scrollTop +=
      turn.getBoundingClientRect().top - el.getBoundingClientRect().top - 18;
    save();
    if (flash && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      turn.animate(
        [
          { backgroundColor: "var(--mint)" },
          { backgroundColor: "transparent" },
        ],
        { duration: 1050 },
      );
    }
  }

  useLayoutEffect(() => {
    const el = history.current;
    if (!el) return;
    const previous = positions.get(id);
    const target = readingTarget(previous, count, last?.role);
    if (target === "restore" || target === "notify") {
      if (previous) restore(el, previous, searching);
      save(target === "notify" || previous?.unseen);
    } else if (target === "answer" && !previous?.followLive) jumpTo(count - 1);
    else bottom();
  }, [id, count, last]);

  useLayoutEffect(() => {
    const el = history.current;
    if (!el) return;
    // 输入框、侧栏或窗口变化时，只有本来就在末尾的读者才保持贴底。
    const observer = new ResizeObserver(() => {
      const saved = positions.get(id);
      if (saved) restore(el, saved, searching);
      save();
    });
    observer.observe(el);
    // The transcript can grow without resizing its scroll container.
    const feed = el.querySelector(".chat-feed");
    if (feed) observer.observe(feed);
    return () => observer.disconnect();
  }, [id, count, searching]);

  return { away, unseen, bottom, jumpTo, save };
}
