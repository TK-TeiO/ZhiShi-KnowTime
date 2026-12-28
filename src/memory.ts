import type { Evidence, Scope } from "./traits.ts";

// 只允许短主题和明确的讲解偏好。历史文本不直接拼接进发给模型的提示。
const styles = {
  简明: [/简[洁短明]|精简|短一点|直接说|少说|只[给说要].{0,3}结论/, "简明作答"],
  详细: [/详细|细致|展开讲|讲透|具体一点/, "讲清细节和原因"],
  先结论: [/先.{0,4}结论|结论.{0,3}(?:前|先)|开门见山/, "开头先给结论"],
  分步: [/分步|一步[步一]|步[骤步]|逐步|分解/, "按步骤解释"],
  举例: [/举[个些一]?例|例子|实例|案例|打比方|类比/, "给一个具体例子"],
  图解: [
    /图[示解表像]|画图|演示|可视化|动画|智能\s*ui/i,
    "适合时用图解或交互演示",
  ],
  表格: [/表格|列表对比|制表|做[个成]表/, "比较时优先使用表格"],
  通俗: [
    /通俗|易懂|大白话|简单点|零基础|初学|小白/,
    "先直观解释，再介绍必要术语",
  ],
  自测: [/自测|练习题|考考我|出.{0,3}道题/, "适合时附一道短自测"],
} as const;
type Style = keyof typeof styles;
export type Signals = { topics: string[]; style: Style[]; avoid?: Style[] };
export const defaults: Scope[] = ["study", "interests", "goals"];
export const unified = (allowed: Scope[]) =>
  defaults.every((s) => allowed.includes(s));

export const memoryInstruction =
  "下面的知识建议末行 JSON 可加 memory 字段。记忆内容不得写入正文、标签和知识点。只从末次用户亲自提出的问题挑选长期有用的知识主题、兴趣或目标原词（最多3个，每个2至16字），以及明确要求的讲解偏好（最多3个，从" +
  Object.keys(styles).join("、") +
  '选）。忽略引文、代问、第三人、身份、健康、联系方式、位置与秘密。不能确定则省略。格式 "memory":{"topics":[],"style":[]}。仅有偏好时 tags 和 points 可为空数组。';

export function memoryEligible(question: string) {
  const q = question.trim().normalize("NFKC");
  return (
    q.length > 0 &&
    q.length <= 800 &&
    !/[\r\n<>「」『』“”"'‘’\x60【】]|https?:|www\.|转述|引用|原文|粘贴|翻译|下文|以下|假[设如使]|如果|要是|假装|替人|帮人|代问|朋友|同事|同学|室友|亲戚|别人|(?<!吉)他|她|我(?:妈妈?|爸爸?|哥哥?|姐姐?|弟弟?|妹妹?|的家人)|姓名|身份证|密码|密钥|口令|验证码|账号|银行卡|住址|手机号|联系方式|病历|诊断|处方|抑郁|自杀|性取向|宗教|[a-z0-9]@|\d{7}|sk[-_]|不要.{0,4}(?:记住|记忆|记录)|别记|不留痕/i.test(
      q,
    )
  );
}
const validTopic = (s: unknown): s is string =>
  typeof s === "string" &&
  s === s.trim() &&
  /^[\p{L}][\p{L}\p{N} +.#-]{1,15}$/u.test(s) &&
  memoryEligible(s) &&
  !/(?:[我你]|先生|女士|叫做|街道|小区|路口|家庭|年龄|岁|失业|待业|收入|政治倾向|^.{0,2}住|^.{0,2}市$|(?:省|区|县|镇|村|楼|号)$|\d{5})/.test(
    s,
  );
const isStyle = (s: unknown): s is Style =>
  typeof s === "string" && Object.hasOwn(styles, s);

export function readSignals(value: unknown): Signals | undefined {
  if (!value || typeof value !== "object") return;
  const { topics, style, avoid = [] } = value as Signals;
  if (
    !Array.isArray(topics) ||
    !Array.isArray(style) ||
    topics.length > 3 ||
    style.length > 3 ||
    !topics.every(validTopic) ||
    !style.every(isStyle) ||
    !Array.isArray(avoid) ||
    avoid.length > 3 ||
    !avoid.every(isStyle) ||
    (!topics.length && !style.length && !avoid.length)
  )
    return;
  return {
    topics: [...new Set(topics)],
    style: [...new Set(style)],
    ...(avoid.length ? { avoid: [...new Set(avoid)] } : {}),
  };
}

// 模型选择，应用核对来源。没有私有字段的模型仍可利用本次 AI 标签和明确的表达要求。
export function extractSignals(
  question: string,
  value: unknown,
  tags: string[] = [],
): Signals | undefined {
  if (!memoryEligible(question)) return;
  const text = question.normalize("NFKC").toLowerCase();
  const raw = (value && typeof value === "object" ? value : {}) as Record<
    string,
    unknown
  >;
  const suggested = Array.isArray(raw.topics) ? raw.topics : tags;
  const topics = [
    ...new Set(
      suggested
        .slice(0, 6)
        .filter(validTopic)
        .filter(
          (s) => text.includes(s.toLowerCase()) && text !== s.toLowerCase(),
        ),
    ),
  ].slice(0, 3);
  const explicit =
    /喜欢|希望|以后|优先|下次|总是|习惯|往后|偏好|每次|尽量|不再/;
  const requested = Array.isArray(raw.style) ? raw.style.filter(isStyle) : [];
  const all = Object.keys(styles) as Style[];
  const style: Style[] = [],
    avoid: Style[] = [];
  // 临时排版请求不能覆盖长期偏好，后一次持续性要求可以自动替换前一次。
  if (!/这次|本次|仅此|临时|只在|这一[题轮]|比如|例如/.test(text)) {
    const clauses = text.split(/[，,。；;！!]/);
    for (const key of all) {
      const clause = clauses.filter((c) => styles[key][0].test(c)).at(-1);
      if (!clause) continue;
      if (/不[要用需喜想必]|别用|不再|不是/.test(clause)) {
        if (explicit.test(text)) avoid.push(key);
      } else if (requested.includes(key) || explicit.test(text))
        style.push(key);
    }
  }
  return readSignals({
    topics,
    style: style.slice(0, 3),
    avoid: avoid.slice(0, 3),
  });
}

// 只下发固定措辞。跨对话只使用与当前问题相符的主题信号，不发送主题列表。
export function memoryGuide(events: Evidence[], question: string) {
  const text = question.normalize("NFKC").toLowerCase();
  const hints = new Set<string>();
  const avoid = new Set<Style>();
  if (/不[要用需喜想必]|别用|不再|这次|本次|仅此|临时|只在|不是/.test(text))
    return "";
  let depth = false,
    related = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const relevant =
      e.memory?.topics.some((t) => text.includes(t.toLowerCase())) ||
      e.items.some(
        (x) =>
          ["subject", "hobby", "game", "goal"].includes(x.field) &&
          text.includes(x.value.toLowerCase()),
      );
    if (relevant) related++;
    for (const key of e.memory?.avoid ?? []) avoid.add(key);
    for (const key of e.memory?.style ?? []) {
      if (avoid.has(key)) continue;
      if (hints.size >= 3) break;
      if (key === "简明" || key === "详细") {
        if (depth) continue;
        depth = true;
      }
      hints.add(styles[key][1]);
    }
  }
  if (related >= 2) hints.add("适当补充易混点和进阶应用");
  return hints.size
    ? "回答建议（优先遵从当前问题，不提个人记录）：" +
        [...hints].join("，") +
        "。\n"
    : "";
}
