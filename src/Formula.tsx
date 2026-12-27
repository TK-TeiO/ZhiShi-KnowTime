import { useLayoutEffect, useRef, memo } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

// 每次独立解析，宏不跨公式共享。禁用需要信任的命令并限制扩展规模。
export default memo(function Formula({
  tex,
  block = false,
}: {
  tex: string;
  block?: boolean;
}) {
  const root = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = root.current!;
    node.classList.remove("nf-error");
    node.removeAttribute("title");
    try {
      if (tex.length > 6000) throw Error();
      if (!tex.trim()) {
        node.textContent = "输入 LaTeX 公式";
        return;
      }
      katex.render(tex, node, {
        displayMode: block,
        throwOnError: true,
        trust: false,
        maxExpand: 500,
        maxSize: 20,
        strict: "ignore",
        output: "htmlAndMathml",
      });
    } catch {
      node.title =
        tex.length > 6000
          ? "公式过长，已保留源码"
          : "公式暂时无法排版，请检查命令和括号";
      node.textContent = tex;
      node.classList.add("nf-error");
    }
  }, [tex, block]);
  return (
    <span ref={root} className={block ? "nf-math nf-display" : "nf-math"} />
  );
});
