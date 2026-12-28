import { useEffect, useRef, useState } from "react";
import { Check, CodeXml, Copy, WrapText } from "lucide-react";
import "./studyCode.css";
import { offlineHint, readProgram } from "./programFormat";
import { SmartUI } from "./SmartUI";

const names = new Map([
  ["js", "JavaScript"],
  ["javascript", "JavaScript"],
  ["ts", "TypeScript"],
  ["typescript", "TypeScript"],
  ["tsx", "TSX"],
  ["jsx", "JSX"],
  ["py", "Python"],
  ["python", "Python"],
  ["c", "C"],
  ["cpp", "C++"],
  ["c++", "C++"],
  ["csharp", "C#"],
  ["c#", "C#"],
  ["java", "Java"],
  ["go", "Go"],
  ["rust", "Rust"],
  ["json", "JSON"],
  ["sql", "SQL"],
  ["html", "HTML"],
  ["css", "CSS"],
  ["bash", "Bash"],
  ["powershell", "PowerShell"],
  ["text", "纯文本"],
  ["plaintext", "纯文本"],
]);

function languageLabel(language: string) {
  if (!/^[\p{L}\p{N}._#+:-]{1,64}$/u.test(language)) return "纯文本";
  return names.get(language.toLowerCase()) ?? language;
}

type CopyState = "idle" | "pending" | "copied" | "manual";

export function StudyCode({
  language,
  source,
}: {
  language: string;
  source: string;
}) {
  const label = languageLabel(language);
  const [running, run] = useState<string>();
  const preview =
    /^(html|htm|)$/i.test(language) && readProgram("zhishi-app", source);
  const hint=language==="zhishi-app"
    ?"未识别为可运行的离线演示，已保留源码。请检查 HTML、body 标签是否完整，内容是否超过 18 万字符。"
    :preview&&running!==source?offlineHint(source):"";
  const code = useRef<HTMLElement>(null);
  const [wrap, setWrap] = useState(false);
  const [status, setStatus] = useState<CopyState>("idle");
  const copied = status === "copied";
  const pending = status === "pending";

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setStatus("idle"), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy(button: HTMLButtonElement) {
    if (pending) return;
    setStatus("pending");
    try {
      await navigator.clipboard.writeText(source);
      setStatus("copied");
    } catch {
      // 等待授权时用户可能已经转到别处，避免覆盖新的选区。
      if (code.current && document.activeElement === button)
        window.getSelection()?.selectAllChildren(code.current);
      setStatus("manual");
    }
  }

  return (
    <div className="ks-code">
      <div className="ks-codebar" data-search-ignore>
        <div className="ks-language" title={label}>
          <CodeXml aria-hidden="true" />
          <span>{label}</span>
        </div>
        {preview && (
          <button
            type="button"
            aria-pressed={running === source}
            onClick={() => run(running === source ? undefined : source)}
          >
            {running === source ? "关闭演示" : "隔离预览"}
          </button>
        )}
        <button
          type="button"
          aria-pressed={wrap}
          title={wrap ? "取消自动换行" : "自动换行"}
          onClick={() => setWrap(!wrap)}
        >
          <WrapText aria-hidden="true" />
          换行
        </button>
        <button
          type="button"
          className="ks-copy"
          data-copied={copied}
          title={source ? "复制代码" : "代码块为空"}
          disabled={!source}
          aria-disabled={pending}
          onClick={(event) => copy(event.currentTarget)}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span aria-live="polite">
            {copied ? "已复制" : pending ? "复制中" : "复制代码"}
          </span>
        </button>
        {status === "manual" && (
          <span className="ks-copy-help" role="status">
            自动复制受限，可按 Ctrl + C 复制选中的代码。
          </span>
        )}
      </div>
      {hint&&<div className="ns-hint" data-search-ignore>{hint}</div>}
      {preview && running === source ? (
        <SmartUI spec={preview} />
      ) : (
        <pre className="ks-source" data-wrap={wrap} tabIndex={0}>
          <code ref={code}>{source}</code>
          {/* 末行留空时让浏览器保留其行高，避免手动选区吞掉末尾换行。 */}
          {(!source || source.endsWith("\n")) && <br aria-hidden="true" />}
        </pre>
      )}
    </div>
  );
}
