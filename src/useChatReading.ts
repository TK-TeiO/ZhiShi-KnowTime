import { useLayoutEffect, useState, type RefObject } from "react";
import type { Thread } from "./conversations";
import { readingTarget, type ReadPosition } from "./chatReading";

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

  function save(notify = positions.get(id)?.unseen ?? false) {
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
    positions.set(id, { top: el.scrollTop, count, atEnd, unseen });
    setAway(gap > 45);
    setUnseen(unseen);
  }
  function bottom() {
    const el = history.current;
    if (el) el.scrollTop = el.scrollHeight;
    save(false);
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
      el.scrollTop = previous?.top ?? 0;
      save(target === "notify" || previous?.unseen);
    } else if (target === "answer") jumpTo(count - 1);
    else bottom();
  }, [id, count, last]);

  useLayoutEffect(() => {
    const el = history.current;
    if (!el) return;
    // 输入框、侧栏或窗口变化时，只有本来就在末尾的读者才保持贴底。
    const observer = new ResizeObserver(() => {
      const saved = positions.get(id);
      if (saved?.atEnd && !searching) el.scrollTop = el.scrollHeight;
      save();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [id, count, searching]);

  return { away, unseen, bottom, jumpTo, save };
}
