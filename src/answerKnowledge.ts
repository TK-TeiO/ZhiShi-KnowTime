export type Knowledge = {
  tags: string[];
  points: string[];
  source: "ai" | "local" | "manual";
};

const aliases = new Map([
  ["tcp", "TCP"],
  ["transmission control protocol", "TCP"],
  ["传输控制协议", "TCP"],
  ["udp", "UDP"],
  ["user datagram protocol", "UDP"],
  ["用户数据报协议", "UDP"],
  ["hypertext transfer protocol", "HTTP"],
  ["超文本传输协议", "HTTP"],
  ["fast retransmit", "快速重传"],
  ["快重传", "快速重传"],
  ["duplicate ack", "重复确认"],
  ["重复确认报文", "重复确认"],
  ["sliding window", "滑动窗口"],
  ["computer networks", "计算机网络"],
  ["计网", "计算机网络"],
  ["计组", "计算机组成原理"],
  ["高数", "高等数学"],
  ["线代", "线性代数"],
  ...["HTTP", "HTTPS", "DNS", "IP", "SQL", "CPU", "BFS", "DFS"].map(
    (name): [string, string] => [name.toLowerCase(), name],
  ),
]);

function canonical(value: string) {
  if (typeof value !== "string") return "";
  const clean = value
    .normalize("NFKC")
    .trim()
    .replace(/^#+\s*/, "")
    .replace(/\s+/g, " ");
  return aliases.get(clean.toLowerCase()) ?? clean;
}

export function tagKey(value: string) {
  return canonical(value).toLowerCase();
}

// 一项允许包含空格（如英文术语），也可以粘贴带 # 的一组标签。
export function normalizeTags(tags: string[]) {
  const unique = new Map<string, string>();
  for (const tag of tags) {
    if (typeof tag !== "string") continue;
    for (const part of tag.replace(/\s+/g, " ").split(/ (?=[#＃])/)) {
      const label = canonical(part);
      if (
        !label ||
        label.length > 40 ||
        !/[\p{L}\p{N}]/u.test(label) ||
        /[\p{C}<>\x60{}\[\],，、;；|\\/=:]/u.test(label)
      )
        continue;
      const key = label.toLowerCase();
      if (!unique.has(key)) unique.set(key, label);
    }
  }
  return [...unique.values()];
}

// 本机建议仅用可识别的词和原文句子，不读取其他对话或笔记。
const topics: [string, RegExp, string[]][] = [
  [
    "计算机网络",
    /计算机网络|计网|丢包|报文段|网络协议|computer networks/i,
    [
      "TCP",
      "UDP",
      "HTTP",
      "HTTPS",
      "DNS",
      "快速重传",
      "重复确认",
      "超时重传",
      "滑动窗口",
      "拥塞控制",
      "三次握手",
      "四次挥手",
      "传输层",
      "网络层",
      "数据链路层",
    ],
  ],
  [
    "数据结构",
    /数据结构|图论|排序算法|查找算法/,
    [
      "二叉树",
      "二叉搜索树",
      "红黑树",
      "链表",
      "队列",
      "哈希表",
      "快速排序",
      "归并排序",
      "二分查找",
      "最短路径",
      "BFS",
      "DFS",
      "动态规划",
    ],
  ],
  [
    "操作系统",
    /操作系统|页表|内存管理/,
    ["进程", "线程", "死锁", "信号量", "虚拟内存", "页面置换", "进程调度"],
  ],
  [
    "计算机组成原理",
    /计算机组成原理|计组/,
    ["CPU", "补码", "指令流水线", "高速缓存"],
  ],
  ["数据库", /数据库/, ["SQL", "事务隔离", "关系代数"]],
  [
    "概率论",
    /概率论|概率密度|数理统计/,
    [
      "条件概率",
      "贝叶斯",
      "正态分布",
      "概率分布",
      "随机变量",
      "数学期望",
      "方差",
    ],
  ],
  ["线性代数", /线性代数|线代/, ["矩阵", "特征值", "特征向量", "行列式"]],
  [
    "高等数学",
    /高等数学|高数|求极限|求导/,
    ["微积分", "导数", "定积分", "偏导数", "微分方程", "泰勒公式", "泰勒展开"],
  ],
  ["英语", /英语|英文语法|单词拼写/, ["定语从句", "虚拟语气", "非谓语动词"]],
];

function keyPoints(lines: string[], terms: string[]) {
  const points = new Set<string>();
  if (!terms.length) return [];
  const words = terms.map((term) => term.toLowerCase());
  for (const line of lines) {
    if (line.startsWith("#")) continue;
    const sentences = line
      .replace(/^(?:[-*+]|\d+[.)、])\s*/, "")
      .replace(/\*\*/g, "")
      .split(/(?<=[。！？!?])/);
    for (const s of sentences) {
      const point = s.trim();
      if (
        point.length < 8 ||
        point.length > 180 ||
        /[?!？！<>{}|\[\]]|https?:|^(?:下面|接下来|举个例|试试看)/i.test(point)
      )
        continue;
      const lower = point.normalize("NFKC").toLowerCase();
      if (
        words.some((word) => lower.includes(word)) ||
        /(?:称为|取决于|触发|导致|意味着|这是因为|因此|可以|必须|需要).+。$/.test(
          point,
        )
      )
        points.add(point);
      if (points.size === 2) return [...points];
    }
  }
  return [...points];
}

// 链接中的协议名、域名、路径和查询参数都不是主题。保留链接文字与中文标点后的正文。
export function withoutAddresses(text: string) {
  return text.replace(/(?:(?:https?|ftp):\/\/|\bwww\.)[^\s<>"'，。！？；、）】》]+/gi, " ");
}

export function localKnowledge(question: string, answer: string): Knowledge {
  const q = plainLines(question).join("\n");
  const lines = plainLines(answer);
  const sample = withoutAddresses(q + "\n" + lines.join("\n")).normalize("NFKC").toLowerCase();
  const terms: string[] = [],
    subjects: string[] = [];
  for (const [subject, pattern, words] of topics) {
    const hits = words.filter((term) =>
      /^[A-Z]+$/.test(term)
        ? new RegExp("\\b" + term + "\\b", "i").test(sample)
        : sample.includes(term),
    );
    for (const [alias, term] of aliases) {
      if (
        alias !== term.toLowerCase() &&
        words.includes(term) &&
        sample.includes(alias)
      )
        hits.push(alias);
    }
    if (hits.length || pattern.test(sample)) {
      terms.push(...hits);
      subjects.push(subject);
    }
  }
  const points = keyPoints(lines, [...terms, ...subjects]);
  if (/错题|做错|错因|订正/.test(q)) subjects.push("错题");
  if (/复习|复盘/.test(q)) subjects.push("复习");
  const tags = [
    ...normalizeTags(terms).slice(0, Math.max(0, 6 - subjects.length)),
    ...subjects,
  ];
  return { tags: tags.slice(0, 6), points, source: "local" };
}

// 用相同的围栏规则处理 Markdown 本地候选和最后一行的协议边界。
function scanLines(text: string, collect = false) {
  const lines: string[] = [];
  let fence = "";
  for (const line of text.split(/\r?\n/)) {
    const mark = line.match(/^\s*(\x60{3,}|~{3,})/);
    if (fence) {
      if (mark && mark[1].startsWith(fence) && line.trim() === mark[1])
        fence = "";
    } else if (mark) fence = mark[1];
    else if (collect && !/^(?:\s*>|\s{4})|ZHISHI_KNOWLEDGE|[{}]/.test(line))
      lines.push(line.replace(/\x60[^\x60]*\x60/g, "").trim());
  }
  return { lines, fence };
}

function plainLines(text: string) {
  return scanLines(text.slice(0, 36000), true).lines;
}

function parseKnowledge(
  json: string,
): { knowledge?: Knowledge; memory?: unknown } | undefined {
  if (json.length > 2048) return;
  try {
    const data = JSON.parse(json);
    const memory = data?.memory;
    if (memory !== undefined) delete data.memory;
    if (
      memory !== undefined &&
      Array.isArray(data.tags) &&
      !data.tags.length &&
      Array.isArray(data.points) &&
      !data.points.length &&
      Object.keys(data).length === 2
    )
      return { memory };
    const valid = (s: unknown, limit: number): s is string =>
      typeof s === "string" &&
      !!s.trim() &&
      s.length <= limit &&
      !/[\p{C}]|<[^>]+>|(?:https?|file|javascript|data):|www\.|ZHISHI_KNOWLEDGE/iu.test(
        s,
      );
    if (
      !data ||
      Object.keys(data).length !== 2 ||
      !Array.isArray(data.tags) ||
      !Array.isArray(data.points) ||
      data.tags.length < 1 ||
      data.tags.length > 6 ||
      data.points.length < 1 ||
      data.points.length > 3 ||
      !data.tags.every(
        (tag: unknown) => valid(tag, 40) && normalizeTags([tag]).length === 1,
      ) ||
      !data.points.every((point: unknown) => valid(point, 180))
    )
      return;
    const tags = normalizeTags(data.tags);
    const points = [
      ...new Set<string>(data.points.map((s: string) => s.trim())),
    ];
    if (tags.includes("标签") || points.includes("要点。")) return;
    return { knowledge: { tags, points, source: "ai" }, memory };
  } catch {
    return;
  }
}

// 只识别本次请求的独立末行。意外格式保留正文并退回本机建议，
// 不从用户问题、示例代码、步骤演示或历史消息解析 JSON。
export function readKnowledge(
  question: string,
  reply: string,
  marker?: string,
  allowMemory = false,
): { text: string; knowledge: Knowledge | undefined; memory?: unknown } {
  if (!marker) return { text: reply, knowledge: undefined };
  let text = reply;
  const trimmed = reply.trimEnd();
  // Some providers put the current marker on a line of its own. Only join a
  // valid, bounded final object. Never consume trailing prose or code examples.
  let start = trimmed.lastIndexOf("\n") + 1;
  let last = trimmed.slice(start);
  const markerAt = trimmed.lastIndexOf(marker);
  if (markerAt >= 0 && markerAt < start && (markerAt === 0 || trimmed[markerAt-1] === "\n")) {
    const tail = trimmed.slice(markerAt + marker.length);
    if (/^\s+\{/.test(tail) && parseKnowledge(tail.trim())) {
      start = markerAt;
      last = marker + " " + tail.trim();
    }
  }
  if (
    last === marker ||
    last.startsWith(marker + " ") ||
    last.startsWith(marker + "\t")
  ) {
    const body = trimmed.slice(0, start).replace(/\r?\n$/, "");
    if (!scanLines(body).fence) {
      text = body;
      const parsed = parseKnowledge(last.slice(marker.length + 1));
      if (parsed)
        return {
          text,
          knowledge: parsed.knowledge ?? localKnowledge(question, text),
          ...(allowMemory && parsed.memory !== undefined
            ? { memory: parsed.memory }
            : {}),
        };
    }
  }
  return { text, knowledge: localKnowledge(question, text) };
}
