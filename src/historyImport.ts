import { firstLine, pieceFor, staticText, type Piece } from "./excerpts.ts";
import type { Intake } from "./noteIntake.ts";

type ObjectMap = Record<string,unknown>;
const obj = (v: unknown): ObjectMap => v && typeof v==="object" && !Array.isArray(v) ? v as ObjectMap : {};
const string = (v:unknown) => typeof v === "string" ? v.trim() : "";
const array = (v:unknown):unknown[]=>Array.isArray(v) ? v : [];

function chatGPT(item: ObjectMap): Intake | undefined {
  const nodes = obj(item.mapping), visited = new Set<string>(), chain: ObjectMap[] = [];
  let id = string(item.current_node);
  // Other children may contain abandoned drafts. Never enumerate siblings.
  while (id) {
    if (visited.has(id) || !Object.hasOwn(nodes,id)) return;
    visited.add(id);
    const node = obj(nodes[id]);
    chain.push(obj(node.message));
    id = string(node.parent);
  }
  const pieces: Piece[] = [];
  let question = "", missing = false;
  const flush = (answer = "") => {
    if (!question && !answer && !missing) return;
    const p = pieceFor(answer || question || "待补图","ChatGPT 官网");
    if (question && answer) {
      p.question = staticText(question);
      p.excerpt.role="问答";
    } else if (question) p.excerpt.role = "题目";
    if (missing) p.missing=true;
    pieces.push(p);
    question = ""; missing=false;
  };
  for (const m of chain.reverse()) {
    const role = obj(m.author).role, content = obj(m.content);
    if (!["user","assistant"].includes(string(role)) || obj(m.metadata).is_visually_hidden_from_conversation ||
        (m.recipient && m.recipient!=="all") || (m.channel && m.channel!=="final") ||
        (content.content_type && !["text","multimodal_text"].includes(string(content.content_type)))) continue;
    if (role==="user") flush();
    const parts = array(content.parts);
    missing ||= parts.some(p=>obj(p).content_type==="image_asset_pointer");
    const text = parts.map(string).filter(Boolean).join("\n");
    if (role==="user") question=text;
    else if (text || missing) flush(text);
  }
  flush();
  if (pieces.length) return {pieces, title:firstLine(staticText(string(item.title))) || firstLine(pieces[0].question || pieces[0].answer) || "ChatGPT 摘录",tags:[],category:""};
}

function plain(html:string, root?: Element) {
  const node = root || inert(html);
  node.querySelectorAll("script,style,noscript,svg,iframe,object,template").forEach(e=>e.remove());
  node.querySelectorAll("br,p,li,div,tr,h1,h2,h3,pre").forEach(e=>e.after("\n"));
  return (node.textContent || "").replace(/[ \t]+\n/g,"\n").replace(/\n{3,}/g,"\n\n").trim();
}
function inert(html:string) {
  // Never insert Takeout markup into the live document, even for preview.
  const template = document.createElement("template");
  template.innerHTML=html;
  return template.content;
}
function gemini(prompt:string, answer:string): Intake | undefined {
  const q=staticText(prompt.replace(/^(?:Prompted\b|提问了|提示了|詢問了|已提问|输入了提示)[\s：:]*/i,""));
  if (!q) return;
  const p=pieceFor(answer || q, "Gemini 官网");
  if (answer) {
    p.question=q;
    p.excerpt.role="问答";
  } else p.excerpt.role="题目";
  return {title:firstLine(q) || "Gemini 摘录",pieces:[p],tags:[],category:""};
}
const prompted = /^(?:Prompted\b|提问了|提示了|詢問了|已提问|输入了提示)/i;
export function historyFrom(text:string) {
  const items:Intake[]=[];
  let skipped=0;
  function add(entry?:Intake) {
    if (!entry || entry.pieces.length>2048) { skipped++; return; }
    if (items.length>=10000) throw Error("对话超过一万条，请按文件分批选择。");
    items.push(entry);
  }
  if (/^\s*</.test(text)) {
    const dom=inert(text);
    for (const cell of dom.querySelectorAll(".outer-cell")) {
      const body=cell.querySelector(".content-cell");
      if (!body || !/gemini|bard/i.test(cell.querySelector(".header-cell")?.textContent || "") &&
          !prompted.test(body.textContent?.trim() || "")) { skipped++; continue; }
      const raw=plain("",body);
      const lines=raw.split(/\n+/);
      const date=lines.findIndex(v=>/\b\d{4}\b|[12]\d{3}年/.test(v) && /\d{1,2}:\d{2}/.test(v));
      if (date>=1) add(gemini(lines.slice(0,date).join("\n"),lines.slice(date+1).join("\n").trim()));
      else add(gemini(lines[0],lines.slice(1).join("\n").trim()));
    }
  } else {
    let data;
    try {data=JSON.parse(text.replace(/^\uFEFF/,""));} catch {throw Error("历史文件不是完整的 JSON。");}
    for (const raw of Array.isArray(data)?data:[data]) {
      const row=obj(raw), title=string(row.title);
      if (row.mapping) add(chatGPT(row));
      else if (title && (prompted.test(title) || /gemini|bard/i.test(string(row.header)))) {
        const answers=array(row.safeHtmlItem).map(v=>string(obj(v).html)).filter(Boolean);
        add(gemini(title, answers.map(html=>plain(html)).join("\n") || string(row.response)));
      } else skipped++;
    }
  }
  return {items,skipped};
}

export function combine(items:Intake[]):Intake {
  if (items.length===1) return items[0];
  return {title:items[0].title + " 等 " + items.length + " 段记录", category:"",tags:[],
    pieces:items.flatMap(i=>i.pieces)};
}
