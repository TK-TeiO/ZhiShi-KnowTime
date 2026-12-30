// Only an in-memory preview. The validated reply is delivered separately.
export type Stage =
  | "starting"
  | "waiting"
  | "thinking"
  | "reconnecting"
  | "finishing"
  | "compatibility";
export type ProgressEvent = Stage | { delta: string } | { reset: true };

// Neither the per-request metadata line nor half a diagram should flash as JSON.
// Withhold a possible prefix even when it straddles several transport frames.
export function previewText(text: string, marker?: string) {
  if (marker) {
    const start = text.indexOf(marker);
    if (start !== -1) text = text.slice(0, start);
    else {
      const tail = text.lastIndexOf("Z");
      if (tail >= 0 && marker.startsWith(text.slice(tail)))
        text = text.slice(0, tail);
    }
  }
  const fence =
    /^(?:[ \t]{0,3})(~{3,}|`{3,})[ \t]*(?:zhishi-(?:ui|steps|app)\b|(?:json)?[ \t]*\r?\n\s*\{(?=[^{}]{0,1000}"zhishi"\s*:\s*1\b))/gim;
  for (const start of text.matchAll(fence)) {
    const closing = new RegExp(
      "^ {0,3}" + start[1][0] + "{" + start[1].length + ",}[ \\t]*\\r?$",
      "m",
    );
    const after = text.slice(start.index + start[0].length);
    const end = closing.exec(after);
    // Mount stateful exercises only once, after the final answer is validated.
    if (!end || /"kind"\s*:\s*"(?:page-replacement|quiz|sorting|function-plot)"/.test(after.slice(0, end.index))) {
      return { text: text.slice(0, start.index).trimEnd(), diagram: true };
    }
    // A completed closing fence is not the start of a new partial marker.
    if (end.index + end[0].length === after.length)
      return { text: text.trimEnd(), diagram: false };
  }
  const tail = text.lastIndexOf("\n") + 1;
  if (
    /^ {0,3}(?:`{1,3}|~{1,3})[ \t]*(?:z|zh|zhi|zhis|zhish|zhishi|zhishi-|zhishi-s|zhishi-st|zhishi-ste|zhishi-step|zhishi-u|zhishi-a|zhishi-ap)?$/i.test(
      text.slice(tail),
    )
  )
    text = text.slice(0, tail);
  return { text: text.trimEnd(), diagram: false };
}

// Updates stay inside the pending bubble. A background tab has no subscriber
// and needs no layout work. On return it picks up the latest snapshot.
export function replyBuffer(marker?: string, onFirstText?: () => void) {
  let raw = "",
    closed = false;
  let snapshot = previewText("", marker);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  function flush() {
    timer = undefined;
    if (closed) return;
    const next = previewText(raw, marker);
    if (snapshot.text === next.text && snapshot.diagram === next.diagram)
      return;
    if (next.text && !snapshot.text) onFirstText?.();
    snapshot = next;
    listeners.forEach((fn) => fn());
  }
  return {
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    read: () => snapshot,
    receivedChars: () => raw.length,
    receive(event: Exclude<ProgressEvent, Stage>) {
      if (closed) return;
      if ("reset" in event) {
        raw = "";
        clearTimeout(timer);
        flush();
      } else if (event.delta) {
        const first = !raw;
        raw += event.delta;
        if (first) flush();
        else if (timer === undefined)
          timer = setTimeout(flush, raw.length < 4000 ? 48 : 125);
      }
    },
    close() {
      closed = true;
      clearTimeout(timer);
      raw = "";
      listeners.clear();
    },
  };
}

// Browser preview can only call a CORS-enabled custom endpoint.
export async function readBrowserChat(
  response: Response,
  notify: (event: ProgressEvent) => void,
) {
  if (!response.body) throw Error("未收到回答");
  const reader = response.body
    .pipeThrough(new TextDecoderStream("utf-8", { fatal: true }))
    .getReader();
  let buffer = "",
    data = "",
    answer = "",
    whole = false,
    done = false,
    finished = false,
    size = 0;
  function frame() {
    const pending = data.trim();
    data = "";
    if (!pending) return;
    if (pending === "[DONE]") {
      done = true;
      return;
    }
    let value;
    try {
      value = JSON.parse(pending);
    } catch {
      throw Error("无法读取问答响应，请检查接口格式。");
    }
    if (value?.error || !Array.isArray(value?.choices))
      throw Error("服务未能完成回答");
    const choice = value.choices.find(
      (c: { index?: number }) => (c?.index ?? 0) === 0,
    );
    if (!choice) return;
    if (choice.finish_reason && choice.finish_reason !== "stop")
      throw Error("回答未完整生成，请重试或缩短问题。");
    if (choice.finish_reason === "stop") finished = true;
    if (typeof choice.message?.content === "string") {
      answer = choice.message.content;
      finished = true;
    } else if (
      typeof choice.delta?.content === "string" &&
      choice.delta.content
    ) {
      answer += choice.delta.content;
      notify({ delta: choice.delta.content });
    }
  }
  function line(s: string) {
    if (whole || (!data && s.trimStart().startsWith("{"))) {
      whole = true;
      data += s + "\n";
    } else if (s.startsWith("data:"))
      data += s.slice(5).replace(/^ /, "") + "\n";
    else if (!s) frame();
  }
  try {
    while (!done) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > 8_000_000) throw Error("回答过长，请尝试分次提问。");
      buffer += next.value;
      const parts = buffer.split(/\r\n|\r(?!$)|\n/);
      buffer = parts.pop()!;
      for (const item of parts) {
        line(item);
        if (done) break;
      }
    }
    if (!done && buffer) line(buffer.replace(/\r$/, ""));
    if (!done && data) frame();
    if (!done && !finished) throw Error("回答中断，未保存不完整的内容。");
    if (!answer.trim()) throw Error("未收到回答正文");
    return answer;
  } finally {
    void reader.cancel().catch(() => {});
  }
}
