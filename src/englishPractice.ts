// Detect a sentence, including a fragment of a bilingual dictation. Ignore identifiers,
// API names, links, pasted code and quoted examples in an otherwise Chinese question.
export function englishQuestion(input: string) {
  const clean = input
    .replace(/(?:~{3}|`{3})[\s\S]*?(?:~{3}|`{3}|$)|`[^`\n]*`|https?:\/\/\S+|\b\S+@\S+\b/gi, " ")
    .replace(/\b[\w-]+\.(?:ts|tsx|js|py|rs|md|txt|json|exe|com)\b/gi, " ")
    .trim();
  if (!clean || /^(?:import |export |function |const |class |let |(?:npm|git|cargo|node) )|=>|[{};]/m.test(clean)) return false;
  const chinese = /\p{Script=Han}/u.test(clean);
  const text = chinese ? clean.replace(/“[^”]*”|"[^"\n]*"|「[^」]*」/g," ") : clean;
  const matches = text.match(/[A-Za-z]+(?:['’][a-z]+)*/g) ?? [];
  if (!matches.length) return false;
  const words = matches.filter(w => /[a-z]/.test(w) || /^(?:I|A|HOW|WHAT|IS|DO|CAN|YOU|WHY)$/.test(w));
  if (!chinese) return words.length >= 2 || (matches.length===1 && /[a-z]/.test(matches[0] ?? ""));
  return words.length >= 2 && (/\b(i|we|my|is|are|it|could|would|did|you|how|why|what|where|when|they|can|please|have|don't|want|this|do|will|need|think)\b/i.test(text)
    || /(?:\b[a-z][a-z'’]*[ ,，]+){3}[a-z]+/i.test(text));
}

export const coachGuide =
  "本轮开启英语练习。先按以下四行对照，每行标签和内容同行，行间空一行，不加前言或代码围栏。再空一行，用中文回答实际问题。保留人名、产品、数字、版本和否定词。若有影响结论的歧义，明确列出可能解释并用中文追问，先不执行有歧义的部分。只依据文字，不判断发音对错，转写可能有误。\n" +
  "**中文直译** 忠实直译原句\n**我理解的本意** 中文概括，猜测注明不确定处\n**更自然的英文** 仅给改好拼写、语法和表达后的英文，最多两句，限 400 个字符\n**拼写与表达** 中文指出最值得改的一两处拼写或用法，原句正确就肯定它，不编造错误\n";

export type Coaching = { literal: string; meaning: string; natural: string; tip: string; body: string };
export function readCoaching(raw: string): Coaching | undefined {
  // Only the opening, labelled comparison can be read aloud. Leave malformed
  // responses, code, ordinary answers and all saved Markdown intact.
  if (!raw.slice(0,50).includes("中文直译")) return;
  const lines = raw.trimStart().split(/\r?\n/);
  let index = 0;
  function field(label: RegExp) {
    while (index < lines.length && !lines[index].trim()) index++;
    const line = lines[index++]?.replace(/^[#>\s-]*/, "").replace(/\*\*/g,"").trim() ?? "";
    if (!label.test(line)) return "";
    const value = line.replace(label,"").replace(/^[：:\s]+/,"");
    if (value) return value;
    while (index < lines.length && !lines[index].trim()) index++;
    return lines[index++]?.trim() ?? "";
  }
  const literal = field(/^中文直译/);
  const meaning = field(/^(?:我理解的本意|我理解的意思|可能的本意)/);
  const natural = field(/^(?:更自然的英文|更自然的英语)/).replace(/^[“"]|[”"]$/g, "").trim();
  const tip = field(/^(?:拼写与表达|拼写和表达|拼写与语法)/);
  if (!literal || !meaning || !tip || !/[a-z]/i.test(natural) || natural.length > 480 ||
      /[\p{Script=Han}<>`\[\]]|https?:\/\//iu.test(natural)) return;
  return { literal, meaning, natural, tip, body: lines.slice(index).join("\n").trimStart() };
}

export function insertSpeech(value: string, start: number, end: number, speech: string, max: number) {
  let words = speech.trim();
  if (!words || start < 0 || end < start || end > value.length) return;
  if (/[a-z0-9.,?!]$/i.test(value.slice(0,start)) && /^[a-z0-9]/i.test(words)) words=" "+words;
  if (/[a-z0-9.,?!]$/i.test(words) && /^[a-z0-9]/i.test(value.slice(end))) words+=" ";
  const text = value.slice(0,start)+words+value.slice(end);
  if (max >= 0 && text.length > max) return;
  return { text, cursor: start+words.length };
}
