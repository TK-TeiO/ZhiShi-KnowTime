import { localKnowledge, withoutAddresses } from "./answerKnowledge.ts";
import { copyPieces } from "./excerptPaste.ts";
import { firstLine, staticText } from "./excerpts.ts";
import { readZS, type Intake } from "./noteIntake.ts";
import { richTree } from "./richBlocks.ts";

type Source = "ChatGPT 官网" | "Gemini 官网";

// “收藏”可能直接写入，遇到常见凭据时不回显正文，也不将它截成标题。
export function checkSecrets(text: string) {
  if (/\b(?:sk-[\w-]{16,}|AIza[\w-]{30,}|gh[pousr]_\w{20,}|github_pat_\w{15,}|Bearer\s+[\w.+/=-]{20,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(text) ||
      /(?:api[ _-]?key|token|password|secret|密钥|密码|口令)["']?\s*[:=：]\s*["']?[\w.+/=-]{8,}(?![\w.+/=(-])/i.test(text))
    throw Error("内容疑似包含密钥或密码，请移除后再收藏。");
}

function hasContent(text: string) {
  return /[\p{L}\p{N}\p{S}]/u.test(text
    .replace(/〔待补图[^〕]*〕|〔已省略链接〕/g, "")
    .replace(/^[ \t]*(?:\x60{3,}|~{3,})[^\n]*$/gm, ""));
}

// 仅在整段看起来是知时交换稿时解析，普通 JSON 示例和问答中的指令保留原文。
function draftText(text: string) {
  return /^(?:(?:\x60{3,}|~{3,})(?:json|zhishi-note)?[ \t]*\r?\n\s*)?\{/i.test(text)
    && /"format"\s*:\s*"zhishi-(?:note|plan)"/.test(text);
}

type Block = ReturnType<typeof richTree>["children"][number];
function label(node: Block): string {
  if ("children" in node) return node.children.map(label).join("");
  return "value" in node && node.type !== "html" ? node.value : "";
}

function plainIntake(text: string, html: string, source: Source, root?: ParentNode): Intake {
  // 官网“复制回答”可能同时给出 Markdown 原文和失去公式定界符的富文本。
  const preferText = /\\[([]|\$\$|\*\*.+?\*\*|\x60[^\x60\n]+\x60|\]\(|^[ \t]*(?:[-*+]|\d+\.) /m.test(text);
  let pieces = copyPieces(text, preferText ? "" : html, source, root);
  // A clipboard producer can supply a stale HTML fragment beside the current plain text.
  // Prefer the explicit text when the fragment shares neither its opening nor its ending.
  if (text && html && !preferText) {
    const words=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
    const raw=words(text), formatted=words(pieces.map(p=>p.answer).join(""));
    if (raw && !formatted.includes(raw.slice(0,10)) && !formatted.includes(raw.slice(-10)))
      pieces=copyPieces(text,"",source);
  }
  if (!text && pieces.length === 1 && draftText(pieces[0].answer))
    return readZS(pieces[0].answer, source);

  const sample = pieces.map(p => p.answer).join("\n\n").slice(0, 36000);
  const blocks = richTree(sample).children;
  const lead = blocks.find(b => b.type === "heading") ?? blocks.find(b => b.type === "paragraph") ?? blocks[0];
  const title = firstLine(withoutAddresses(staticText(lead ? label(lead) : "")).trim()) || source + "摘录";
  return { collected: true, title, category: "", tags: localKnowledge(title, sample).tags, pieces };
}

// 浏览器由 copyPieces 在分离的 template 中解析。测试可传入已分离的 DOM。
export function quickIntake(text: string, html: string, source: Source, root?: ParentNode): Intake {
  if (text.length > 2_000_000 || html.length > 2_000_000) throw Error("内容较长，请分段复制。");
  const plain = text.trim();
  checkSecrets(plain);
  const draft = draftText(plain) ? readZS(plain, source) : plainIntake(plain, html, source, root);
  // 覆盖 HTML 中分散的文字和 JSON 转义得到的内容。计划、追加保留标记交给界面预览。
  for (const field of [draft.title, draft.category, ...draft.tags, draft.plan || ""]) checkSecrets(field);
  for (const p of draft.pieces) {
    checkSecrets(p.question);
    checkSecrets(p.answer);
  }
  if (!draft.plan && !draft.pieces.some(p => hasContent(p.answer)))
    throw Error("没有可收藏的文字，请先选中内容或复制官网回答。");
  return draft;
}
