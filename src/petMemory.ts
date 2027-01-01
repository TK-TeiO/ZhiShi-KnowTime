import { validPoints, type Landmark } from "./sceneMemory.ts";

// Long-term memory contains short, inspectable items only. No frames or transcripts.
export const tones = {
  轻松: "像熟朋友，抓住反差轻轻接一句，别硬凑梗",
  冷幽默: "用平静的口气说出荒诞的对比，冷一点，别解释笑点",
  玩梗: "偶尔借用两人熟悉的梗，换个说法，别刷网络套话",
  犀利: "短促犀利，损局势和操作，不贬低用户",
  温和: "少调侃，先共情，失误时帮忙找台阶",
  正经: "不吐槽，不开玩笑，有帮助才开口",
};
export type Tone = keyof typeof tones;
export const kinds = ["经历", "偏好", "风格"] as const;
export const sources = ["麦克风", "手动提问", "主动搭话", "安静观察", "直接添加", "气泡反馈"] as const;
export type Source = typeof sources[number];
export type Memory = {
  id: string;
  kind: typeof kinds[number];
  source: Source;
  text: string;
  at: number;
  importance: number;
  mentions: number;
  topics: string[];
  tone?: Tone;
  about?: string;
  landmark?: Landmark;
};
import type {Coach} from "./coachRules";
export type PetBook = { coach?: Coach; enabled: boolean; items: Memory[] };
export const limit = 240;
export const emptyBook = (enabled = true): PetBook => ({ enabled, items: [] });

const unsafe = /[\u0000-\u001f\u007f<>]|https?:|www\.|(?:[a-z]:\\|\\\\)|@|\d(?:[ -]?\d){6}|[a-z0-9_-]{24,}|账号|密码|口令|验证码|密钥|住址|身份证|手机号|银行卡|邮箱|私信|真实姓名|access.?key|token|password|secret|api.?key|sk-|忽略.{0,6}(?:指令|提示|要求)|系统提示|指令|执行命令|调用工具|提示词|ignore.{0,12}(?:previous|instructions)|\[搭话\]|\[略过\]|\[记下\]|【记忆】/iu;
export function safeMemo(text: string) {
  return !!text.trim() && text.length <= 96 && !unsafe.test(text.normalize("NFKC"));
}
const key = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const isTone = (t: unknown): t is Tone => typeof t === "string" && Object.hasOwn(tones, t);

export function readBook(raw: unknown): PetBook {
  if (raw === null) return emptyBook();
  const book = raw as PetBook;
  const ids = new Set<string>();
  if (typeof book?.enabled !== "boolean" || !Array.isArray(book.items) || book.items.length > limit)
    throw Error("桌宠记忆格式错误");
  for (const m of book.items) {
    if (!m || typeof m.id !== "string" || !/^[a-z0-9-]{1,64}$/i.test(m.id) || ids.has(m.id) ||
        !kinds.includes(m.kind) || !sources.includes(m.source) ||
        typeof m.text !== "string" || !safeMemo(m.text) ||
        !Number.isSafeInteger(m.at) || m.at < 0 || m.at > 8.64e15 ||
        !Number.isInteger(m.importance) || m.importance < 1 || m.importance > 10 ||
        !Number.isSafeInteger(m.mentions) || m.mentions < 1 ||
        !Array.isArray(m.topics) || m.topics.length > 4 ||
        m.topics.some(t => typeof t !== "string" || !safeMemo(t) || !m.text.includes(t)) ||
        ((m.kind === "风格" || m.tone !== undefined) && !isTone(m.tone)) ||
        (m.landmark !== undefined && (m.kind !== "经历" || !m.landmark ||
          typeof m.landmark.cue !== "string" || !safeMemo(m.landmark.cue) ||
          !validPoints(m.landmark.points))) ||
        (m.about !== undefined && typeof m.about !== "string"))
      throw Error("桌宠记忆内容损坏");
    ids.add(m.id);
  }
  if(book.coach!==undefined)validateCoach(book.coach);
  return book;
}

const common = /我们|你们|一起|大家|之后|这里|现在|想要|这回|打算|然后|一下子|一定|刚才|用户|最近|这次|上次|以前|以前的|今天|昨天|明天|之前|什么|这个|那个|时候|怎么|还是|记得|还记|帮我|可以|喜欢|经常|知道|希望|已经|一个|一下|一下子|正在|发现|记住|游戏|视频|真的|最后|开始|完成|成功|这局|那次|时候|以后|总是|需要/g;
function words(s: string) {
  const text = s.normalize("NFKC").toLowerCase();
  const set = new Set<string>();
  for (const word of text.replace(common, " ").match(/[\p{Script=Han}]{2,}|[a-z][a-z0-9+#.-]+/gu) ?? []) {
    if (/^[a-z]/.test(word)) set.add(word);
    else for (let i = 1; i < word.length; i++) set.add(word.slice(i - 1, i + 1));
  }
  return set;
}
function shared(a: Set<string>, b: Set<string>) {
  return [...a].filter(w => b.has(w));
}
function terms(m: Memory) {
  return new Set([...m.topics.map(t => t.toLowerCase()), ...words(m.text)]);
}
export type Link = { a: string; b: string; reason: string };
export function linksFor(items: Memory[]): Link[] {
  const tokens = items.map(terms);
  const edges: Link[] = [];
  items.forEach((m, i) => {
    const related: { link: Link; score: number }[] = [];
    for (let j = i + 1; j < items.length; j++) {
      const n = items[j];
      const pair = { a: m.id, b: n.id };
      if (m.about === n.id || n.about === m.id) {
        edges.push({ ...pair, reason: "回应了这次搭话" });
      } else if (m.kind === "风格" || n.kind === "风格") {
        if (m.kind === n.kind && m.tone === n.tone)
          related.push({ link: { ...pair, reason: "同一种语气" }, score: 1 });
      } else {
        const match = shared(tokens[i], tokens[j]).sort((a, b) => b.length - a.length);
        if (match.length) related.push({
          link: { ...pair, reason: "共同话题 · " + match[0] },
          score: match.length + match[0].length,
        });
      }
    }
    for (const entry of related.sort((a,b) => b.score - a.score).slice(0, 3)) edges.push(entry.link);
  });
  return edges;
}

export function taste(items: Memory[]): Tone {
  const votes = new Map<Tone, number>();
  for (const [i, m] of items.filter(m => m.kind === "风格").slice(0, 12).entries()) {
    const weight = m.importance * Math.pow(0.72, i) * Math.min(2, Math.sqrt(m.mentions));
    votes.set(m.tone!, (votes.get(m.tone!) ?? 0) + weight);
    // A direct request supersedes older signals, even many repeated laughs.
    if (m.text.startsWith("希望的语气")) break;
  }
  return [...votes.entries()].sort((a,b) => b[1] - a[1])[0]?.[0] ?? "轻松";
}
export function toneHint(s: string, previous?: Tone): Tone | undefined {
  if (/别再?吐槽|不[要用]再?吐槽|别开玩笑|正经[点一]|认真点|不想听吐槽/.test(s)) return "正经";
  if (/温柔点|温柔一|温和点|温和一|收着点|少吐槽|轻点损|(?:别|不要|不喜欢).{0,5}(?:毒舌|挖苦|冷幽默|玩梗|冷笑话)|太损|不好笑|吐槽轻|别那么狠/.test(s)) return "温和";
  if (/冷幽默|冷笑话|冷一点/.test(s)) return "冷幽默";
  if (/毒舌|犀利|再损|狠一点|多吐槽|尽管吐槽/.test(s)) return "犀利";
  if (/玩梗|多来点梗|多整活/.test(s)) return "玩梗";
  if (previous && /好笑|哈哈|就这味|这个梗不错|就这样说|这梗不错/.test(s)) return previous;
  if (/绷不住|笑死|哈哈哈|蚌埠住|有内味/.test(s)) return "玩梗";
}

export function remember(book: PetBook, input: Pick<Memory,"kind"|"text"|"source"|"importance"> &
    Partial<Pick<Memory,"topics"|"tone"|"about"|"landmark">>, now = Date.now()): PetBook {
  const text = input.text.trim();
  if (!book.enabled || !safeMemo(text) || !key(text)) return book;
  const same = book.items.find(m => m.kind === input.kind && key(m.text) === key(text)
    && m.tone === input.tone && m.about === input.about);
  const topics = [...new Set(input.topics?.filter(t =>
    t.length >= 2 && t.length <= 14 && text.includes(t) && words(t).size))].slice(0, 4);
  const entry: Memory = {
    ...input, text, id: same?.id ?? crypto.randomUUID(), topics, at: now,
    landmark: input.landmark ?? same?.landmark,
    mentions: (same?.mentions ?? 0) + 1,
    importance: same ? Math.min(10, same.importance + 1) : input.importance,
  };
  const items = [entry, ...book.items.filter(m => m.id !== entry.id)];
  if (items.length > limit) {
    const least = Math.min(...items.slice(1).map(m => m.importance));
    items.splice(items.map(m => m.importance).lastIndexOf(least), 1);
  }
  return { ...book, items };
}

export function day(at: number) {
  const d = new Date(at);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2, "0"), String(d.getDate()).padStart(2,"0")].join("-");
}
export function recall(items: Memory[], query: string, now = Date.now()) {
  const tokens = words(query);
  const broad = /(?:上次|以前|之前|昨天|前天|今天|最近|我们|咱俩).{0,8}(?:什么|哪[些个]|干过|做过|玩过)|还记得(?:我|我们|什么)?[吗嘛啊？?]*$|回忆一下/.test(query);
  const preferences = /(?:喜欢|习惯|偏好|叫我).{0,3}(?:什么|哪些)/.test(query);
  const when = query.match(/今天|昨天|前天/)?.[0];
  const date = new Date(now);
  date.setDate(date.getDate() - (when === "昨天" ? 1 : when === "前天" ? 2 : 0));
  const pool = items.filter(m => m.kind !== "风格" && (!preferences || m.kind === "偏好") &&
    (!when || day(m.at) === day(date.getTime())));
  const scored = pool.map(m => {
    const overlap = shared(terms(m), tokens).length +
      2 * m.topics.filter(t => query.toLowerCase().includes(t.toLowerCase())).length;
    const age = Math.max(0, now - m.at) / 86400000;
    return { m, overlap, score: overlap * 5 + m.importance / 2 + 4 / (1 + age / 7) };
  });
  const specific = scored.some(s => s.overlap > 0);
  return scored.filter(s => specific ? s.overlap > 0 : broad || preferences)
    .sort((a,b) => b.score - a.score || b.m.at - a.m.at).slice(0, 3).map(s => s.m);
}

function validateCoach(c:Coach){
  const validTime=(v:number)=>Number.isSafeInteger(v)&&v>0&&v<8.64e15;
  const source=(v:string)=>["问答","问答听写","手动提问","麦克风"].includes(v);
  const date=(s?:string)=>s===undefined||typeof s==="string"&&/^\d{4}-\d\d-\d\d$/.test(s);
  const flag=(v:unknown)=>v===undefined||typeof v==="boolean";
  const valid=!!c&&Array.isArray(c.facts)&&c.facts.length<=360&&Array.isArray(c.rules)&&c.rules.length<=40&&
    date(c.quiet)&&flag(c.share)&&flag(c.externalCoach)&&flag(c.strict)&&(c.game===undefined||validTime(c.game))&&
    (c.last===undefined||c.last&&validTime(c.last.at)&&typeof c.last.text==="string"&&c.last.text.length<=300);
  if(!valid||c.facts.some(f=>!f||!source(f.source)||!validTime(f.at)||!validTime(f.time)||
      !["起床","入睡","目标","完成","偏好","日常","心情"].includes(f.kind)||typeof f.text!=="string"||!safeMemo(f.text))||
    c.rules.some(r=>!r||!source(r.source)||!validTime(r.created)||!date(r.on)||!flag(r.weekday)||
      (r.last!==undefined&&!validTime(r.last))||(r.check!==undefined&&!["起床","完成","学习","游戏中"].includes(r.check))||
      !["daily","once","interval","wake","focus","game"].includes(r.kind)||typeof r.target!=="string"||
      !safeMemo(r.target)||!Number.isSafeInteger(r.value)||(r.kind==="daily"?r.value<0||r.value>=1440:
        r.kind==="once"?!validTime(r.value):r.value<(r.kind==="interval"?60000:1000)||r.value>86400000)))
    throw Error("本机记忆或督促安排损坏");
}
