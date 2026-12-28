import { readObject } from "./collectionAI.ts";
import { readZS } from "./noteIntake.ts";

// Only an explicit command at the beginning of the user's new message may
// create one pending draft. Never interpret assistant text, citations or history.
export function draftCommand(q:string) {
  return /^(?:\/create_note(?=\s|$)|(?:请|请帮我|帮我)?\s*(?:调用|使用)\s*(?:知时\s*(?:[（(]\s*zhishi\s*[）)])?|zhishi)\s*(?:的|[.:：/])?\s*[\x60“「]?create_note\b)/i.test(q.trim());
}

export function draftPrompt(q:string) {
  return [
    "你是知时草稿的参数生成器。知时主窗口负责调用 create_note。仅依据本条消息生成一份草稿，不调用工具、不访问其他资料、不生成回执。",
    "只返回一个 JSON 对象。字段 title（标题字符串）、category（由大到小的分区名数组）、tags（字符串数组）、blocks（按原顺序保留所有问答）。",
    '每一组问答用 {"type":"qa","question":"问题","answer":"回答"}，一般正文用 {"type":"markdown","content":"原文"}。不要修改数值和结论。资料不足时只返回 {}。',
    JSON.stringify(q),
  ].join("\n");
}

export function draftArguments(reply:string) {
  try {
    const {title,category,tags,blocks,content}=readObject(reply);
    const data={title,category,tags,blocks:blocks??(typeof content==="string"?[{type:"markdown",content}]:undefined)};
    readZS(JSON.stringify({format:"zhishi-note",version:1,...data}),"知时 MCP");
    return data;
  } catch {throw Error("模型没有返回有效笔记草稿，请提供标题和正文后重试。");}
}

export function draftReceipt(result:{status:string;draftId:string}) {
  if(!["queued","duplicate"].includes(result.status) || !/^[a-f0-9]{32}$/.test(result.draftId))
    throw Error("未取得提交回执，请检查 MCP 收件箱。");
  return (result.status==="queued"?"已提交 1 份草稿":"已有相同草稿，本次未重复提交")+
    "，等待确认。\n\n草稿编号 \x60"+result.draftId+"\x60\n\n打开上方 **MCP → 待确认**，核对后保存到知识笔记。";
}
