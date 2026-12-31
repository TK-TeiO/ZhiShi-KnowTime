import type { Passage } from "./knowledgeBase.ts";

// 各维度代表概念，而非单个字。只把具体策略投影到上位主题，反向不推断策略。
const policies = ["LRU", "FIFO", "LFU"];
const groups: [string, RegExp][] = [
  ["LRU", /\blru\b|\bleast recently used\b|最近最少(?:使用|访问)|最(?:长时间|久)(?:都|没有|没|未|不|没被|未被){1,2}(?:访问|使用)|上次(?:被)?访问(?:时间)?最早/],
  ["FIFO", /\bfifo\b|\bfirst in first out\b|先进先出|最早(?:进入|调入|装入)(?=.{0,10}(?:页|内存|缓存|队列))/],
  ["LFU", /\blfu\b|\bleast frequently used\b|(?:使用|访问)(?:次数最少|频率最低)|最不经常使用/],
  ["页面置换", /页面?置换|换出.{0,14}页|淘汰.{0,10}页|页.{0,10}(?:淘汰|换出|替换)|缺页中断/],
  ["地址转换", /地址(?:转换|映射)|虚拟地址.{0,8}物理地址|逻辑地址.{0,8}物理地址/],
  ["快表", /\btlb\b|快表|转换后备缓冲器/],
  ["死锁", /死锁|\bdeadlock\b|循环等待|互相等待对方释放/],
  ["广度优先", /\bbfs\b|(?:广度|宽度)优先(?:搜索|遍历)?|层序遍历|逐层遍历/],
  ["深度优先", /\bdfs\b|深度优先(?:搜索|遍历)?/],
  ["二分查找", /二分(?:搜索|查找)|折半查找|\bbinary search\b/],
  ["传输控制协议", /\btcp\b|传输控制协议|\btransmission control protocol\b/],
  ["三次握手", /三次握手|建立.{0,5}tcp连接|tcp.{0,5}建立连接/],
  ["导数", /导数|(?<!反)求导|微商(?!\p{Script=Han})|切线(?:的)?斜率|瞬时变化率|\bderivative\b/u],
  ["定积分", /(?<!不)定积分|曲边梯形(?:的)?面积|曲线下(?:方)?(?:的)?面积|\bdefinite integral\b/],
  ["原函数", /不定积分|原函数|反求导|\bantiderivative\b/],
  ["洛必达法则", /洛(?:必|比)达(?:法则)?|罗必塔|分子分母分别求导/],
  ["泰勒展开", /泰勒(?:公式|展开|多项式)|麦克劳林|局部多项式逼近/],
  ["极限", /极限(?!运动|挑战)|无限趋近|无限接近|(?<!speed )\blimit\b(?!\s*\d)/],
  ["光合作用", /光合作用|光能转化为化学能|\bphotosynthesis\b/],
  ["检索练习", /主动回忆|提取练习|检索练习|\bactive recall\b/],
  ["间隔复习", /间隔(?:重复|复习)|分散复习|\bspaced repetition\b/],
];

type Feature = { weight: number; index: number; term: string };
type Vector = Map<string, Feature>;
type Pair = [string, string];

// 只搜一个已有概念时，关联项由概念词表提供，避免用「优先」「遍历」
// 把广度优先遍历误配给深度优先遍历。多条件问题仍按原有方式分词。
export function namedConcept(query: string) {
  const term = query.trim().replace(/[?。!]$/, "");
  return /^\p{Script=Han}{3,}$/u.test(term) && groups.some(([, pattern]) => pattern.exec(term)?.[0] === term)
    ? term : undefined;
}

// 从当前范围的明确释义中找别名，只走一跳，不能从库外或其他页推断关系。
function definitions(text: string): Pair[] {
  const pairs: Pair[] = [];
  for (const m of text.matchAll(/([a-z][a-z-]{1,23}|[\p{Script=Han}]{2,12})\s*\(\s*([a-z][a-z-]{1,23}|[\p{Script=Han}]{2,12})\s*\)/gu))
    // 忽略「导数（易错）」一类复习标注。
    if (!/^(?:易错|易混|难点|重点|考点|常考|例题|习题|练习|复习|必考|选做|补充|待定|待复习|已掌握)$/.test(m[2]))
      pairs.push([m[1], m[2]]);
  for (const m of text.matchAll(/(?:^|[\s,。:;「“])([a-z][a-z-]{1,23}|[\p{Script=Han}]{2,12}?)\s*[」”]?[, ]*(?:又称|也叫|简称|别名为|也称为|又叫)\s*[「“]?([a-z][a-z-]{1,23}|[\p{Script=Han}]{2,12})(?=$|[\s,。:;」”])/gu))
    pairs.push([m[1], m[2]]);
  return pairs;
}

function features(text: string) {
  const vector: Vector = new Map();
  for (const [name, pattern] of groups) {
    const match = pattern.exec(text);
    if (match?.[0] === "limit" && /\b(?:sql|select)\b/.test(text)) continue;
    if (match) vector.set(name, { weight: 1, index: match.index, term: match[0] });
  }
  for (const policy of policies) {
    const hit = vector.get(policy);
    // 库存管理的先进先出可以查到 FIFO，不扩展为页面置换。
    if (policy === "FIFO" && /库存|存货|仓储|入库|出库/.test(text)) continue;
    if (hit && !vector.has("页面置换"))
      vector.set("页面置换", { ...hit, weight: 0.48 });
  }
  return vector;
}

function position(text: string, term: string) {
  if (!/^[a-z]/.test(term)) return text.indexOf(term);
  // 别名词表仅允许英文字母和连字符。
  return text.search(new RegExp("\\b" + term + "\\b"));
}

function norm(v: Vector) {
  let square = 0;
  for (const { weight } of v.values()) square += weight * weight;
  return Math.sqrt(square);
}

const cache = new WeakMap<Passage, { vector: Vector; pairs: Pair[] }>();
export function semanticMatches(rows: Map<Passage, string>, query: string) {
  const wanted = features(query);
  const aliases = new Map<string, string>();
  const result = new Map<Passage, { similarity: number; reason: string; index: number }>();
  for (const [p, text] of rows) {
    let item = cache.get(p);
    if (!item) {
      item = { vector: features(text), pairs: definitions(text) };
      cache.set(p, item);
    }
    for (const [a, b] of item.pairs) {
      if (aliases.size >= 24) break;
      if (a === b) continue;
      if (position(query, a) >= 0) aliases.set(b, a);
      if (position(query, b) >= 0) aliases.set(a, b);
    }
  }
  for (const [target, term] of aliases)
    wanted.set("alias:" + target, { weight: 1, term, index: 0 });
  const pageQuery = wanted.has("页面置换");
  if (!wanted.size) return { result, pageQuery };
  const denominator = norm(wanted);
  const specific = policies.some(k => wanted.has(k));
  for (const [p, text] of rows) {
    const base = cache.get(p)!.vector;
    const vector = aliases.size ? new Map(base) : base;
    for (const term of aliases.keys()) {
      const index = position(text, term);
      if (index >= 0) vector.set("alias:" + term, { index, term, weight: 1 });
    }
    let dot = 0, best = 0, reason = "", index = 0;
    for (const [name, q] of wanted) {
      const doc = vector.get(name);
      if (!doc) continue;
      if (name === "页面置换" && specific && !policies.some(k => wanted.has(k) && vector.has(k))) continue;
      const contribution = q.weight * doc.weight;
      dot += contribution;
      if (contribution > best) {
        best = contribution;
        index = doc.index;
        reason = name.startsWith("alias:") ? "库内别名「" + q.term + "」→「" + doc.term + "」"
          : "同一主题 · " + name;
      }
    }
    if (dot) result.set(p, { similarity: dot / (denominator * norm(vector)), reason, index });
  }
  return { result, pageQuery };
}
