// Only an explicit, complete program fence runs. Regular HTML and JS
// examples are always code, even if copied from other conversations.
export type Program = { kind: "program"; title: string; html: string };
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
