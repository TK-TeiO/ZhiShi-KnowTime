// 造型包可选。只置顶已加载的两款，其他伙伴保持原来的相对顺序。
const priority = new Map([
  ["qwen-q", 0],
  ["kimi-q", 1],
]);

export function companionRoster<T extends { id: string }>(classic: T, looks: T[]) {
  const rank = (look: T) => priority.get(look.id) ?? priority.size;
  const companions = [classic, ...looks].sort((a, b) => rank(a) - rank(b));
  const companionFor = (id?: string) =>
    companions.find((look) => look.id === id) ?? companions[0];
  function adjacent(id: string | undefined, delta: number) {
    const index = companions.indexOf(companionFor(id));
    return companions[(index + delta + companions.length) % companions.length];
  }
  return { companions, companionFor, adjacent };
}
