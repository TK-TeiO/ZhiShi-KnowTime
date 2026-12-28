// Only an explicit, complete program fence runs. Regular HTML and JS
// examples are always code, even if copied from other conversations.
export type Program = { kind: "program"; title: string; html: string };
// A static hint for the reader. Never resolve URLs or execute code to probe it.
export function offlineHint(html:string){
  const features:string[]=[];
  if(/<(?:script|img|iframe|audio|video)\b[^>]*\ssrc\s*=\s*["']?(?!["']?data:)[^"'\s>]/i.test(html)||
    /<link\b[^>]*\shref\s*=|@import\s+["']|url\(\s*["']?https?:/i.test(html))features.push("外部资源");
  if(/\b(?:fetch|WebSocket|XMLHttpRequest|EventSource)\s*\(/.test(html))features.push("联网接口");
  if(/\bimport\s*\(|<script\b[^>]*\stype\s*=\s*["']?module/i.test(html))features.push("模块加载");
  return features.length?"检测到可能依赖"+features.join("、")+"。离线演示可能缺少画面或数据，建议改用内嵌资源或本机组件。":"";
}
export function readProgram(name: string, raw: string): Program | undefined {
  if (name !== "zhishi-app" || raw.length > 180000) return;
  const html = raw.trim();
  if (
    !/^(?:<!doctype\s+html\s*>\s*)?<html(?:\s[^>]*)?>/i.test(html) ||
    !/<\/html>$/i.test(html) ||
    !/<body(?:\s[^>]*)?>[\s\S]+<\/body>/i.test(html)
  )
    return;
  const title =
    /<title>\s*([^<>]{1,100})\s*<\/title>/i
      .exec(html)?.[1]
      ?.replace(/\s+/g, " ")
      .trim() || "交互演示";
  return { kind: "program", title, html };
}
