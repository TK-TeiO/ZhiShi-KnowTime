import { defaults, readSignals, unified, type Signals } from "./memory.ts";
import type { ChatBook } from "./conversations";
import type { Log } from "./model";

export const scopes = {
  study: "学习学科",
  interests: "兴趣、游戏与关注地区",
  goals: "近期目标",
  profile: "本人资料建议与填写",
  focus: "专注时段",
};
export type Scope = keyof typeof scopes;
export const fields = {
  subject: "学科",
  game: "游戏",
  region: "关注地区",
  hobby: "兴趣",
  goal: "目标",
  age: "年龄段",
  city: "常住城市",
  education: "就学状态",
  work: "就业状态",
  life: "生活状态",
};
export type Field = keyof typeof fields;
export const scopeOf: Record<Field, Scope> = {
  subject: "study",
  game: "interests",
  region: "interests",
  hobby: "interests",
  goal: "goals",
  age: "profile",
  city: "profile",
  education: "profile",
  work: "profile",
  life: "profile",
};
export const profileFields = (Object.keys(fields) as Field[]).filter(
  (k) => scopeOf[k] === "profile",
);

export type Fact = { field: Field; value: string };
export type Evidence = {
  thread: string;
  origin: string;
  day: string;
  items: Fact[];
  memory?: Signals;
};
export type Confirmed = Fact & {
  day: string;
  source: "本人填写" | "本人确认";
  status?: "在玩" | "只看攻略";
};
export const periods = ["00–06 时", "06–12 时", "12–18 时", "18–24 时"];
type FocusSource = { origin: string; day: string; periods: string[] };
export type Traits = {
  version: 1;
  allowed: Scope[];
  paused: boolean;
  excluded: string[];
  ignored: Field[];
  events: Evidence[];
  confirmed: Confirmed[];
  focus: FocusSource[];
};
export function emptyTraits(): Traits {
  return {
    version: 1,
    allowed: [],
    paused: false,
    excluded: [],
    ignored: [],
    events: [],
    confirmed: [],
    focus: [],
  };
}

// 观察和资料分别使用有限词表。只保留规范名称，城市不扩展到街道或门牌。
const subjects: Record<string, RegExp> = {
  计算机网络:
    /计算机网络|计网|网络协议|快速重传|滑动窗口|拥塞控制|\b(?:tcp|udp|dns|http[s]?|ip[v46]?)\b/i,
  数据结构: /数据结构|二叉树|链表|哈希表|红黑树|邻接表/,
  操作系统: /操作系统|进程调度|虚拟内存|死锁|页表|信号量/,
  计算机组成原理: /计算机组成|计组|指令流水线|存储层次|原码|补码/,
  数据库: /数据库|关系代数|事务隔离|\bsql\b/i,
  算法: /算法|动态规划|时间复杂度|深度优先|广度优先/,
  程序设计:
    /程序设计|编程|编译器|\b(?:python|javascript|typescript|java|rust|golang)\b|C\+\+/i,
  机器学习: /机器学习|深度学习|神经网络|反向传播|梯度下降/,
  概率论: /概率论|条件概率|随机变量|贝叶斯|概率分布|正态分布|数理统计/,
  线性代数: /线性代数|线代|行列式|矩阵|特征向量|向量空间/,
  高等数学: /高等数学|高数|微积分|求导|偏导数|定积分|泰勒展开|微分方程/,
  离散数学: /离散数学|有向图|集合论|命题逻辑/,
  物理: /物理|牛顿定律|热力学|电磁学/,
  化学: /化学|氧化还原|有机反应/,
  英语: /英语|英文语法|四六级|雅思|托福/,
  语文: /语文|古诗词|文言文/,
  历史: /历史学|中国史|世界史/,
  政治: /考研政治|马克思主义|思想政治/,
};
const cities = (
  "北京 上海 广州 深圳 天津 重庆 成都 杭州 南京 武汉 西安 苏州 合肥 长沙 郑州 青岛 宁波 厦门 福州 济南 沈阳 大连 " +
  "哈尔滨 石家庄 南昌 昆明 贵阳 太原 南宁 海口 三亚 兰州 长春 西宁 银川 乌鲁木齐 拉萨 呼和浩特 香港 澳门 台北 " +
  "无锡 常州 南通 徐州 泉州 温州 佛山 东莞 珠海 中山 惠州 汕头 烟台 威海 潍坊 唐山 保定 洛阳 芜湖 蚌埠 " +
  "嘉兴 金华 绍兴 台州 扬州 镇江 绵阳 宜昌 襄阳 桂林 柳州 包头 南阳 新加坡 东京 首尔 伦敦 纽约 巴黎"
).split(" ");
export const options: Record<Field, string[]> = {
  subject: Object.keys(subjects),
  game: [
    "原神",
    "王者荣耀",
    "英雄联盟",
    "崩坏：星穹铁道",
    "绝区零",
    "明日方舟",
    "鸣潮",
    "和平精英",
    "我的世界",
    "无畏契约",
    "暗区突围",
    "炉石传说",
    "三角洲行动",
    "塞尔达传说",
    "星露谷物语",
    "艾尔登法环",
    "黑神话：悟空",
    "阴阳师",
    "魔兽世界",
    "第五人格",
    "守望先锋",
    "最终幻想",
    "宝可梦",
    "饥荒",
    "游戏攻略",
  ],
  region: cities,
  hobby: [
    "摄影",
    "绘画",
    "写作",
    "阅读",
    "电影",
    "音乐",
    "吉他",
    "钢琴",
    "旅行",
    "烹饪",
    "烘焙",
    "园艺",
    "跑步",
    "健身",
    "游泳",
    "徒步",
    "骑行",
    "篮球",
    "足球",
    "羽毛球",
    "乒乓球",
    "网球",
    "动漫",
    "围棋",
    "象棋",
    "手工",
  ],
  goal: [
    "考研",
    "考公",
    "考编",
    "求职",
    "实习",
    "保研",
    "出国留学",
    "考博",
    "转行",
    "创业",
    "专升本",
    "高考",
    "英语四级",
    "英语六级",
    "雅思",
    "托福",
    "教师资格证",
  ],
  age: [
    "未满 18 岁",
    "18–24 岁",
    "25–34 岁",
    "35–44 岁",
    "45–54 岁",
    "55–64 岁",
    "65 岁及以上",
  ],
  city: cities,
  education: [
    "在读",
    "高中在读",
    "专科在读",
    "本科在读",
    "硕士在读",
    "博士在读",
    "已毕业",
    "已休学",
  ],
  work: ["在职", "求职中", "实习中", "待业", "失业", "自由职业", "已退休"],
  life: ["独居", "合租", "与家人同住", "住校"],
};
const aliases: Record<string, RegExp> = {
  英雄联盟: /\bLOL\b/i,
  "崩坏：星穹铁道": /星穹铁道|星铁/,
  "黑神话：悟空": /黑神话[:：]?悟空/,
  我的世界: /\bminecraft\b/i,
  考研: /研究生考试|研究生入学考试|研考/,
  考公: /公务员考试|国考|省考/,
  考编: /事业编考试/,
  求职: /找工作|校招|社招/,
  旅行: /旅游/,
};

// 本人资料仅匹配独立的第一人称陈述，不保留原句、精确年龄、生日等。
function statements(text: string): Fact[] {
  const facts: Fact[] = [];
  if (
    /没|并非|不是|不想|不再|以前|之前|曾经|过去|也许|可能|打算|将来|未来|的话|万一|以为|假定|比如|举个|要是|问我|故事|编写|剧本|角色|造句|示例|小说|自述|模板|要不要|仿写|代写|改写|假话|谎话|撒谎|原句|原话|你说|模拟|否认|虚构|譬如|想象|倘若|某人/.test(
      text,
    )
  )
    return facts;
  for (const clause of text.split(/[，,。！!；;]/)) {
    const first =
      /^(?:我|本人)(?:本人)?(?:现在|今年|目前|最近|当前|已经|刚刚|刚|正)?(.+)$/.exec(
        clause.trim(),
      );
    if (!first) continue;
    const item = first[1];
    const age = /^(\d{1,2}|1[01]\d)岁(?:了)?$/.exec(item);
    if (age && +age[1] > 0) {
      const index = [18, 25, 35, 45, 55, 65, 120].findIndex((n) => +age[1] < n);
      facts.push({ field: "age", value: options.age[index] });
    }
    const place =
      /^(?:住在|居住在|常住在?|定居在?|的常住地是)([\u4e00-\u9fff]{2,5}?)市?$/.exec(
        item,
      );
    if (place && cities.includes(place[1]))
      facts.push({ field: "city", value: place[1] });
    const state = item
      .replace(/^(?:是(?:一名|个)?|正在|在|已)/, "")
      .replace(/了$/, "");
    const synonyms: Record<string, string> = {
      上班族: "在职",
      工作: "在职",
      上班: "在职",
      就业: "在职",
      找工作: "求职中",
      求职: "求职中",
      实习: "实习中",
      自由职业者: "自由职业",
      退休: "已退休",
      读书: "在读",
      学生: "在读",
      本科生: "本科在读",
      读本科: "本科在读",
      读研: "硕士在读",
      硕士研究生: "硕士在读",
      读博: "博士在读",
      博士生: "博士在读",
      毕业: "已毕业",
      休学: "已休学",
      一个人住: "独居",
      和家人住: "与家人同住",
    };
    for (const field of ["education", "work", "life"] as const) {
      const value = options[field].includes(item)
        ? item
        : (synonyms[state] ?? state);
      if (options[field].includes(value)) facts.push({ field, value });
    }
  }
  return facts;
}

export function appendQuestion(
  d: Traits,
  allowed: Scope[],
  thread: string,
  origin: string,
  day: string,
  question: string,
  memory?: Signals,
): Traits {
  if (
    d.paused ||
    d.excluded.includes(thread) ||
    !validId(thread) ||
    !validId(origin) ||
    !allowed.length ||
    d.events.some((event) => event.origin === origin)
  )
    return d;
  const signals =
    unified(allowed) && unified(d.allowed) ? readSignals(memory) : undefined;
  if (!question.trim() || question.length > (signals ? 800 : 200)) return d;
  const text = question.normalize("NFKC").replace(/[ \t]+/g, " ");
  if (
    /[\r\n<>「」『』“”"'‘’\x60【】]|https?:|举例(?:来说|说我|[：:])|例如|比如我|转述|引用|原文|粘贴|翻译|下文|以下|假[设如使]|如果|要是|假装|若是|替人|帮人|代问|朋友|同事|同学|室友|家人说|亲戚|同桌|别人|(?<!吉)他|她|我(?:妈妈?|爸爸?|哥哥?|姐姐?|弟弟?|妹妹?|的家人)|[\w]@|\d{7}/.test(
      text,
    )
  )
    return d;
  const items: Fact[] = [];
  function add(f: Fact) {
    if (d.ignored.includes(f.field) || items.some((v) => matches(v, f))) return;
    if (
      scopeOf[f.field] === "profile" &&
      d.confirmed.some((v) => matches(v, f))
    )
      return;
    items.push(f);
  }
  for (const field of ["subject", "region", "game", "hobby", "goal"] as const) {
    if (
      !allowed.includes(scopeOf[field]) ||
      !d.allowed.includes(scopeOf[field])
    )
      continue;
    if (
      field === "goal" &&
      /放弃|不再|不要|不想|不打算|没打算|取消|不准备|不考|无意|失败了/.test(
        text,
      )
    )
      continue;
    for (const value of options[field]) {
      if (
        field === "subject"
          ? subjects[value].test(text)
          : text.includes(value) || aliases[value]?.test(text)
      )
        add({ field, value });
    }
  }
  if (allowed.includes("profile") && d.allowed.includes("profile")) {
    const facts = statements(text.replace(/\s/g, ""));
    for (const f of facts)
      if (!facts.some((v) => v.field === f.field && v.value !== f.value))
        add(f);
  }
  if ((!items.length && !signals) || items.length > 12) return d;
  return {
    ...d,
    events: [
      ...d.events,
      { thread, origin, day, items, ...(signals ? { memory: signals } : {}) },
    ].slice(-1200),
  };
}

export function matches(a: Fact, b: Fact) {
  return a.field === b.field && a.value === b.value;
}

export function removeFacts(
  d: Traits,
  remove: (item: Fact, e: Evidence) => boolean,
): Traits {
  const events = d.events
    .map((e) => ({
      ...e,
      items: e.items.filter((item) => !remove(item, e)),
    }))
    .filter((e) => e.items.length || e.memory);
  return { ...d, events };
}

export function clearScope(d: Traits, key: Scope, revoke: boolean): Traits {
  const allowed = d.allowed.filter((v) => !revoke || v !== key);
  if (!allowed.length) return emptyTraits();
  return {
    ...removeFacts(
      defaults.includes(key)
        ? { ...d, events: d.events.map(({ memory, ...e }) => e) }
        : d,
      (item) => scopeOf[item.field] === key,
    ),
    allowed,
    excluded: allowed.some((s) => s !== "focus") ? d.excluded : [],
    ignored: revoke
      ? d.ignored.filter((field) => scopeOf[field] !== key)
      : d.ignored,
    focus: key === "focus" ? [] : d.focus,
    confirmed: d.confirmed.filter((item) => scopeOf[item.field] !== key),
  };
}

export function retainSources(
  d: Traits,
  book: ChatBook,
  since: string,
  today: string,
): Traits {
  if (!d.events.length && !d.excluded.length) return d;
  // 只核对来源号，不读正文。原对话已删时，分支里的同号副本不能顶替。
  const relevant = new Set(d.events.map((e) => e.thread));
  const threads = new Set<string>();
  const live = new Map<string, Set<string>>();
  for (const t of book.threads) {
    threads.add(t.id);
    if (!relevant.has(t.id)) continue;
    const ids = new Set<string>();
    for (const m of t.messages)
      if (m.role === "user" && m.originId) ids.add(m.originId);
    live.set(t.id, ids);
  }
  const excluded = d.excluded.filter((id) => threads.has(id));
  const events = d.events.filter(
    (e) =>
      e.day >= since && e.day <= today && live.get(e.thread)?.has(e.origin),
  );
  if (
    excluded.length === d.excluded.length &&
    events.length === d.events.length
  )
    return d;
  return { ...d, excluded, events };
}

export function initialTraits(body: unknown, revision: number): Traits {
  // 空快照带历史版本号表示已撤回。任何已有选择（包括暂停、部分授权）都优先于新默认值。
  return body === null && revision === 0
    ? { ...emptyTraits(), allowed: [...defaults] }
    : readTraits(body);
}

export function observations(events: Evidence[]) {
  const groups = new Map<string, Fact & { sources: Evidence[] }>();
  for (const event of events) {
    for (const item of event.items) {
      const key = item.field + ":" + item.value;
      if (!groups.has(key)) groups.set(key, { ...item, sources: [] });
      groups.get(key)!.sources.push(event);
    }
  }
  return Array.from(groups.values()).sort(
    (a, b) => b.sources.length - a.sources.length,
  );
}

function validId(id: string) {
  return typeof id === "string" && /^[\w-]{1,80}$/.test(id);
}

function validDay(day: string) {
  return (
    typeof day === "string" &&
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day))
  );
}

// 载入时只接受本版本已定义的字段和值。损坏的私有库不能被空快照覆盖。
export function readTraits(body: unknown): Traits {
  if (body === null) return emptyTraits();
  const d = body as Traits;
  const valid = (ok: boolean) => {
    if (!ok) throw Error("个人特征数据无效");
  };
  valid(
    d.version === 1 &&
      typeof d.paused === "boolean" &&
      Array.isArray(d.allowed) &&
      d.allowed.length > 0 &&
      d.allowed.every(
        (v) => typeof v === "string" && Object.hasOwn(scopes, v),
      ) &&
      Array.isArray(d.excluded) &&
      d.excluded.every(validId) &&
      Array.isArray(d.ignored) &&
      d.ignored.every((v) => profileFields.includes(v)) &&
      Array.isArray(d.events) &&
      Array.isArray(d.confirmed),
  );
  const fact = ({ field, value }: Fact): Fact => {
    valid(
      typeof field === "string" &&
        Object.hasOwn(options, field) &&
        options[field].includes(value) &&
        d.allowed.includes(scopeOf[field]) &&
        !d.ignored.includes(field),
    );
    return { field, value };
  };
  const seen = new Set<string>();
  const events = d.events.map(({ thread, origin, day, items, memory }) => {
    const saved = readSignals(memory);
    valid(memory === undefined || (!!saved && unified(d.allowed)));
    valid(
      validId(thread) &&
        validId(origin) &&
        !seen.has(origin) &&
        validDay(day) &&
        Array.isArray(items) &&
        (items.length > 0 || !!saved) &&
        items.length <= 12,
    );
    seen.add(origin);
    return {
      thread,
      origin,
      day,
      items: items.map(fact),
      ...(saved ? { memory: saved } : {}),
    };
  });
  const confirmed = d.confirmed.map(({ field, value, day, source, status }) => {
    valid(
      validDay(day) &&
        (source === "本人填写" || source === "本人确认") &&
        (field === "game"
          ? status === "在玩" || status === "只看攻略"
          : (field === "goal" || profileFields.includes(field)) &&
            status === undefined),
    );
    return { ...fact({ field, value }), day, source, status };
  });
  valid(d.focus === undefined || Array.isArray(d.focus));
  const focus = (d.focus ?? []).map(({ origin, day, periods: bands }) => {
    valid(
      d.allowed.includes("focus") &&
        validId(origin) &&
        !seen.has(origin) &&
        validDay(day) &&
        Array.isArray(bands) &&
        bands.length > 0 &&
        bands.length <= periods.length &&
        bands.every((b) => periods.includes(b)),
    );
    seen.add(origin);
    return { origin, day, periods: [...new Set(bands)] };
  });
  return {
    version: 1,
    allowed: d.allowed,
    paused: d.paused,
    excluded: d.excluded,
    ignored: d.ignored,
    events,
    confirmed,
    focus,
  };
}

export function correctObservation(
  d: Traits,
  item: Fact,
  value: string,
): Traits {
  if (!options[item.field].includes(value) || item.value === value) return d;
  return {
    ...d,
    events: d.events.map((e) => {
      if (!e.items.some((f) => matches(f, item))) return e;
      const items = e.items.filter((f) => !matches(f, item));
      const next = { field: item.field, value };
      if (!items.some((f) => matches(f, next))) items.push(next);
      return { ...e, items };
    }),
  };
}

export function confirmFact(d: Traits, next: Confirmed): Traits {
  if (
    !d.allowed.includes(scopeOf[next.field]) ||
    d.ignored.includes(next.field)
  )
    return d;
  const personal = scopeOf[next.field] === "profile";
  const base = personal ? removeFacts(d, (f) => f.field === next.field) : d;
  return {
    ...base,
    confirmed: [
      ...d.confirmed.filter((f) =>
        personal ? f.field !== next.field : !matches(f, next),
      ),
      next,
    ],
  };
}

export function ignoreField(d: Traits, field: Field): Traits {
  if (d.ignored.includes(field))
    return { ...d, ignored: d.ignored.filter((v) => v !== field) };
  return {
    ...removeFacts(d, (f) => field === f.field),
    confirmed: d.confirmed.filter((v) => v.field !== field),
    ignored: [...d.ignored, field],
  };
}

// 完成计时只会在 logs 尾部追加按日切开的实际专注片段。已有片段只核对
// 来源号，不回查任务、标题或起止时间。跨越授权或恢复边界的片段整段跳过。
export function syncFocus(
  d: Traits,
  logs: Pick<Log, "id" | "start" | "end">[],
  previousCount: number,
  enabledAt: number,
  now: number,
  since: string,
  today: string,
): Traits {
  if (!d.allowed.includes("focus")) return d;
  const ids = new Set(logs.map((l) => l.id));
  const focus = d.focus.filter(
    (s) => ids.has(s.origin) && s.day >= since && s.day <= today,
  );
  if (!d.paused && logs.length > previousCount) {
    const known = new Set(focus.map((s) => s.origin));
    for (const { id, start, end } of logs.slice(previousCount)) {
      if (
        known.has(id) ||
        !validId(id) ||
        !(start >= enabledAt && end <= now && end > start)
      )
        continue;
      const from = new Date(start);
      const to = new Date(end - 1);
      if (from.toDateString() !== to.toDateString()) continue;
      const day = [
        from.getFullYear(),
        String(from.getMonth() + 1).padStart(2, "0"),
        String(from.getDate()).padStart(2, "0"),
      ].join("-");
      if (day < since || day > today) continue;
      known.add(id);
      focus.push({
        origin: id,
        day,
        periods: periods.slice(
          Math.floor(from.getHours() / 6),
          Math.floor(to.getHours() / 6) + 1,
        ),
      });
    }
  }
  if (
    focus.length === d.focus.length &&
    focus.every((s, i) => s === d.focus[i])
  )
    return d;
  return { ...d, focus };
}
